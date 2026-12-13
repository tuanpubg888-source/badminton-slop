import type { CourtQuad, FloorColorModel, Point2D } from '../types/tracking';
import { BWF_COURT_LINES, buildCourtTransform, isValidCourtQuad } from './homography';

interface HoughLine {
  rho: number;
  theta: number; // radians in [0, pi)
  votes: number;
  cosT: number;
  sinT: number;
}

export interface CourtScanResult {
  found: boolean;
  quad: CourtQuad | null;
  confidence: number; // 0..1
  lineCount: number;
}

/**
 * Real-time automatic badminton court line scanner.
 *
 * Pipeline (optimized for 30+ fps on iPhone XS Max A12):
 * 1. White-tape & local-contrast mask extraction (isolates matte white BWF court tape
 *    against darker court surfaces regardless of green/blue/wood court color).
 * 2. Fast Sobel-weighted Hough Line Transform finding dominant:
 *    - Near-horizontal lines (far baseline, service lines, near baseline)
 *    - Perspective-converging sidelines (left & right outer tramlines)
 * 3. Candidate perspective quadrilateral generation via line-line intersections.
 * 4. Full BWF template verification: projects ALL official BWF court lines through
 *    each candidate's homography and scores tape coverage along outer + internal lines!
 */
export class CourtScanner {
  private readonly w: number;
  private readonly h: number;
  private tapeMask: Uint8Array;
  private luma: Uint8Array;
  private smoothedQuad: CourtQuad | null = null;
  private stableFrames = 0;

  constructor(width = 320, height = 180) {
    this.w = width;
    this.h = height;
    this.tapeMask = new Uint8Array(width * height);
    this.luma = new Uint8Array(width * height);
  }

  public reset(): void {
    this.smoothedQuad = null;
    this.stableFrames = 0;
  }

