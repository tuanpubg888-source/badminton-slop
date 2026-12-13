import type { CourtQuad, GameMode, Point2D, TeamSide } from '../types/tracking';
import { BWF, BWF_COURT_LINES } from './homography';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface SimPlayer {
  id: string;
  team: TeamSide;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  shirtColor: string;
  shortsColor: string;
  swingPhase: number; // 0..1
}

interface ShotArc {
  start: Vec3;
  end: Vec3;
  apexZ: number;
  duration: number;
  elapsed: number;
  hitter: TeamSide;
  isOut: boolean;
  isFinalShot: boolean;
}

/**
 * 3D-projected realistic indoor badminton court & rally simulator.
 * Draws onto an HTMLCanvasElement which feeds directly into the real CV pipeline
 * (CourtScanner, PlayerTracker, ShuttleTracker) so users can test every feature
 * immediately before going to a physical court.
 */
export class BadmintonMatchSimulator {
  private mode: GameMode = 'singles';
  private players: SimPlayer[] = [];
  private currentShot: ShotArc | null = null;
  private pauseTimer = 0.6;
  private rallyShotIndex = 0;
  private rallyTargetShots = 7;
  private lastTimeMs = 0;

  // Virtual elevated tripod camera behind near baseline (unobstructed view of far baseline)
  private readonly camPos: Vec3 = { x: BWF.CENTER_X, y: 18.9, z: 4.85 };
  private readonly camLook: Vec3 = { x: BWF.CENTER_X, y: 6.4, z: 0.0 };
  private readonly focalScale = 1.15;

  constructor(mode: GameMode = 'singles') {
    this.setMode(mode);
  }

  public setMode(mode: GameMode): void {
    this.mode = mode;
    this.resetPlayers();
    this.currentShot = null;
    this.pauseTimer = 0.5;
    this.rallyShotIndex = 0;
  }

  private resetPlayers(): void {
    if (this.mode === 'singles') {
      this.players = [
        {
          id: 'A1',
          team: 'A',
          x: 3.05,
          y: 2.8,
          targetX: 3.05,
          targetY: 2.8,
          shirtColor: '#232A36',
          shortsColor: '#151821',
          swingPhase: 0,
        },
        {
          id: 'B1',
          team: 'B',
          x: 3.05,
          y: 10.6,
          targetX: 3.05,
          targetY: 10.6,
          shirtColor: '#D8DEE6',
          shortsColor: '#1B2029',
          swingPhase: 0,
        },
      ];
    } else {
      this.players = [
        {
          id: 'A1',
          team: 'A',
          x: 1.75,
          y: 2.5,
          targetX: 1.75,
          targetY: 2.5,
          shirtColor: '#232A36',
          shortsColor: '#151821',
          swingPhase: 0,
        },
        {
          id: 'A2',
          team: 'A',
          x: 4.35,
          y: 4.4,
          targetX: 4.35,
          targetY: 4.4,
          shirtColor: '#2C3442',
          shortsColor: '#151821',
          swingPhase: 0,
        },
        {
          id: 'B1',
          team: 'B',
          x: 1.75,
          y: 9.2,
          targetX: 1.75,
          targetY: 9.2,
          shirtColor: '#DCE2EA',
          shortsColor: '#1B2029',
          swingPhase: 0,
        },
        {
          id: 'B2',
          team: 'B',
          x: 4.35,
          y: 11.1,
          targetX: 4.35,
          targetY: 11.1,
          shirtColor: '#C5CED9',
          shortsColor: '#1B2029',
          swingPhase: 0,
        },
      ];
    }
  }

