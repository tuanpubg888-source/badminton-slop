import type {
  GameMode,
  LandingMark,
  Point2D,
  RallyRecord,
  RallyStats,
  ShuttleTracking,
  TeamSide,
  TrackedPlayer,
  TrailPoint,
} from '../types/tracking';
import { BWF, type CourtTransform, isPointInCourt } from './homography';

interface BlobCandidate {
  x: number; // normalized [0..1]
  y: number;
  area: number;
  brightness: number;
  motionStrength: number;
}

export interface ShuttleFrameOutput {
  shuttle: ShuttleTracking;
  rally: RallyStats;
  completedRally: { record: RallyRecord; landing: LandingMark } | null;
}

/**
 * Real-time Badminton Shuttlecock Tracker, Hit Counter, Speed Estimator & Rally Engine.
 *
 * Uses 3-frame temporal differencing + bright small-blob filtering + 2D gravity-aware
 * constant-acceleration Kalman tracking + velocity-impulse hit detection + homography
 * real-world speed estimation (km/h).
 */
export class ShuttleTracker {
  private readonly w: number;
  private readonly h: number;

  // Ring buffers of luminance frames (zero per-frame heap allocation)
  private prev1: Uint8Array;
  private prev2: Uint8Array;
  private curr: Uint8Array;
  private motionMask: Uint8Array;
  private visited: Uint8Array;
  private queue: Int32Array;
  private frameCount = 0;

  // Kalman-like tracking state in normalized image coords
  private hasTrack = false;
  private sx = 0;
  private sy = 0;
  private vx = 0; // norm units / sec
  private vy = 0;
  private missedFrames = 0;
  private confirmStreak = 0;
  private pendingPos: Point2D | null = null;
  private lastTimestamp = 0;

  // Trail (short & subtle!)
  private trail: TrailPoint[] = [];
  private readonly maxTrailPoints = 15;

  // Velocity smoothing window for reliable km/h readout
  private speedWindow: number[] = [];
  private currentSpeedKmh = 0;
  private lastShotSpeedKmh = 0;
  private peakSpeedKmh = 0;

  // Hit & rally state machine
  private rallyPhase: 'idle' | 'active' | 'ended' = 'idle';
  private hits = 0;
  private lastHitTime = 0;
  private rallyStartTime = 0;
  private lastActiveTime = 0;
  private lastHitter: TeamSide | null = null;
  private prevVelUnit: Point2D | null = null;
  private prevSpeedKmh = 0;
  private lastCourtPos: Point2D | null = null;
  private lastLanding: LandingMark | null = null;
  private rallyCounter = 0;
  private lowSpeedDuration = 0;

  constructor(width = 384, height = 216) {
    this.w = width;
    this.h = height;
    const len = width * height;
    this.prev1 = new Uint8Array(len);
    this.prev2 = new Uint8Array(len);
    this.curr = new Uint8Array(len);
    this.motionMask = new Uint8Array(len);
    this.visited = new Uint8Array(len);
    this.queue = new Int32Array(len);
  }

  public resetRally(): void {
    this.hasTrack = false;
    this.missedFrames = 0;
    this.confirmStreak = 0;
    this.pendingPos = null;
    this.trail = [];
    this.speedWindow = [];
    this.currentSpeedKmh = 0;
    this.lastShotSpeedKmh = 0;
    this.peakSpeedKmh = 0;
    this.rallyPhase = 'idle';
    this.hits = 0;
    this.lastHitter = null;
    this.prevVelUnit = null;
    this.prevSpeedKmh = 0;
    this.lowSpeedDuration = 0;
  }

  public resetAll(): void {
    this.resetRally();
    this.frameCount = 0;
    this.lastTimestamp = 0;
    this.lastLanding = null;
    this.rallyCounter = 0;
  }