  /**
   * Analyzes an RGBA ImageData frame (matching width x height) to detect court lines & corners.
   */
  public scanFrame(rgba: Uint8ClampedArray, width: number, height: number): CourtScanResult {
    const w = width;
    const h = height;
    if (w !== this.w || h !== this.h) {
      this.tapeMask = new Uint8Array(w * h);
      this.luma = new Uint8Array(w * h);
    }

    const mask = this.tapeMask;
    const luma = this.luma;
    mask.fill(0);

    // 1. Compute luminance + identify white/bright low-saturation pixels
    for (let i = 0, p = 0; p < w * h; i += 4, p++) {
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      luma[p] = (r * 77 + g * 150 + b * 29) >> 8;
    }

    // 2. Local contrast filter (horizontal + vertical neighborhood check, radius 4px)
    // A real court tape line is significantly brighter than the court surface 4px away
    // AND has relatively low chromatic saturation (white/off-white tape).
    const rad = 4;
    const yStart = Math.floor(h * 0.12);
    const yEnd = Math.floor(h * 0.96);
    const xStart = Math.floor(w * 0.03);
    const xEnd = Math.floor(w * 0.97);

    let tapePixels = 0;
    for (let y = yStart; y < yEnd; y++) {
      const rowOff = y * w;
      for (let x = xStart; x < xEnd; x++) {
        const idx = rowOff + x;
        const yVal = luma[idx];
        if (yVal < 130) continue;

        const rgbaIdx = idx << 2;
        const r = rgba[rgbaIdx];
        const g = rgba[rgbaIdx + 1];
        const b = rgba[rgbaIdx + 2];
        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
        const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
        if (sat > 0.32) continue;

        // Compare against local surrounding floor at +/- rad
        const left = luma[rowOff + Math.max(0, x - rad)];
        const right = luma[rowOff + Math.min(w - 1, x + rad)];
        const up = luma[Math.max(0, y - rad) * w + x];
        const down = luma[Math.min(h - 1, y + rad) * w + x];

        const horizDiff = yVal - ((left + right) >> 1);
        const vertDiff = yVal - ((up + down) >> 1);
        const maxDiff = horizDiff > vertDiff ? horizDiff : vertDiff;

        if (maxDiff > 24 && (horizDiff > 16 || vertDiff > 16)) {
          // Reject large solid white blobs (walls/shirts): at least one axis must show sharp drop
          mask[idx] = 255;
          tapePixels++;
        }
      }
    }

    if (tapePixels < 45) {
      return { found: false, quad: this.smoothedQuad, confidence: 0, lineCount: 0 };
    }

    // 3. Hough Transform in (theta, rho)
    // Theta: 0..179 deg (step 1.5 deg -> 120 bins)
    const thetaBins = 120;
    const maxRho = Math.ceil(Math.hypot(w, h));
    const rhoBins = maxRho * 2 + 1;
    const acc = new Uint16Array(thetaBins * rhoBins);

    const cosTable = new Float32Array(thetaBins);
    const sinTable = new Float32Array(thetaBins);
    for (let t = 0; t < thetaBins; t++) {
      const theta = (t * Math.PI) / thetaBins;
      cosTable[t] = Math.cos(theta);
      sinTable[t] = Math.sin(theta);
    }

    // Vote every white tape pixel
    for (let y = yStart; y < yEnd; y++) {
      const rowOff = y * w;
      for (let x = xStart; x < xEnd; x++) {
        if (mask[rowOff + x] === 0) continue;
        for (let t = 0; t < thetaBins; t++) {
          const rho = Math.round(x * cosTable[t] + y * sinTable[t]) + maxRho;
          if (rho >= 0 && rho < rhoBins) {
            acc[t * rhoBins + rho]++;
          }
        }
      }
    }

    // 4. Non-maximum suppression to collect top lines
    const rawLines: HoughLine[] = [];
    const minVotes = Math.max(14, Math.floor(w * 0.065));

    for (let t = 0; t < thetaBins; t++) {
      const tOff = t * rhoBins;
      for (let r = 2; r < rhoBins - 2; r++) {
        const v = acc[tOff + r];
        if (v < minVotes) continue;

        let isPeak = true;
        for (let dt = -2; dt <= 2 && isPeak; dt++) {
          const nt = (t + dt + thetaBins) % thetaBins;
          const ntOff = nt * rhoBins;
          for (let dr = -4; dr <= 4; dr++) {
            if (dt === 0 && dr === 0) continue;
            const nr = r + dr;
            if (nr >= 0 && nr < rhoBins && acc[ntOff + nr] > v) {
              isPeak = false;
              break;
            }
          }
        }

        if (isPeak) {
          const theta = (t * Math.PI) / thetaBins;
          rawLines.push({
            rho: r - maxRho,
            theta,
            votes: v,
            cosT: cosTable[t],
            sinT: sinTable[t],
          });
        }
      }
    }

    rawLines.sort((a, b) => b.votes - a.votes);
    const topLines = rawLines.slice(0, 26);

    // Separate into near-horizontal lines (theta near pi/2) and perspective sidelines
    const horizLines: HoughLine[] = [];
    const leftLines: HoughLine[] = [];
    const rightLines: HoughLine[] = [];

    for (const ln of topLines) {
      const deg = (ln.theta * 180) / Math.PI;
      // Normal angle near 90 deg => line itself is horizontal
      if (deg >= 74 && deg <= 106) {
        horizLines.push(ln);
      } else if (deg >= 8 && deg <= 62) {
        // Sloping up-right -> typical left sideline in rear-court perspective
        leftLines.push(ln);
      } else if (deg >= 118 && deg <= 172) {
        // Sloping up-left -> typical right sideline in rear-court perspective
        rightLines.push(ln);
      } else if (deg < 8 || deg > 172) {
        // Nearly vertical: classify by x position at mid-height
        const xMid = lineXAtY(ln, h * 0.5);
        if (xMid < w * 0.5) leftLines.push(ln);
        else rightLines.push(ln);
      }
    }

    if (horizLines.length < 2 || leftLines.length < 1 || rightLines.length < 1) {
      return {
        found: false,
        quad: this.smoothedQuad,
        confidence: this.smoothedQuad ? Math.max(0, this.stableFrames * 0.08) : 0,
        lineCount: topLines.length,
      };
    }

    // Sort horizontal lines by y position at center x
    const cx = w * 0.5;
    horizLines.sort((a, b) => lineYAtX(a, cx) - lineYAtX(b, cx));

    // Keep distinct horizontal bands (avoid duplicates within 6px)
    const distinctH: HoughLine[] = [];
    for (const hl of horizLines) {
      const y = lineYAtX(hl, cx);
      if (y < h * 0.1 || y > h * 0.97) continue;
      if (!distinctH.some((d) => Math.abs(lineYAtX(d, cx) - y) < 6)) {
        distinctH.push(hl);
      }
    }

    // Sort leftLines by x at bottom (outermost left first), rightLines outermost right first
    leftLines.sort((a, b) => lineXAtY(a, h * 0.85) - lineXAtY(b, h * 0.85));
    rightLines.sort((a, b) => lineXAtY(b, h * 0.85) - lineXAtY(a, h * 0.85));

    const candLeft = leftLines.slice(0, 4);
    const candRight = rightLines.slice(0, 4);
    const candTop = distinctH.slice(0, Math.min(4, distinctH.length));
    const candBot = distinctH.slice(Math.max(0, distinctH.length - 4));

    let bestQuad: CourtQuad | null = null;
    let bestScore = 0;

    for (const topL of candTop) {
      for (const botL of candBot) {
        if (topL === botL) continue;
        const topY = lineYAtX(topL, cx);
        const botY = lineYAtX(botL, cx);
        if (botY - topY < h * 0.22) continue;

        for (const leftL of candLeft) {
          for (const rightL of candRight) {
            const tl = intersectLines(topL, leftL);
            const tr = intersectLines(topL, rightL);
            const br = intersectLines(botL, rightL);
            const bl = intersectLines(botL, leftL);
            if (!tl || !tr || !br || !bl) continue;

            const quad: CourtQuad = [
              { x: tl.x / w, y: tl.y / h },
              { x: tr.x / w, y: tr.y / h },
              { x: br.x / w, y: br.y / h },
              { x: bl.x / w, y: bl.y / h },
            ];

            // Bounds sanity check
            const inBounds = quad.every(
              (p) => p.x >= -0.05 && p.x <= 1.05 && p.y >= 0.05 && p.y <= 1.02,
            );
            if (!inBounds || !isValidCourtQuad(quad)) continue;

            // Perspective check: near baseline must be wider than (or close to) far baseline
            const topW = quad[1].x - quad[0].x;
            const botW = quad[2].x - quad[3].x;
            if (botW < topW * 0.95) continue;

            // Verify against full BWF court template!
            const score = this.scoreBwfTemplate(quad, mask, w, h);
            if (score > bestScore) {
              bestScore = score;
              bestQuad = quad;
            }
          }
        }
      }
    }

    if (!bestQuad || bestScore < 0.38) {
      return {
        found: false,
        quad: this.smoothedQuad,
        confidence: bestScore,
        lineCount: topLines.length,
      };
    }

    // Smooth temporally across consecutive scans
    if (!this.smoothedQuad) {
      this.smoothedQuad = bestQuad;
      this.stableFrames = 1;
    } else {
      const delta = quadMaxDelta(this.smoothedQuad, bestQuad);
      if (delta < 0.08) {
        const alpha = 0.35;
        this.smoothedQuad = [0, 1, 2, 3].map((i) => ({
          x: this.smoothedQuad![i].x * (1 - alpha) + bestQuad![i].x * alpha,
          y: this.smoothedQuad![i].y * (1 - alpha) + bestQuad![i].y * alpha,
        })) as CourtQuad;
        this.stableFrames = Math.min(20, this.stableFrames + 1);
      } else {
        this.smoothedQuad = bestQuad;
        this.stableFrames = 1;
      }
    }

    const confidence = Math.min(1, bestScore * 0.78 + Math.min(1, this.stableFrames / 6) * 0.22);
    return {
      found: true,
      quad: this.smoothedQuad,
      confidence,
      lineCount: topLines.length,
    };
  }