  /**
   * Projects a 3D world point (BWF meters) into normalized image coords [0..1].
   */
  public project3D(p: Vec3, aspect = 16 / 9): Point2D {
    // Camera basis vectors (Z is up)
    const fx = this.camLook.x - this.camPos.x;
    const fy = this.camLook.y - this.camPos.y;
    const fz = this.camLook.z - this.camPos.z;
    const fLen = Math.hypot(fx, fy, fz);
    const fwd = { x: fx / fLen, y: fy / fLen, z: fz / fLen };

    // Right = normalize(fwd x worldUp(0,0,1))
    const rx = fwd.y;
    const ry = -fwd.x;
    const rLen = Math.hypot(rx, ry);
    const right = { x: rx / rLen, y: ry / rLen, z: 0 };

    // True camera up = right x fwd
    const up = {
      x: right.y * fwd.z - right.z * fwd.y,
      y: right.z * fwd.x - right.x * fwd.z,
      z: right.x * fwd.y - right.y * fwd.x,
    };

    const dx = p.x - this.camPos.x;
    const dy = p.y - this.camPos.y;
    const dz = p.z - this.camPos.z;

    const camX = dx * right.x + dy * right.y + dz * right.z;
    const camY = dx * up.x + dy * up.y + dz * up.z;
    const camZ = Math.max(0.5, dx * fwd.x + dy * fwd.y + dz * fwd.z);

    const ndcX = (camX * this.focalScale) / (camZ * aspect);
    const ndcY = (camY * this.focalScale) / camZ;

    return {
      x: 0.5 + ndcX * 0.5,
      y: 0.5 - ndcY * 0.5,
    };
  }

  /**
   * Exact ground-truth court quad for the simulator's camera angle.
   */
  public getGroundTruthQuad(aspect = 16 / 9): CourtQuad {
    return [
      this.project3D({ x: 0, y: 0, z: 0 }, aspect),
      this.project3D({ x: BWF.WIDTH_DOUBLES, y: 0, z: 0 }, aspect),
      this.project3D({ x: BWF.WIDTH_DOUBLES, y: BWF.LENGTH, z: 0 }, aspect),
      this.project3D({ x: 0, y: BWF.LENGTH, z: 0 }, aspect),
    ];
  }