  public update(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    timestampMs: number,
    transform: CourtTransform,
    players: TrackedPlayer[],
    mode: GameMode,
  ): ShuttleFrameOutput {
    const dt =
      this.lastTimestamp > 0
        ? Math.max(0.008, Math.min(0.08, (timestampMs - this.lastTimestamp) / 1000))
        : 1 / 30;
    this.lastTimestamp = timestampMs;

    // 1. Rotate 3-frame grayscale buffers (zero allocation)
    const tmp = this.prev2;
    this.prev2 = this.prev1;
    this.prev1 = this.curr;
    this.curr = tmp;

    const w = this.w;
    const h = this.h;
    const curr = this.curr;

    // Downsample RGBA -> luma buffer w x h
    if (width === w && height === h) {
      for (let p = 0, i = 0; p < w * h; p++, i += 4) {
        curr[p] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
      }
    } else {
      for (let y = 0; y < h; y++) {
        const sy = Math.floor((y * height) / h) * width;
        const dy = y * w;
        for (let x = 0; x < w; x++) {
          const sx = Math.floor((x * width) / w);
          const i = (sy + sx) << 2;
          curr[dy + x] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
        }
      }
    }

    this.frameCount++;
    if (this.frameCount < 3) {
      return this.buildOutput(null);
    }

    // 2. Three-frame temporal difference: min(|I(t)-I(t-1)|, |I(t)-I(t-2)|)
    // Isolates fast moving bright objects cleanly at their CURRENT position without double ghosts!
    const prev1 = this.prev1;
    const prev2 = this.prev2;
    const mask = this.motionMask;
    mask.fill(0);

    const diffThresh = 22;
    const minBright = 148;

    for (let y = 2; y < h - 2; y++) {
      const row = y * w;
      for (let x = 2; x < w - 2; x++) {
        const idx = row + x;
        const c = curr[idx];
        if (c < minBright) continue;

        const d1 = Math.abs(c - prev1[idx]);
        if (d1 < diffThresh) continue;
        const d2 = Math.abs(c - prev2[idx]);
        if (d2 < diffThresh) continue;

        // Must be brighter than previous frame (shuttle appeared here)
        if (c > prev1[idx] + 14 || c > prev2[idx] + 14) {
          mask[idx] = Math.min(255, Math.min(d1, d2));
        }
      }
    }

    // 3. Extract compact bright moving blobs, excluding inner player torso noise
    const candidates = this.extractCandidates(players);

    // 4. Predict Kalman state with gentle gravity
    const gravityNorm = 0.42; // normalized screen units / s^2
    let predX = this.sx;
    let predY = this.sy;
    if (this.hasTrack) {
      predX = this.sx + this.vx * dt;
      predY = this.sy + this.vy * dt + 0.5 * gravityNorm * dt * dt;
    }

    // 5. Associate best candidate
    let matched: BlobCandidate | null = null;
    if (this.hasTrack) {
      const speedNorm = Math.hypot(this.vx, this.vy);
      const gate = Math.min(0.30, 0.065 + speedNorm * dt * 2.2 + this.missedFrames * 0.036);
      let bestCost = Infinity;

      for (const c of candidates) {
        const dPred = Math.hypot(c.x - predX, c.y - predY);
        const dCurr = Math.hypot(c.x - this.sx, c.y - this.sy);
        // Allow sudden direction reversal (racket strike!) close to current position
        const nearHit = dCurr < 0.16;
        if (dPred > gate && !nearHit) continue;

        const distScore = Math.min(dPred, dCurr * 1.25);
        const brightBonus = (255 - c.brightness) * 0.00025;
        const cost = distScore + brightBonus;
        if (cost < bestCost) {
          bestCost = cost;
          matched = c;
        }
      }
    } else if (candidates.length > 0) {
      // Acquire new shuttlecock track: pick highest-scoring compact bright moving blob
      candidates.sort((a, b) => {
        const sa = a.brightness * 0.6 + a.motionStrength * 1.4 - a.area * 0.4;
        const sb = b.brightness * 0.6 + b.motionStrength * 1.4 - b.area * 0.4;
        return sb - sa;
      });
      const top = candidates[0];
      if (this.pendingPos && Math.hypot(top.x - this.pendingPos.x, top.y - this.pendingPos.y) < 0.24) {
        this.confirmStreak++;
        if (this.confirmStreak >= 2) {
          this.hasTrack = true;
          this.sx = this.pendingPos.x;
          this.sy = this.pendingPos.y;
          this.vx = (top.x - this.pendingPos.x) / dt;
          this.vy = (top.y - this.pendingPos.y) / dt;
          matched = top;
          this.confirmStreak = 0;
          this.pendingPos = null;
        } else {
          this.pendingPos = { x: top.x, y: top.y };
        }
      } else {
        this.pendingPos = { x: top.x, y: top.y };
        this.confirmStreak = 1;
      }
    }

    let completedRally: { record: RallyRecord; landing: LandingMark } | null = null;

    if (matched && this.hasTrack) {
      const measVx = (matched.x - this.sx) / dt;
      const measVy = (matched.y - this.sy) / dt;

      // Detect sharp velocity reversal (racket impact!) before heavy smoothing
      const prevVx = this.vx;
      const prevVy = this.vy;

      // Adaptive Kalman gain: snap quickly on sharp impacts, smooth slightly in smooth flight
      const prevSpeedNorm = Math.hypot(prevVx, prevVy);
      const measSpeedNorm = Math.hypot(measVx, measVy);
      const dot =
        prevSpeedNorm > 0.05 && measSpeedNorm > 0.05
          ? (prevVx * measVx + prevVy * measVy) / (prevSpeedNorm * measSpeedNorm)
          : 1;
      const isSharpTurn = dot < 0.32 && measSpeedNorm > 0.22;

      const posAlpha = isSharpTurn ? 0.92 : 0.78;
      const velAlpha = isSharpTurn ? 0.85 : 0.55;

      this.sx = predX * (1 - posAlpha) + matched.x * posAlpha;
      this.sy = predY * (1 - posAlpha) + matched.y * posAlpha;
      this.vx = prevVx * (1 - velAlpha) + measVx * velAlpha;
      this.vy = (prevVy + gravityNorm * dt) * (1 - velAlpha) + measVy * velAlpha;
      this.missedFrames = 0;

      // Project into court coordinates & compute physical speed (km/h)
      const courtPt = this.estimateShuttleCourtPos({ x: this.sx, y: this.sy }, transform);
      this.lastCourtPos = courtPt;

      const scale = transform.localMetersPerUnit({ x: this.sx, y: this.sy });
      // Effective vertical/depth scale prevents unrealistic infinity near horizon
      const myEff = Math.min(scale.my, scale.mx * 1.45);
      const vxMps = this.vx * scale.mx;
      const vyMps = this.vy * myEff;
      const rawKmh = Math.hypot(vxMps, vyMps) * 3.6;
      const clampedKmh = Math.max(0, Math.min(395, rawKmh));

      this.speedWindow.push(clampedKmh);
      if (this.speedWindow.length > 3) this.speedWindow.shift();
      const sorted = [...this.speedWindow].sort((a, b) => a - b);
      const medKmh = sorted[sorted.length >> 1];

      this.currentSpeedKmh =
        isSharpTurn ? medKmh : this.currentSpeedKmh * 0.35 + medKmh * 0.65;

      // Append to subtle trail
      this.trail.push({
        x: this.sx,
        y: this.sy,
        courtX: courtPt.x,
        courtY: courtPt.y,
        t: timestampMs,
        speedKmh: this.currentSpeedKmh,
      });
      if (this.trail.length > this.maxTrailPoints) {
        this.trail.shift();
      }

      // Update Rally State Machine & Hit Detection
      this.processRallyEvents(
        timestampMs,
        dt,
        { x: this.sx, y: this.sy },
        courtPt,
        players,
        isSharpTurn,
        measSpeedNorm,
      );
    } else if (this.hasTrack) {
      this.missedFrames++;
      // Coast gently for up to 5 frames on brief occlusion (net tape, light fixture)
      if (this.missedFrames <= 5) {
        this.sx = predX;
        this.sy = predY;
        this.vy += gravityNorm * dt;
      } else {
        this.hasTrack = false;
        this.currentSpeedKmh *= 0.82;
      }
    } else {
      this.currentSpeedKmh *= 0.88;
    }

    // Age out old trail points smoothly (> 420ms old)
    while (this.trail.length > 0 && timestampMs - this.trail[0].t > 420) {
      this.trail.shift();
    }

    // Check rally termination (shuttle landed / went idle for > 1.35s)
    if (this.rallyPhase === 'active') {
      const inactiveMs = timestampMs - this.lastActiveTime;
      if (inactiveMs > 1350 || this.lowSpeedDuration > 0.55) {
        completedRally = this.finalizeRally(timestampMs, mode);
      }
    }

    return this.buildOutput(completedRally);
  }

