import { describe, expect, it } from 'vitest';
import {
  BWF,
  BWF_COURT_LINES,
  DEFAULT_COURT_QUAD,
  buildCourtTransform,
  isPointInCourt,
  isValidCourtQuad,
} from './homography';
import { CourtScanner, sampleCourtFloorColor } from './courtScanner';
import { PlayerTracker } from './playerTracker';
import { ShuttleTracker } from './shuttleTracker';
import {
  adjustScore,
  awardPoint,
  checkSetWinner,
  createInitialMatch,
  swapTeams,
} from '../utils/scoring';

describe('BWF Homography & Court Geometry', () => {
  it('round-trips court meters <-> normalized image coords accurately', () => {
    const tf = buildCourtTransform(DEFAULT_COURT_QUAD);
    expect(tf).not.toBeNull();

    const samples = [
      { x: 0, y: 0 },
      { x: BWF.WIDTH_DOUBLES, y: 0 },
      { x: BWF.CENTER_X, y: BWF.NET_Y },
      { x: BWF.SINGLES_MIN_X, y: BWF.NEAR_SHORT_SERVICE_Y },
      { x: BWF.WIDTH_DOUBLES, y: BWF.LENGTH },
    ];

    for (const pt of samples) {
      const img = tf!.toImage(pt);
      const back = tf!.toCourt(img);
      expect(back.x).toBeCloseTo(pt.x, 4);
      expect(back.y).toBeCloseTo(pt.y, 4);
    }
  });

  it('distinguishes singles (5.18m) vs doubles (6.10m) tramlines properly', () => {
    // Point inside outer side tramline (x = 0.20m) is IN for doubles, OUT for singles
    const sideTramPoint = { x: 0.2, y: 9.5 };
    expect(isPointInCourt(sideTramPoint, 'doubles')).toBe(true);
    expect(isPointInCourt(sideTramPoint, 'singles')).toBe(false);

    // Center court point is IN for both
    const midPoint = { x: 3.05, y: 10.0 };
    expect(isPointInCourt(midPoint, 'doubles')).toBe(true);
    expect(isPointInCourt(midPoint, 'singles')).toBe(true);

    // Behind baseline is OUT for both
    const deepOut = { x: 3.05, y: 13.7 };
    expect(isPointInCourt(deepOut, 'doubles')).toBe(false);
    expect(isPointInCourt(deepOut, 'singles')).toBe(false);
  });

  it('rejects concave / inverted court quads', () => {
    expect(isValidCourtQuad(DEFAULT_COURT_QUAD)).toBe(true);
    const inverted = [
      DEFAULT_COURT_QUAD[3],
      DEFAULT_COURT_QUAD[2],
      DEFAULT_COURT_QUAD[1],
      DEFAULT_COURT_QUAD[0],
    ] as typeof DEFAULT_COURT_QUAD;
    expect(isValidCourtQuad(inverted)).toBe(false);
  });
});