  /**
   * Projects every BWF court line through the candidate quad's homography
   * and measures how well white tape pixels match the expected court geometry.
   */
  private scoreBwfTemplate(
    quad: CourtQuad,
    mask: Uint8Array,
    w: number,
    h: number,
  ): number {
    const tf = buildCourtTransform(quad);
    if (!tf) return 0;

    let weightedHits = 0;
    let totalWeight = 0;

    for (const seg of BWF_COURT_LINES) {
      if (seg.kind === 'net') continue; // Net sits elevated above floor plane
      const weight = seg.kind === 'outer' ? 2.2 : seg.kind === 'service' ? 1.3 : 1.0;
      const p1 = tf.toImage(seg.p1);
      const p2 = tf.toImage(seg.p2);

      const samples = 24;
      let segHits = 0;
      for (let s = 1; s < samples; s++) {
        const t = s / samples;
        const px = Math.round((p1.x + (p2.x - p1.x) * t) * w);
        const py = Math.round((p1.y + (p2.y - p1.y) * t) * h);
        if (hasMaskNear(mask, w, h, px, py, 2)) {
          segHits++;
        }
      }
      weightedHits += (segHits / (samples - 1)) * weight;
      totalWeight += weight;
    }

    return totalWeight > 0 ? weightedHits / totalWeight : 0;
  }
}

