import type { CourtQuad, GameMode, Mat3, Point2D } from '../types/tracking';

/**
 * Official BWF Badminton Court Dimensions (in meters)
 * Origin (0, 0) = Far-Left outer doubles corner
 * X axis: left -> right (0 .. 6.10m)
 * Y axis: far baseline -> near baseline (0 .. 13.40m)
 */
export const BWF = {
  LENGTH: 13.4,
  WIDTH_DOUBLES: 6.1,
  WIDTH_SINGLES: 5.18,
  TRAMLINE_SIDE: 0.46, // (6.10 - 5.18) / 2
  TRAMLINE_BACK: 0.76, // doubles long service line from baseline
  SHORT_SERVICE_FROM_NET: 1.98,
  NET_Y: 6.7,
  NET_HEIGHT_POST: 1.55,
  NET_HEIGHT_CENTER: 1.524,
  CENTER_X: 3.05,
  SINGLES_MIN_X: 0.46,
  SINGLES_MAX_X: 5.64,
  FAR_SHORT_SERVICE_Y: 6.7 - 1.98, // 4.72
  NEAR_SHORT_SERVICE_Y: 6.7 + 1.98, // 8.68
  FAR_DOUBLES_LONG_Y: 0.76,
  NEAR_DOUBLES_LONG_Y: 13.4 - 0.76, // 12.64
} as const;

export const COURT_CORNERS_METERS: [Point2D, Point2D, Point2D, Point2D] = [
  { x: 0, y: 0 },
  { x: BWF.WIDTH_DOUBLES, y: 0 },
  { x: BWF.WIDTH_DOUBLES, y: BWF.LENGTH },
  { x: 0, y: BWF.LENGTH },
];

export const DEFAULT_COURT_QUAD: CourtQuad = [
  { x: 0.27, y: 0.27 }, // Far-Left
  { x: 0.73, y: 0.27 }, // Far-Right
  { x: 0.90, y: 0.87 }, // Near-Right
  { x: 0.10, y: 0.87 }, // Near-Left
];

export interface CourtLineSegment {
  p1: Point2D;
  p2: Point2D;
  kind: 'outer' | 'singles' | 'service' | 'net' | 'center';
}

/**
 * All official BWF court lines in meters for both 2D mini-map and perspective camera overlay.
 */
export const BWF_COURT_LINES: CourtLineSegment[] = [
  // Outer doubles boundary
  { p1: { x: 0, y: 0 }, p2: { x: BWF.WIDTH_DOUBLES, y: 0 }, kind: 'outer' },
  { p1: { x: BWF.WIDTH_DOUBLES, y: 0 }, p2: { x: BWF.WIDTH_DOUBLES, y: BWF.LENGTH }, kind: 'outer' },
  { p1: { x: BWF.WIDTH_DOUBLES, y: BWF.LENGTH }, p2: { x: 0, y: BWF.LENGTH }, kind: 'outer' },
  { p1: { x: 0, y: BWF.LENGTH }, p2: { x: 0, y: 0 }, kind: 'outer' },
  // Singles sidelines
  { p1: { x: BWF.SINGLES_MIN_X, y: 0 }, p2: { x: BWF.SINGLES_MIN_X, y: BWF.LENGTH }, kind: 'singles' },
  { p1: { x: BWF.SINGLES_MAX_X, y: 0 }, p2: { x: BWF.SINGLES_MAX_X, y: BWF.LENGTH }, kind: 'singles' },
  // Doubles long service lines
  { p1: { x: 0, y: BWF.FAR_DOUBLES_LONG_Y }, p2: { x: BWF.WIDTH_DOUBLES, y: BWF.FAR_DOUBLES_LONG_Y }, kind: 'service' },
  { p1: { x: 0, y: BWF.NEAR_DOUBLES_LONG_Y }, p2: { x: BWF.WIDTH_DOUBLES, y: BWF.NEAR_DOUBLES_LONG_Y }, kind: 'service' },
  // Short service lines
  { p1: { x: 0, y: BWF.FAR_SHORT_SERVICE_Y }, p2: { x: BWF.WIDTH_DOUBLES, y: BWF.FAR_SHORT_SERVICE_Y }, kind: 'service' },
  { p1: { x: 0, y: BWF.NEAR_SHORT_SERVICE_Y }, p2: { x: BWF.WIDTH_DOUBLES, y: BWF.NEAR_SHORT_SERVICE_Y }, kind: 'service' },
  // Center lines (split across service courts)
  { p1: { x: BWF.CENTER_X, y: 0 }, p2: { x: BWF.CENTER_X, y: BWF.FAR_SHORT_SERVICE_Y }, kind: 'center' },
  { p1: { x: BWF.CENTER_X, y: BWF.NEAR_SHORT_SERVICE_Y }, p2: { x: BWF.CENTER_X, y: BWF.LENGTH }, kind: 'center' },
  // Net line
  { p1: { x: 0, y: BWF.NET_Y }, p2: { x: BWF.WIDTH_DOUBLES, y: BWF.NET_Y }, kind: 'net' },
];