describe('CourtScanner Hough + BWF Template Verification', () => {
  it('detects white BWF court lines and samples green floor color', () => {
    const w = 320;
    const h = 180;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Fill matte green court background
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 34;
      rgba[i * 4 + 1] = 104;
      rgba[i * 4 + 2] = 82;
      rgba[i * 4 + 3] = 255;
    }

    const tf = buildCourtTransform(DEFAULT_COURT_QUAD)!;
    // Rasterize crisp white BWF court tape lines onto pixel buffer
    const drawSeg = (x0: number, y0: number, x1: number, y1: number) => {
      const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2);
      for (let s = 0; s <= steps; s++) {
        const t = s / Math.max(1, steps);
        const cx = Math.round(x0 + (x1 - x0) * t);
        const cy = Math.round(y0 + (y1 - y0) * t);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const px = cx + dx;
            const py = cy + dy;
            if (px < 0 || px >= w || py < 0 || py >= h) continue;
            const idx = (py * w + px) * 4;
            rgba[idx] = 242;
            rgba[idx + 1] = 244;
            rgba[idx + 2] = 246;
          }
        }
      }
    };

    for (const seg of BWF_COURT_LINES) {
      if (seg.kind === 'net') continue;
      const a = tf.toImage(seg.p1);
      const b = tf.toImage(seg.p2);
      drawSeg(a.x * w, a.y * h, b.x * w, b.y * h);
    }

    const scanner = new CourtScanner(w, h);
    const res = scanner.scanFrame(rgba, w, h);

    expect(res.found).toBe(true);
    expect(res.confidence).toBeGreaterThan(0.5);
    expect(res.quad).not.toBeNull();

    // Detected corners should sit close to ground truth DEFAULT_COURT_QUAD
    for (let i = 0; i < 4; i++) {
      const err = Math.hypot(
        res.quad![i].x - DEFAULT_COURT_QUAD[i].x,
        res.quad![i].y - DEFAULT_COURT_QUAD[i].y,
      );
      expect(err).toBeLessThan(0.06);
    }

    const floor = sampleCourtFloorColor(rgba, w, h, res.quad!);
    expect(Math.abs(floor.r - 34)).toBeLessThan(10);
    expect(Math.abs(floor.g - 104)).toBeLessThan(10);
    expect(Math.abs(floor.b - 82)).toBeLessThan(10);
  });
});

describe('BWF 21-Point Scoring Engine', () => {
  it('enforces win-by-2 deuce and 30-point cap', () => {
    expect(checkSetWinner(21, 19)).toBe('A');
    expect(checkSetWinner(21, 20)).toBeNull();
    expect(checkSetWinner(22, 20)).toBe('A');
    expect(checkSetWinner(29, 29)).toBeNull();
    expect(checkSetWinner(30, 29)).toBe('A');
    expect(checkSetWinner(29, 30)).toBe('B');
  });

  it('advances sets and handles manual adjustments & swaps', () => {
    let m = createInitialMatch('An', 'Binh');
    for (let i = 0; i < 20; i++) m = awardPoint(m, 'A');
    expect(m.scoreA).toBe(20);
    expect(m.setsA).toBe(0);

    // 21st point wins Set 1 and starts Set 2 at 0-0
    m = awardPoint(m, 'A');
    expect(m.setsA).toBe(1);
    expect(m.setNumber).toBe(2);
    expect(m.scoreA).toBe(0);

    m = adjustScore(m, 'B', 1);
    expect(m.scoreB).toBe(1);
    m = swapTeams(m);
    expect(m.scoreA).toBe(1);
    expect(m.setsB).toBe(1);
    expect(m.teamAName).toBe('Binh');
  });
});