  public renderFrame(ctx: CanvasRenderingContext2D, width: number, height: number, nowMs: number): void {
    const dt =
      this.lastTimeMs > 0
        ? Math.max(0.005, Math.min(0.05, (nowMs - this.lastTimeMs) / 1000))
        : 1 / 60;
    this.lastTimeMs = nowMs;

    this.stepPhysics(dt);

    const aspect = width / height;
    const proj = (x: number, y: number, z = 0) => {
      const p = this.project3D({ x, y, z }, aspect);
      return { x: p.x * width, y: p.y * height };
    };

    // 1. Dark indoor stadium backdrop
    const wallGrad = ctx.createLinearGradient(0, 0, 0, height);
    wallGrad.addColorStop(0, '#14181F');
    wallGrad.addColorStop(0.32, '#1A2029');
    wallGrad.addColorStop(0.36, '#1B2D28');
    wallGrad.addColorStop(1, '#162722');
    ctx.fillStyle = wallGrad;
    ctx.fillRect(0, 0, width, height);

    // Subtle stadium ceiling beam accents (dark so they don't confuse shuttle detector)
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    ctx.fillRect(0, height * 0.08, width, height * 0.015);
    ctx.fillRect(0, height * 0.16, width, height * 0.01);

    // 2. Outer matte court mat surround
    const matTL = proj(-1.4, -1.6, 0);
    const matTR = proj(BWF.WIDTH_DOUBLES + 1.4, -1.6, 0);
    const matBR = proj(BWF.WIDTH_DOUBLES + 1.6, BWF.LENGTH + 1.8, 0);
    const matBL = proj(-1.6, BWF.LENGTH + 1.8, 0);
    ctx.fillStyle = '#1E463A';
    ctx.beginPath();
    ctx.moveTo(matTL.x, matTL.y);
    ctx.lineTo(matTR.x, matTR.y);
    ctx.lineTo(matBR.x, matBR.y);
    ctx.lineTo(matBL.x, matBL.y);
    ctx.closePath();
    ctx.fill();

    // 3. Official BWF playing floor surface
    const cTL = proj(0, 0, 0);
    const cTR = proj(BWF.WIDTH_DOUBLES, 0, 0);
    const cBR = proj(BWF.WIDTH_DOUBLES, BWF.LENGTH, 0);
    const cBL = proj(0, BWF.LENGTH, 0);
    const floorGrad = ctx.createLinearGradient(0, cTL.y, 0, cBL.y);
    floorGrad.addColorStop(0, '#225A48');
    floorGrad.addColorStop(0.5, '#276954');
    floorGrad.addColorStop(1, '#205946');
    ctx.fillStyle = floorGrad;
    ctx.beginPath();
    ctx.moveTo(cTL.x, cTL.y);
    ctx.lineTo(cTR.x, cTR.y);
    ctx.lineTo(cBR.x, cBR.y);
    ctx.lineTo(cBL.x, cBL.y);
    ctx.closePath();
    ctx.fill();

    // 4. Crisp BWF white court lines (40mm standard tape)
    ctx.strokeStyle = '#ECEFF2';
    ctx.lineCap = 'butt';
    for (const seg of BWF_COURT_LINES) {
      if (seg.kind === 'net') continue;
      const a = proj(seg.p1.x, seg.p1.y, 0);
      const b = proj(seg.p2.x, seg.p2.y, 0);
      const midY = (seg.p1.y + seg.p2.y) * 0.5;
      ctx.lineWidth = Math.max(1.5, (1.4 + (midY / BWF.LENGTH) * 1.9) * (width / 640));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // 5. Far players (depth-sorted behind net)
    const farPlayers = this.players
      .filter((p) => p.team === 'A')
      .sort((a, b) => a.y - b.y);
    for (const pl of farPlayers) {
      this.drawPlayer(ctx, pl, proj, width);
    }

    // 6. Badminton Net (at y = 6.7m, height 1.55m posts / 1.524m center)
    this.drawNet(ctx, proj, width);

    // 7. Near players (in front of net)
    const nearPlayers = this.players
      .filter((p) => p.team === 'B')
      .sort((a, b) => a.y - b.y);
    for (const pl of nearPlayers) {
      this.drawPlayer(ctx, pl, proj, width);
    }

    // 8. Shuttlecock (bright feathered shuttle with subtle shadow on court floor)
    const shuttlePos = this.getShuttle3D();
    if (shuttlePos) {
      const shadow = proj(shuttlePos.x, shuttlePos.y, 0);
      const sPt = proj(shuttlePos.x, shuttlePos.y, shuttlePos.z);
      const depthScale = Math.max(0.65, 0.65 + (shuttlePos.y / BWF.LENGTH) * 0.75);
      const radius = Math.max(3.4, 4.4 * depthScale * (width / 640));

      // Floor shadow
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath();
      ctx.ellipse(shadow.x, shadow.y, radius * 1.1, radius * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();

      // Bright crisp shuttlecock body (high contrast white for real CV tracking)
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(sPt.x, sPt.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawNet(
    ctx: CanvasRenderingContext2D,
    proj: (x: number, y: number, z?: number) => Point2D,
    width: number,
  ): void {
    const postLBot = proj(-0.08, BWF.NET_Y, 0);
    const postLTop = proj(-0.08, BWF.NET_Y, BWF.NET_HEIGHT_POST);
    const postRBot = proj(BWF.WIDTH_DOUBLES + 0.08, BWF.NET_Y, 0);
    const postRTop = proj(BWF.WIDTH_DOUBLES + 0.08, BWF.NET_Y, BWF.NET_HEIGHT_POST);
    const netLBot = proj(0, BWF.NET_Y, 0.78);
    const netRBot = proj(BWF.WIDTH_DOUBLES, BWF.NET_Y, 0.78);

    // Subtle dark net mesh
    ctx.fillStyle = 'rgba(15, 18, 22, 0.34)';
    ctx.beginPath();
    ctx.moveTo(postLTop.x, postLTop.y);
    ctx.lineTo(postRTop.x, postRTop.y);
    ctx.lineTo(netRBot.x, netRBot.y);
    ctx.lineTo(netLBot.x, netLBot.y);
    ctx.closePath();
    ctx.fill();

    // Net top tape (muted off-white so it stays static and doesn't trigger shuttle motion)
    ctx.strokeStyle = 'rgba(225, 230, 236, 0.72)';
    ctx.lineWidth = Math.max(1.5, 2.2 * (width / 640));
    ctx.beginPath();
    ctx.moveTo(postLTop.x, postLTop.y);
    ctx.lineTo(postRTop.x, postRTop.y);
    ctx.stroke();

    // Posts
    ctx.strokeStyle = '#6D7682';
    ctx.lineWidth = Math.max(1.5, 2.0 * (width / 640));
    ctx.beginPath();
    ctx.moveTo(postLBot.x, postLBot.y);
    ctx.lineTo(postLTop.x, postLTop.y);
    ctx.moveTo(postRBot.x, postRBot.y);
    ctx.lineTo(postRTop.x, postRTop.y);
    ctx.stroke();
  }

  private drawPlayer(
    ctx: CanvasRenderingContext2D,
    pl: SimPlayer,
    proj: (x: number, y: number, z?: number) => Point2D,
    width: number,
  ): void {
    const feet = proj(pl.x, pl.y, 0);
    const hip = proj(pl.x, pl.y, 0.92);
    const shoulder = proj(pl.x, pl.y, 1.44);
    const head = proj(pl.x, pl.y, 1.66);

    const hPx = Math.max(18, feet.y - head.y);
    const bodyW = hPx * 0.28;

    // Ground shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    ctx.beginPath();
    ctx.ellipse(feet.x, feet.y, bodyW * 0.85, bodyW * 0.25, 0, 0, Math.PI * 2);
    ctx.fill();

    // Legs
    ctx.strokeStyle = '#C8A58C';
    ctx.lineWidth = Math.max(2, bodyW * 0.26);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(hip.x - bodyW * 0.22, hip.y);
    ctx.lineTo(feet.x - bodyW * 0.26, feet.y - hPx * 0.04);
    ctx.moveTo(hip.x + bodyW * 0.22, hip.y);
    ctx.lineTo(feet.x + bodyW * 0.26, feet.y - hPx * 0.04);
    ctx.stroke();

    // Shoes
    ctx.fillStyle = '#3A4350';
    ctx.beginPath();
    ctx.ellipse(feet.x - bodyW * 0.26, feet.y, bodyW * 0.22, bodyW * 0.1, 0, 0, Math.PI * 2);
    ctx.ellipse(feet.x + bodyW * 0.26, feet.y, bodyW * 0.22, bodyW * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();

    // Shorts
    ctx.fillStyle = pl.shortsColor;
    ctx.fillRect(hip.x - bodyW * 0.44, hip.y - hPx * 0.04, bodyW * 0.88, hPx * 0.18);

    // Torso / Jersey
    ctx.fillStyle = pl.shirtColor;
    ctx.beginPath();
    ctx.roundRect(
      shoulder.x - bodyW * 0.48,
      shoulder.y - hPx * 0.02,
      bodyW * 0.96,
      hip.y - shoulder.y + hPx * 0.06,
      Math.max(2, bodyW * 0.25),
    );
    ctx.fill();

    // Head
    ctx.fillStyle = '#D1B199';
    ctx.beginPath();
    ctx.arc(head.x, head.y, Math.max(3, hPx * 0.095), 0, Math.PI * 2);
    ctx.fill();
    // Hair cap
    ctx.fillStyle = '#1B1D22';
    ctx.beginPath();
    ctx.arc(head.x, head.y - hPx * 0.02, Math.max(2.5, hPx * 0.095), Math.PI, Math.PI * 2);
    ctx.fill();

    // Racket arm + slim badminton racket
    const swingAngle = -0.6 + Math.sin(pl.swingPhase * Math.PI) * 1.3;
    const handX = shoulder.x + bodyW * 0.65 + Math.cos(swingAngle) * bodyW * 0.45;
    const handY = shoulder.y + Math.sin(swingAngle) * hPx * 0.14;
    const headX = handX + Math.cos(swingAngle - 0.5) * hPx * 0.22;
    const headY = handY + Math.sin(swingAngle - 0.5) * hPx * 0.22 - hPx * 0.12;

    ctx.strokeStyle = '#7E8794';
    ctx.lineWidth = Math.max(1, 1.3 * (width / 640));
    ctx.beginPath();
    ctx.moveTo(handX, handY);
    ctx.lineTo(headX, headY);
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(headX, headY, Math.max(2, hPx * 0.055), Math.max(3, hPx * 0.085), swingAngle, 0, Math.PI * 2);
    ctx.stroke();
  }

  private stepPhysics(dt: number): void {
    // Move players smoothly toward tactical targets
    for (const pl of this.players) {
      const dx = pl.targetX - pl.x;
      const dy = pl.targetY - pl.y;
      const d = Math.hypot(dx, dy);
      const maxStep = 3.4 * dt; // realistic court movement speed ~3.4 m/s
      if (d > maxStep) {
        pl.x += (dx / d) * maxStep;
        pl.y += (dy / d) * maxStep;
      } else {
        pl.x = pl.targetX;
        pl.y = pl.targetY;
      }
      if (pl.swingPhase > 0) {
        pl.swingPhase = Math.max(0, pl.swingPhase - dt * 3.5);
      }
    }

    if (!this.currentShot) {
      this.pauseTimer -= dt;
      if (this.pauseTimer <= 0) {
        this.startNewRally();
      }
      return;
    }

    this.currentShot.elapsed += dt;
    if (this.currentShot.elapsed >= this.currentShot.duration) {
      if (this.currentShot.isFinalShot) {
        // Point ended! Pause so real CV tracker detects landing & awards score
        this.currentShot = null;
        this.pauseTimer = 2.0;
      } else {
        this.launchNextShot(this.currentShot.end, this.currentShot.hitter === 'A' ? 'B' : 'A');
      }
    }
  }

  private startNewRally(): void {
    this.rallyShotIndex = 0;
    this.rallyTargetShots = 5 + Math.floor(Math.random() * 6); // 5..10 hits per rally
    const serverTeam: TeamSide = Math.random() < 0.5 ? 'A' : 'B';
    const server = this.players.find((p) => p.team === serverTeam) ?? this.players[0];
    const start: Vec3 = { x: server.x, y: server.y, z: 1.05 };
    this.launchNextShot(start, serverTeam);
  }

  private launchNextShot(fromPos: Vec3, hitter: TeamSide): void {
    this.rallyShotIndex++;
    const isFinal = this.rallyShotIndex >= this.rallyTargetShots;
    const receiverTeam: TeamSide = hitter === 'A' ? 'B' : 'A';

    // Pick hitting player & trigger swing
    const hitterPlayers = this.players.filter((p) => p.team === hitter);
    const closestHitter = hitterPlayers.reduce((best, cur) =>
      Math.hypot(cur.x - fromPos.x, cur.y - fromPos.y) <
      Math.hypot(best.x - fromPos.x, best.y - fromPos.y)
        ? cur
        : best,
    );
    closestHitter.swingPhase = 1.0;

    // Choose target court coordinates on receiver's half
    const minX = this.mode === 'singles' ? BWF.SINGLES_MIN_X + 0.35 : 0.35;
    const maxX = this.mode === 'singles' ? BWF.SINGLES_MAX_X - 0.35 : BWF.WIDTH_DOUBLES - 0.35;

    let tx = minX + Math.random() * (maxX - minX);
    let ty =
      receiverTeam === 'A'
        ? 0.9 + Math.random() * 4.7
        : 7.8 + Math.random() * 4.8;

    // Shot type selection: Clear, Smash, Drop, Drive
    const r = Math.random();
    let apexZ: number;
    let duration: number;
    if (r < 0.28) {
      // Fast Smash
      apexZ = 2.45;
      duration = 0.42 + Math.random() * 0.12;
      ty = receiverTeam === 'A' ? 2.2 + Math.random() * 2.5 : 8.8 + Math.random() * 2.7;
    } else if (r < 0.55) {
      // Flat Drive
      apexZ = 2.05;
      duration = 0.50 + Math.random() * 0.14;
    } else if (r < 0.78) {
      // High Clear
      apexZ = 4.6 + Math.random() * 0.9;
      duration = 0.88 + Math.random() * 0.16;
      ty = receiverTeam === 'A' ? 0.8 + Math.random() * 1.4 : 11.2 + Math.random() * 1.4;
    } else {
      // Soft Net Drop
      apexZ = 2.2;
      duration = 0.65 + Math.random() * 0.14;
      ty = receiverTeam === 'A' ? 4.4 + Math.random() * 1.3 : 7.6 + Math.random() * 1.3;
    }

    let isOut = false;
    if (isFinal && Math.random() < 0.35) {
      // Occasional out-of-bounds shot to showcase IN/OUT call
      isOut = true;
      if (Math.random() < 0.5) {
        tx = Math.random() < 0.5 ? minX - 0.65 : maxX + 0.65;
      } else {
        ty = receiverTeam === 'A' ? -0.45 : BWF.LENGTH + 0.45;
      }
    }

    const endZ = isFinal ? 0.05 : 1.15 + Math.random() * 0.75;

    // Update tactical movement targets for all players
    const recPlayers = this.players.filter((p) => p.team === receiverTeam);
    if (!isFinal && recPlayers.length > 0) {
      const responder = recPlayers.reduce((best, cur) =>
        Math.hypot(cur.x - tx, cur.y - ty) < Math.hypot(best.x - tx, best.y - ty) ? cur : best,
      );
      responder.targetX = clamp(tx, 0.4, BWF.WIDTH_DOUBLES - 0.4);
      responder.targetY = clamp(ty, 0.6, BWF.LENGTH - 0.6);

      // Doubles partner shifts to cover open zone
      for (const mate of recPlayers) {
        if (mate === responder) continue;
        mate.targetX = clamp(BWF.WIDTH_DOUBLES - responder.targetX, 1.0, BWF.WIDTH_DOUBLES - 1.0);
        mate.targetY =
          receiverTeam === 'A'
            ? responder.targetY > 3.5 ? 2.1 : 4.5
            : responder.targetY < 9.9 ? 11.3 : 8.9;
      }
    }

    // Hitting team recovers toward base formation
    for (let i = 0; i < hitterPlayers.length; i++) {
      const hp = hitterPlayers[i];
      if (hitterPlayers.length === 1) {
        hp.targetX = BWF.CENTER_X + (Math.random() - 0.5) * 0.7;
        hp.targetY = hitter === 'A' ? 2.9 : 10.5;
      } else {
        hp.targetX = i === 0 ? 1.85 : 4.25;
        hp.targetY = hitter === 'A' ? (i === 0 ? 2.4 : 4.4) : i === 0 ? 9.1 : 11.0;
      }
    }

    this.currentShot = {
      start: fromPos,
      end: { x: tx, y: ty, z: endZ },
      apexZ,
      duration,
      elapsed: 0,
      hitter,
      isOut,
      isFinalShot: isFinal,
    };
  }

  private getShuttle3D(): Vec3 | null {
    const s = this.currentShot;
    if (!s) return null;
    const rawT = clamp(s.elapsed / s.duration, 0, 1);
    // Aerodynamic drag curve: fast off racket, decelerates sharply near landing
    const horizT = 1 - Math.pow(1 - rawT, 1.38);
    const x = s.start.x + (s.end.x - s.start.x) * horizT;
    const y = s.start.y + (s.end.y - s.start.y) * horizT;
    // Smooth parabolic height passing through start.z -> apexZ -> end.z
    const linearZ = s.start.z + (s.end.z - s.start.z) * rawT;
    const arch = 4 * rawT * (1 - rawT) * Math.max(0.3, s.apexZ - (s.start.z + s.end.z) * 0.5);
    const z = Math.max(0.05, linearZ + arch);
    return { x, y, z };
  }
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}