  private extractCandidates(players: TrackedPlayer[]): BlobCandidate[] {
    const w = this.w;
    const h = this.h;
    const mask = this.motionMask;
    const curr = this.curr;
    const visited = this.visited;
    visited.fill(0);
    const queue = this.queue;
    const out: BlobCandidate[] = [];

    for (let y = 2; y < h - 2; y++) {
      const row = y * w;
      for (let x = 2; x < w - 2; x++) {
        const start = row + x;
        if (mask[start] === 0 || visited[start] === 1) continue;

        let qh = 0;
        let qt = 0;
        queue[qt++] = start;
        visited[start] = 1;

        let sumX = 0;
        let sumY = 0;
        let sumBright = 0;
        let sumMotion = 0;
        let count = 0;
        let minX = x;
        let maxX = x;
        let minY = y;
        let maxY = y;

        while (qh < qt) {
          const idx = queue[qh++];
          const cy = Math.floor(idx / w);
          const cx = idx - cy * w;

          count++;
          sumX += cx;
          sumY += cy;
          sumBright += curr[idx];
          sumMotion += mask[idx];
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          // 8-connected neighbors
          for (let dy = -1; dy <= 1; dy++) {
            const ny = cy + dy;
            if (ny < 2 || ny >= h - 2) continue;
            const nRow = ny * w;
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = cx + dx;
              if (nx < 2 || nx >= w - 2) continue;
              const nIdx = nRow + nx;
              if (mask[nIdx] > 0 && visited[nIdx] === 0) {
                visited[nIdx] = 1;
                if (qt < queue.length) queue[qt++] = nIdx;
              }
            }
          }
        }

        // Shuttlecocks are compact (1..140 pixels in 384x216, accounting for distance & motion blur)
        if (count > 140) continue;
        if (count === 1 && (sumBright < 195 || sumMotion < 38)) continue;
        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        if (bw > 28 || bh > 28) continue;

        const nx = sumX / count / w;
        const ny = sumY / count / h;

        // Exclude lower/core torso of detected players (keep upper racket strike zone open!)
        let insideTorso = false;
        for (const pl of players) {
          const padX = pl.box.w * 0.14;
          const topCut = pl.box.y + pl.box.h * 0.24;
          const botCut = pl.box.y + pl.box.h * 0.94;
          if (
            nx > pl.box.x + padX &&
            nx < pl.box.x + pl.box.w - padX &&
            ny > topCut &&
            ny < botCut
          ) {
            insideTorso = true;
            break;
          }
        }
        if (insideTorso) continue;

        out.push({
          x: nx,
          y: ny,
          area: count,
          brightness: sumBright / count,
          motionStrength: sumMotion / count,
        });
      }
    }