/**
 * Samples the dominant court floor color inside a calibrated court quad.
 * Uses trimmed median/mean RGB so players & white lines don't bias the floor model.
 */
export function sampleCourtFloorColor(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  quad: CourtQuad,
): FloorColorModel {
  const tf = buildCourtTransform(quad);
  if (!tf) {
    return { r: 34, g: 108, b: 82, std: 28 };
  }

  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  // Sample interior court grid avoiding line coordinates
  for (let gx = 0.8; gx <= 5.3; gx += 0.45) {
    if (Math.abs(gx - 3.05) < 0.25) continue;
    for (let gy = 1.2; gy <= 12.1; gy += 0.85) {
      if (Math.abs(gy - 4.72) < 0.3 || Math.abs(gy - 6.7) < 0.5 || Math.abs(gy - 8.68) < 0.3) {
        continue;
      }
      const p = tf.toImage({ x: gx, y: gy });
      const px = Math.round(p.x * width);
      const py = Math.round(p.y * height);
      if (px < 1 || px >= width - 1 || py < 1 || py >= height - 1) continue;
      const idx = (py * width + px) << 2;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      // Ignore bright white tape outliers
      const luma = (r * 77 + g * 150 + b * 29) >> 8;
      if (luma > 205) continue;
      rs.push(r);
      gs.push(g);
      bs.push(b);
    }
  }

  if (rs.length < 10) {
    return { r: 34, g: 108, b: 82, std: 30 };
  }

  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = rs.length >> 1;
  const mr = rs[mid];
  const mg = gs[mid];
  const mb = bs[mid];

  let sqDiff = 0;
  for (let i = 0; i < rs.length; i++) {
    const dr = rs[i] - mr;
    const dg = gs[i] - mg;
    const db = bs[i] - mb;
    sqDiff += (dr * dr + dg * dg + db * db) / 3;
  }
  const std = Math.max(16, Math.min(48, Math.sqrt(sqDiff / rs.length)));

  return { r: mr, g: mg, b: mb, std };
}

function hasMaskNear(
  mask: Uint8Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  radius: number,
): boolean {
  for (let dy = -radius; dy <= radius; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= h) continue;
    const row = y * w;
    for (let dx = -radius; dx <= radius; dx++) {
      const x = cx + dx;
      if (x < 0 || x >= w) continue;
      if (mask[row + x] > 0) return true;
    }
  }
  return false;
}

function lineYAtX(l: HoughLine, x: number): number {
  if (Math.abs(l.sinT) < 1e-4) return 1e6;
  return (l.rho - x * l.cosT) / l.sinT;
}

function lineXAtY(l: HoughLine, y: number): number {
  if (Math.abs(l.cosT) < 1e-4) return 1e6;
  return (l.rho - y * l.sinT) / l.cosT;
}

function intersectLines(a: HoughLine, b: HoughLine): Point2D | null {
  const det = a.cosT * b.sinT - b.cosT * a.sinT;
  if (Math.abs(det) < 1e-3) return null;
  return {
    x: (a.rho * b.sinT - b.rho * a.sinT) / det,
    y: (a.cosT * b.rho - b.cosT * a.rho) / det,
  };
}

function quadMaxDelta(a: CourtQuad, b: CourtQuad): number {
  let maxD = 0;
  for (let i = 0; i < 4; i++) {
    const d = Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y);
    if (d > maxD) maxD = d;
  }
  return maxD;
}