describe('PlayerTracker Singles & Doubles + ShuttleTracker End-to-End', () => {
  const fillCourt = (w: number, h: number) => {
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 34;
      rgba[i * 4 + 1] = 104;
      rgba[i * 4 + 2] = 82;
      rgba[i * 4 + 3] = 255;
    }
    return rgba;
  };

  const paintRect = (
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
    x0: number,
    y0: number,
    bw: number,
    bh: number,
    r: number,
    g: number,
    b: number,
  ) => {
    const ix0 = Math.max(0, Math.floor(x0 * w));
    const iy0 = Math.max(0, Math.floor(y0 * h));
    const ix1 = Math.min(w - 1, Math.ceil((x0 + bw) * w));
    const iy1 = Math.min(h - 1, Math.ceil((y0 + bh) * h));
    for (let y = iy0; y <= iy1; y++) {
      for (let x = ix0; x <= ix1; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
      }
    }
  };

  it('tracks 2 players in Singles and 4 players in Doubles mapped onto BWF court', () => {
    const w = 320;
    const h = 180;
    const tf = buildCourtTransform(DEFAULT_COURT_QUAD)!;
    const floor = { r: 34, g: 104, b: 82, std: 16 };
    const tracker = new PlayerTracker(160, 90);

    // Paint 4 realistic human silhouettes standing on Far (A) & Near (B) court halves
    const positions = [
      { cx: 1.8, cy: 2.8, bw: 0.04, bh: 0.12, rgb: [30, 36, 48] },
      { cx: 4.3, cy: 3.6, bw: 0.04, bh: 0.13, rgb: [40, 46, 60] },
      { cx: 1.7, cy: 9.8, bw: 0.06, bh: 0.19, rgb: [220, 224, 232] },
      { cx: 4.4, cy: 10.6, bw: 0.06, bh: 0.2, rgb: [200, 210, 220] },
    ];

    const renderPlayersFrame = () => {
      const rgba = fillCourt(w, h);
      for (const p of positions) {
        const feet = tf.toImage({ x: p.cx, y: p.cy });
        paintRect(
          rgba,
          w,
          h,
          feet.x - p.bw * 0.5,
          feet.y - p.bh,
          p.bw,
          p.bh,
          p.rgb[0],
          p.rgb[1],
          p.rgb[2],
        );
      }
      return rgba;
    };

    // Frame 1 initializes background; Frame 2+ detects all 4 players in Doubles
    const frame = renderPlayersFrame();
    tracker.update(frame, w, h, tf, floor, 'doubles');
    const doublesPlayers = tracker.update(frame, w, h, tf, floor, 'doubles');

    expect(doublesPlayers.length).toBe(4);
    expect(doublesPlayers.filter((p) => p.team === 'A').length).toBe(2);
    expect(doublesPlayers.filter((p) => p.team === 'B').length).toBe(2);

    // Switching to Singles enforces max 1 player per side (2 total)
    const singlesPlayers = tracker.update(frame, w, h, tf, floor, 'singles');
    expect(singlesPlayers.length).toBe(2);
    expect(singlesPlayers.filter((p) => p.team === 'A').length).toBe(1);
    expect(singlesPlayers.filter((p) => p.team === 'B').length).toBe(1);
  });

  it('tracks moving shuttlecock, builds trail, counts hits on reversals, and computes speed', () => {
    const w = 384;
    const h = 216;
    const tf = buildCourtTransform(DEFAULT_COURT_QUAD)!;
    const shuttleTracker = new ShuttleTracker(w, h);

    // Simulate a 2-shot rally: Near -> Far (0..18 frames), sharp reversal Far -> Near (19..38 frames), then idle
    let maxHits = 0;
    let maxSpeed = 0;
    let maxTrail = 0;
    let completed = null;

    for (let f = 0; f < 95; f++) {
      const tMs = f * 33; // 30fps
      const rgba = fillCourt(w, h);

      let pos: { x: number; y: number } | null = null;
      if (f < 20) {
        const u = f / 19;
        pos = { x: 0.42 + u * 0.16, y: 0.78 - u * 0.48 };
      } else if (f < 42) {
        const u = (f - 20) / 21;
        pos = { x: 0.58 - u * 0.14, y: 0.30 + u * 0.46 };
      }

      if (pos) {
        // Draw crisp white shuttlecock (~4x4 px)
        paintRect(rgba, w, h, pos.x - 0.006, pos.y - 0.009, 0.012, 0.018, 250, 252, 255);
      }

      const out = shuttleTracker.update(rgba, w, h, tMs, tf, [], 'singles');
      maxHits = Math.max(maxHits, out.rally.hits);
      maxSpeed = Math.max(maxSpeed, out.rally.peakSpeedKmh);
      maxTrail = Math.max(maxTrail, out.shuttle.trail.length);
      if (out.completedRally) completed = out.completedRally;
    }

    expect(maxHits).toBeGreaterThanOrEqual(2);
    expect(maxSpeed).toBeGreaterThan(25);
    expect(maxSpeed).toBeLessThan(400);
    expect(maxTrail).toBeGreaterThanOrEqual(5);
    expect(completed).not.toBeNull();
  });
});