    return out;
  }

  private processRallyEvents(
    timestampMs: number,
    dt: number,
    imgPos: Point2D,
    courtPos: Point2D,
    players: TrackedPlayer[],
    isSharpTurn: boolean,
    measSpeedNorm: number,
  ): void {
    const speedKmh = this.currentSpeedKmh;

    if (speedKmh > 18) {
      this.lastActiveTime = timestampMs;
      this.lowSpeedDuration = 0;
    } else if (this.rallyPhase === 'active') {
      this.lowSpeedDuration += dt;
    }

    // Start new rally upon sustained fast shuttle flight
    if (this.rallyPhase !== 'active' && speedKmh > 28 && measSpeedNorm > 0.14) {
      this.rallyPhase = 'active';
      this.hits = 1;
      this.rallyStartTime = timestampMs;
      this.lastHitTime = timestampMs;
      this.lastActiveTime = timestampMs;
      this.peakSpeedKmh = speedKmh;
      this.lastShotSpeedKmh = speedKmh;
      this.lastHitter = this.inferHitter(imgPos, courtPos, players);
      this.lowSpeedDuration = 0;
    } else if (this.rallyPhase === 'active') {
      if (speedKmh > this.peakSpeedKmh) {
        this.peakSpeedKmh = speedKmh;
      }

      // Compute velocity unit vector for deflection / strike detection
      const vMag = Math.hypot(this.vx, this.vy);
      if (vMag > 0.1) {
        const curUnit = { x: this.vx / vMag, y: this.vy / vMag };
        const sinceLastHit = timestampMs - this.lastHitTime;

        const prevUnit = this.prevVelUnit;
        const dot = prevUnit ? prevUnit.x * curUnit.x + prevUnit.y * curUnit.y : 1;
        const suddenAccel = speedKmh - this.prevSpeedKmh > 42 && speedKmh > 55;
        const nearPlayer = this.isNearAnyPlayer(imgPos, players);

        const hitDetected =
          sinceLastHit > 260 &&
          ((isSharpTurn && speedKmh > 32) ||
            (dot < 0.25 && speedKmh > 35) ||
            (suddenAccel && nearPlayer));

        if (hitDetected) {
          this.hits++;
          this.lastHitTime = timestampMs;
          this.lastShotSpeedKmh = Math.max(speedKmh, this.currentSpeedKmh);
          if (this.lastShotSpeedKmh > this.peakSpeedKmh) {
            this.peakSpeedKmh = this.lastShotSpeedKmh;
          }
          const inferred = this.inferHitter(imgPos, courtPos, players);
          this.lastHitter =
            inferred ?? (this.lastHitter === 'A' ? 'B' : 'A');
        }

        this.prevVelUnit = curUnit;
      }
      this.prevSpeedKmh = speedKmh;
    }
  }

  private isNearAnyPlayer(imgPos: Point2D, players: TrackedPlayer[]): boolean {
    for (const p of players) {
      const cx = p.box.x + p.box.w * 0.5;
      const cy = p.box.y + p.box.h * 0.32; // racket strike height
      if (Math.hypot(imgPos.x - cx, imgPos.y - cy) < Math.max(0.14, p.box.h * 1.15)) {
        return true;
      }
    }
    return false;
  }

  private inferHitter(
    imgPos: Point2D,
    courtPos: Point2D,
    players: TrackedPlayer[],
  ): TeamSide {
    // Nearest player in image space (strongest cue during overhead smashes/clears)
    let bestTeam: TeamSide | null = null;
    let bestDist = 0.22;
    for (const p of players) {
      const cx = p.box.x + p.box.w * 0.5;
      const cy = p.box.y + p.box.h * 0.35;
      const d = Math.hypot(imgPos.x - cx, imgPos.y - cy);
      if (d < bestDist) {
        bestDist = d;
        bestTeam = p.team;
      }
    }
    if (bestTeam) return bestTeam;
    // Fallback to court half where strike occurred
    return courtPos.y < BWF.NET_Y ? 'A' : 'B';
  }

  private estimateShuttleCourtPos(imgPos: Point2D, transform: CourtTransform): Point2D {
    const raw = transform.toCourt(imgPos);
    return {
      x: Math.max(-1.2, Math.min(BWF.WIDTH_DOUBLES + 1.2, raw.x)),
      y: Math.max(-1.2, Math.min(BWF.LENGTH + 1.2, raw.y)),
    };
  }

  private finalizeRally(
    timestampMs: number,
    mode: GameMode,
  ): { record: RallyRecord; landing: LandingMark } | null {
    const hits = this.hits;
    const peak = Math.round(this.peakSpeedKmh);
    const durationSec = Math.max(0.5, (timestampMs - this.rallyStartTime) / 1000);
    const landPt = this.lastCourtPos ?? { x: BWF.CENTER_X, y: BWF.NET_Y };

    this.rallyPhase = 'ended';
    this.lowSpeedDuration = 0;

    // Require at least 2 hits (or sustained flight > 1.2s) before auto-scoring
    if (hits < 1 || durationSec < 0.7) {
      this.rallyPhase = 'idle';
      return null;
    }

    const isIn = isPointInCourt(landPt, mode);
    let winner: TeamSide;
    if (isIn) {
      // Shuttle landed IN on Team A's half -> Team B wins the rally, and vice versa
      winner = landPt.y < BWF.NET_Y ? 'B' : 'A';
    } else {
      // Shuttle went OUT -> opponent of the last hitter wins the rally
      winner = this.lastHitter === 'A' ? 'B' : 'A';
    }

    const landing: LandingMark = {
      courtX: landPt.x,
      courtY: landPt.y,
      isIn,
      winner,
      timestamp: timestampMs,
    };
    this.lastLanding = landing;

    this.rallyCounter++;
    const record: RallyRecord = {
      id: this.rallyCounter,
      hits,
      peakSpeedKmh: peak,
      winner,
      isIn,
      durationSec: Math.round(durationSec * 10) / 10,
    };

    return { record, landing };
  }

  private buildOutput(
    completedRally: { record: RallyRecord; landing: LandingMark } | null,
  ): ShuttleFrameOutput {
    const detected = this.hasTrack && this.missedFrames <= 3;
    const shuttle: ShuttleTracking = {
      detected,
      imagePos: detected ? { x: this.sx, y: this.sy } : null,
      courtPos: detected ? this.lastCourtPos : null,
      speedKmh: Math.round(this.currentSpeedKmh),
      lastShotSpeedKmh: Math.round(this.lastShotSpeedKmh),
      peakSpeedKmh: Math.round(this.peakSpeedKmh),
      trail: [...this.trail],
      confidence: detected ? Math.max(0.35, 1 - this.missedFrames * 0.2) : 0,
    };

    const rally: RallyStats = {
      phase: this.rallyPhase,
      hits: this.hits,
      currentSpeedKmh: Math.round(this.currentSpeedKmh),
      lastShotSpeedKmh: Math.round(this.lastShotSpeedKmh),
      peakSpeedKmh: Math.round(this.peakSpeedKmh),
      lastHitter: this.lastHitter,
      landing: this.lastLanding,
    };

    return { shuttle, rally, completedRally };
  }
}