/**
 * Solves an 8x8 linear system Ax = b via Gaussian elimination with partial pivoting.
 */
function solve8x8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(M[r][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-12) return null;

    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let c = col; c <= n; c++) {
      M[col][c] /= pivot;
    }

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Computes projective 3x3 homography mapping 4 source points -> 4 destination points.
 */
export function computeHomography(
  src: readonly [Point2D, Point2D, Point2D, Point2D],
  dst: readonly [Point2D, Point2D, Point2D, Point2D],
): Mat3 | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  const h = solve8x8(A, b);
  if (!h) return null;

  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function applyHomography(H: Mat3, p: Point2D): Point2D {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  const safeW = Math.abs(w) < 1e-9 ? (w < 0 ? -1e-9 : 1e-9) : w;
  return {
    x: (H[0] * p.x + H[1] * p.y + H[2]) / safeW,
    y: (H[3] * p.x + H[4] * p.y + H[5]) / safeW,
  };
}

export interface CourtTransform {
  imgToCourt: Mat3;
  courtToImg: Mat3;
  toCourt: (imgNorm: Point2D) => Point2D;
  toImage: (courtMeters: Point2D) => Point2D;
  /**
   * Estimates meters-per-normalized-image-unit at a given image location.
   * Useful for realistic airborne shuttlecock speed computation even when
   * shuttle flies above the floor plane.
   */
  localMetersPerUnit: (imgNorm: Point2D) => { mx: number; my: number };
}

export function buildCourtTransform(quad: CourtQuad): CourtTransform | null {
  const imgToCourt = computeHomography(quad, COURT_CORNERS_METERS);
  const courtToImg = computeHomography(COURT_CORNERS_METERS, quad);
  if (!imgToCourt || !courtToImg) return null;

  const toCourt = (p: Point2D) => applyHomography(imgToCourt, p);
  const toImage = (p: Point2D) => applyHomography(courtToImg, p);

  const localMetersPerUnit = (p: Point2D) => {
    const eps = 0.005;
    // Clamp y into valid projection zone below horizon to avoid division singularities
    const minY = Math.min(quad[0].y, quad[1].y);
    const clampedY = Math.max(minY + 0.015, Math.min(0.98, p.y));
    const base = toCourt({ x: p.x, y: clampedY });
    const dx = toCourt({ x: p.x + eps, y: clampedY });
    const dy = toCourt({ x: p.x, y: clampedY + eps });
    const mx = Math.hypot(dx.x - base.x, dx.y - base.y) / eps;
    const my = Math.hypot(dy.x - base.x, dy.y - base.y) / eps;
    return {
      mx: Math.max(2, Math.min(45, mx)),
      my: Math.max(2, Math.min(60, my)),
    };
  };

  return { imgToCourt, courtToImg, toCourt, toImage, localMetersPerUnit };
}

/**
 * Checks whether a court-plane point (meters) sits right on an official BWF white tape line.
 * Used to suppress static white floor tape without accidentally suppressing players in white jerseys.
 */
export function isOnBwfCourtLine(p: Point2D, tol = 0.11): boolean {
  if (p.x < -tol || p.x > BWF.WIDTH_DOUBLES + tol || p.y < -tol || p.y > BWF.LENGTH + tol) {
    return false;
  }
  // Vertical lines (sidelines, singles sidelines, center service lines)
  if (
    Math.abs(p.x) <= tol ||
    Math.abs(p.x - BWF.WIDTH_DOUBLES) <= tol ||
    Math.abs(p.x - BWF.SINGLES_MIN_X) <= tol ||
    Math.abs(p.x - BWF.SINGLES_MAX_X) <= tol
  ) {
    return true;
  }
  if (
    Math.abs(p.x - BWF.CENTER_X) <= tol &&
    (p.y <= BWF.FAR_SHORT_SERVICE_Y + tol || p.y >= BWF.NEAR_SHORT_SERVICE_Y - tol)
  ) {
    return true;
  }
  // Horizontal lines (baselines, doubles long service lines, short service lines)
  if (
    Math.abs(p.y) <= tol ||
    Math.abs(p.y - BWF.LENGTH) <= tol ||
    Math.abs(p.y - BWF.FAR_DOUBLES_LONG_Y) <= tol ||
    Math.abs(p.y - BWF.NEAR_DOUBLES_LONG_Y) <= tol ||
    Math.abs(p.y - BWF.FAR_SHORT_SERVICE_Y) <= tol ||
    Math.abs(p.y - BWF.NEAR_SHORT_SERVICE_Y) <= tol
  ) {
    return true;
  }
  return false;
}

/**
 * Checks whether a court position (in meters) is IN bounds for singles or doubles.
 * Adds small 0.04m line-thickness tolerance (BWF line width is 40mm).
 */
export function isPointInCourt(courtPos: Point2D, mode: GameMode): boolean {
  const tol = 0.04;
  const minX = mode === 'singles' ? BWF.SINGLES_MIN_X - tol : -tol;
  const maxX = mode === 'singles' ? BWF.SINGLES_MAX_X + tol : BWF.WIDTH_DOUBLES + tol;
  const minY = -tol;
  const maxY = BWF.LENGTH + tol;
  return (
    courtPos.x >= minX &&
    courtPos.x <= maxX &&
    courtPos.y >= minY &&
    courtPos.y <= maxY
  );
}

/**
 * Validates that a quad is convex, non-degenerate, and ordered TL -> TR -> BR -> BL.
 */
export function isValidCourtQuad(quad: CourtQuad): boolean {
  const cross = (o: Point2D, a: Point2D, b: Point2D) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  // Clockwise in image coords (y downward) -> positive cross product at every corner
  for (let i = 0; i < 4; i++) {
    const o = quad[i];
    const a = quad[(i + 1) % 4];
    const b = quad[(i + 2) % 4];
    if (cross(o, a, b) <= 1e-4) return false;
  }

  // Far edge should generally be above near edge
  const farY = (quad[0].y + quad[1].y) * 0.5;
  const nearY = (quad[2].y + quad[3].y) * 0.5;
  if (nearY - farY < 0.12) return false;

  const topWidth = Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y);
  const botWidth = Math.hypot(quad[2].x - quad[3].x, quad[2].y - quad[3].y);
  if (topWidth < 0.1 || botWidth < 0.15) return false;

  return true;
}

/**
 * Point-in-polygon check (ray casting) for normalized image coordinates.
 */
export function pointInQuad(p: Point2D, quad: CourtQuad): boolean {
  let inside = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    const xi = quad[i].x;
    const yi = quad[i].y;
    const xj = quad[j].x;
    const yj = quad[j].y;
    const intersect =
      yi > p.y !== yj > p.y &&
      p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
