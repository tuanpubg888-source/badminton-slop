import React, { useEffect, useRef, useState } from 'react';
import {
  BWF_COURT_LINES,
  buildCourtTransform,
  isValidCourtQuad,
} from '../cv/homography';
import { CourtScanner, sampleCourtFloorColor } from '../cv/courtScanner';
import { PlayerTracker } from '../cv/playerTracker';
import { ShuttleTracker } from '../cv/shuttleTracker';
import { BadmintonMatchSimulator } from '../cv/matchSimulator';
import type {
  CourtCalibration,
  CourtQuad,
  GameMode,
  LandingMark,
  Point2D,
  RallyRecord,
  RallyStats,
  ShuttleTracking,
  SourceMode,
  TrackedPlayer,
} from '../types/tracking';

interface VisionStageProps {
  mode: GameMode;
  sourceMode: SourceMode;
  videoUrl: string | null;
  calibration: CourtCalibration;
  showCourtGrid: boolean;
  showPlayerBoxes: boolean;
  resetSignal: number;
  onCalibrationUpdate: (updater: (prev: CourtCalibration) => CourtCalibration) => void;
  onFrameResults: (payload: {
    players: TrackedPlayer[];
    shuttle: ShuttleTracking;
    rally: RallyStats;
    fps: number;
    completedRally: { record: RallyRecord; landing: LandingMark } | null;
  }) => void;
  onFallbackToDemo: () => void;
}

interface DrawRect {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

const PROC_W = 384;
const PROC_H = 216;
const SCAN_W = 320;
const SCAN_H = 180;

export const VisionStage: React.FC<VisionStageProps> = ({
  mode,
  sourceMode,
  videoUrl,
  calibration,
  showCourtGrid,
  showPlayerBoxes,
  resetSignal,
  onCalibrationUpdate,
  onFrameResults,
  onFallbackToDemo,
}) => {
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const drawRectRef = useRef<DrawRect>({ dx: 0, dy: 0, dw: 1, dh: 1 });

  // Offscreen CV canvases
  const procCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const demoCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // CV Engine instances
  const scannerRef = useRef<CourtScanner>(new CourtScanner(SCAN_W, SCAN_H));
  const playerTrackerRef = useRef<PlayerTracker>(new PlayerTracker(160, 90));
  const shuttleTrackerRef = useRef<ShuttleTracker>(new ShuttleTracker(PROC_W, PROC_H));
  const simulatorRef = useRef<BadmintonMatchSimulator>(new BadmintonMatchSimulator(mode));

  // Mutable refs for animation loop without restarting RAF on every state update
  const modeRef = useRef(mode);
  const sourceModeRef = useRef(sourceMode);
  const calibRef = useRef(calibration);
  const showGridRef = useRef(showCourtGrid);
  const showBoxesRef = useRef(showPlayerBoxes);
  const manualEditRef = useRef(false);
  const draggingCornerRef = useRef<number | null>(null);
  const lastUiEmitRef = useRef(0);
  const autoScanTicksRef = useRef(0);

  const [cameraError, setCameraError] = useState<string | null>(null);

  modeRef.current = mode;
  sourceModeRef.current = sourceMode;
  calibRef.current = calibration;
  showGridRef.current = showCourtGrid;
  showBoxesRef.current = showPlayerBoxes;

  // Keep simulator synced to Singles/Doubles mode
  useEffect(() => {
    simulatorRef.current.setMode(mode);
  }, [mode]);

  // Reset trackers when user triggers rally/match reset
  useEffect(() => {
    shuttleTrackerRef.current.resetRally();
  }, [resetSignal]);

  // Reset scanner state whenever scanning restarts
  useEffect(() => {
    if (calibration.scanning) {
      scannerRef.current.reset();
      manualEditRef.current = false;
      autoScanTicksRef.current = 0;
    } else if (calibration.locked) {
      playerTrackerRef.current.reset();
    }
  }, [calibration.scanning, calibration.locked]);

  // Manage live rear camera stream or uploaded video file
  useEffect(() => {
    const video = videoRef.current;
    let activeStream: MediaStream | null = null;
    let cancelled = false;
    setCameraError(null);

    if (sourceMode === 'camera') {
      const startCamera = async () => {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setCameraError(
            'Trình duyệt không hỗ trợ camera hoặc trang chưa chạy qua HTTPS. Trên iPhone XS Max hãy mở bằng Safari qua kết nối HTTPS.',
          );
          return;
        }
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 60, min: 24 },
            },
            audio: false,
          });
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          activeStream = stream;
          if (video) {
            video.srcObject = stream;
            video.removeAttribute('src');
            await video.play();
          }
        } catch (err) {
          if (cancelled) return;
          const msg =
            err instanceof Error ? err.message : 'Không thể truy cập camera sau.';
          setCameraError(
            `Chưa mở được camera (${msg}). Bạn có thể cấp quyền camera hoặc dùng chế độ Demo / tải Video trận đấu.`,
          );
        }
      };
      void startCamera();
    } else if (sourceMode === 'video' && videoUrl && video) {
      video.srcObject = null;
      video.src = videoUrl;
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      video.play().catch(() => {
        setCameraError('Không thể phát tệp video đã chọn.');
      });
    } else if (video) {
      video.pause();
      video.srcObject = null;
      video.removeAttribute('src');
    }

    return () => {
      cancelled = true;
      if (activeStream) {
        activeStream.getTracks().forEach((t) => t.stop());
      }
      if (video) {
        video.srcObject = null;
      }
    };
  }, [sourceMode, videoUrl]);

  // Main real-time vision & rendering loop
  useEffect(() => {
    const procCanvas =
      procCanvasRef.current ??
      Object.assign(document.createElement('canvas'), { width: PROC_W, height: PROC_H });
    procCanvasRef.current = procCanvas;
    const procCtx = procCanvas.getContext('2d', { willReadFrequently: true });

    const scanCanvas =
      scanCanvasRef.current ??
      Object.assign(document.createElement('canvas'), { width: SCAN_W, height: SCAN_H });
    scanCanvasRef.current = scanCanvas;
    const scanCtx = scanCanvas.getContext('2d', { willReadFrequently: true });

    const demoCanvas =
      demoCanvasRef.current ??
      Object.assign(document.createElement('canvas'), { width: 960, height: 540 });
    demoCanvasRef.current = demoCanvas;
    const demoCtx = demoCanvas.getContext('2d');

    let rafId = 0;
    let frameCounter = 0;
    let fpsTimer = performance.now();
    let currentFps = 60;
    let lastPlayers: TrackedPlayer[] = [];
    let lastShuttle: ShuttleTracking = {
      detected: false,
      imagePos: null,
      courtPos: null,
      speedKmh: 0,
      lastShotSpeedKmh: 0,
      peakSpeedKmh: 0,
      trail: [],
      confidence: 0,
    };
    let lastRally: RallyStats = {
      phase: 'idle',
      hits: 0,
      currentSpeedKmh: 0,
      lastShotSpeedKmh: 0,
      peakSpeedKmh: 0,
      lastHitter: null,
      landing: null,
    };

    const tick = (nowMs: number) => {
      rafId = requestAnimationFrame(tick);

      const displayCanvas = displayCanvasRef.current;
      if (!displayCanvas || !procCtx || !scanCtx || !demoCtx) return;

      // Resize display canvas cleanly to match device pixel ratio (capped at 2 for XS Max battery)
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = displayCanvas.clientWidth || window.innerWidth;
      const cssH = displayCanvas.clientHeight || window.innerHeight;
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (displayCanvas.width !== targetW || displayCanvas.height !== targetH) {
        displayCanvas.width = targetW;
        displayCanvas.height = targetH;
      }

      const dCtx = displayCanvas.getContext('2d');
      if (!dCtx) return;

      // Determine active visual source
      let sourceEl: HTMLVideoElement | HTMLCanvasElement | null = null;
      let srcW = 960;
      let srcH = 540;

      if (sourceModeRef.current === 'demo') {
        simulatorRef.current.renderFrame(demoCtx, demoCanvas.width, demoCanvas.height, nowMs);
        sourceEl = demoCanvas;
        srcW = demoCanvas.width;
        srcH = demoCanvas.height;
      } else {
        const vid = videoRef.current;
        if (vid && vid.readyState >= 2 && vid.videoWidth > 0) {
          sourceEl = vid;
          srcW = vid.videoWidth;
          srcH = vid.videoHeight;
        }
      }

      // Compute cover-fit rect so full viewport stays filled cleanly
      const scale = Math.max(targetW / srcW, targetH / srcH);
      const dw = srcW * scale;
      const dh = srcH * scale;
      const dx = (targetW - dw) * 0.5;
      const dy = (targetH - dh) * 0.5;
      drawRectRef.current = { dx, dy, dw, dh };

      dCtx.save();
      dCtx.fillStyle = '#0F1115';
      dCtx.fillRect(0, 0, targetW, targetH);

      if (!sourceEl) {
        dCtx.restore();
        return;
      }

      // Draw live camera / video / demo feed
      dCtx.drawImage(sourceEl, dx, dy, dw, dh);

      // Update FPS estimate
      frameCounter++;
      if (nowMs - fpsTimer >= 500) {
        currentFps = Math.round((frameCounter * 1000) / (nowMs - fpsTimer));
        frameCounter = 0;
        fpsTimer = nowMs;
      }

      const calib = calibRef.current;
      let completedRally: { record: RallyRecord; landing: LandingMark } | null = null;

      // --- STAGE A: AUTO COURT LINE SCANNING ---
      if (calib.scanning) {
        // Run Hough scanner every 3rd frame to stay buttery smooth at 60fps
        if (autoScanTicksRef.current % 3 === 0 && !manualEditRef.current) {
          scanCtx.drawImage(sourceEl, 0, 0, SCAN_W, SCAN_H);
          const scanImg = scanCtx.getImageData(0, 0, SCAN_W, SCAN_H);
          const res = scannerRef.current.scanFrame(scanImg.data, SCAN_W, SCAN_H);

          if (res.found && res.quad) {
            const floorModel = sampleCourtFloorColor(scanImg.data, SCAN_W, SCAN_H, res.quad);
            onCalibrationUpdate((prev) =>
              prev.scanning
                ? {
                    ...prev,
                    quad: res.quad!,
                    confidence: res.confidence,
                    floorModel,
                  }
                : prev,
            );

            // In Demo mode, auto-lock smoothly once confidence is high so users see instant live tracking
            if (
              sourceModeRef.current === 'demo' &&
              res.confidence > 0.72 &&
              autoScanTicksRef.current > 24
            ) {
              onCalibrationUpdate((prev) => ({
                ...prev,
                quad: res.quad!,
                confidence: res.confidence,
                floorModel,
                scanning: false,
                locked: true,
              }));
            }
          }
        }
        autoScanTicksRef.current++;
      }

      // --- STAGE B: REAL-TIME PLAYER + SHUTTLE TRACKING (when court calibrated) ---
      const tf = buildCourtTransform(calib.quad);
      if (tf && calib.locked) {
        procCtx.drawImage(sourceEl, 0, 0, PROC_W, PROC_H);
        const procImg = procCtx.getImageData(0, 0, PROC_W, PROC_H);

        // Ensure floor color model is sampled once locked
        let floorModel = calib.floorModel;
        if (!floorModel) {
          floorModel = sampleCourtFloorColor(procImg.data, PROC_W, PROC_H, calib.quad);
          onCalibrationUpdate((prev) => ({ ...prev, floorModel }));
        }

        // Player detection & tracking (Singles 1v1 or Doubles 2v2)
        lastPlayers = playerTrackerRef.current.update(
          procImg.data,
          PROC_W,
          PROC_H,
          tf,
          floorModel,
          modeRef.current,
        );

        // Real-time shuttlecock tracking, thin trail, hit detection & speed (km/h)
        const shuttleRes = shuttleTrackerRef.current.update(
          procImg.data,
          PROC_W,
          PROC_H,
          nowMs,
          tf,
          lastPlayers,
          modeRef.current,
        );
        lastShuttle = shuttleRes.shuttle;
        lastRally = shuttleRes.rally;
        completedRally = shuttleRes.completedRally;
      }

      // --- STAGE C: MINIMALIST 3-COLOR OVERLAY RENDERING ---
      const toScreen = (p: Point2D) => ({
        x: dx + p.x * dw,
        y: dy + p.y * dh,
      });

      // 1. Projected BWF Court Lines
      if (tf && (calib.scanning || (calib.locked && showGridRef.current))) {
        drawCourtOverlay(
          dCtx,
          tf,
          toScreen,
          modeRef.current,
          calib.scanning,
          dpr,
          nowMs,
          calib.quad,
        );
      }

      // 2. Draggable Corner Reticles during Calibration/Scan
      if (calib.scanning) {
        drawCalibrationHandles(dCtx, calib.quad, toScreen, dpr, draggingCornerRef.current);
      }

      // 3. Minimalist Player Corner Brackets
      if (calib.locked && showBoxesRef.current && lastPlayers.length > 0) {
        drawPlayerOverlays(dCtx, lastPlayers, toScreen, dpr);
      }

      // 4. Subtle Thin Shuttlecock Trail & Crisp Head Dot
      if (calib.locked) {
        drawShuttleTrail(dCtx, lastShuttle, toScreen, dpr);
      }

      dCtx.restore();

      // Throttle React HUD updates to ~20Hz (canvas overlay stays native 60fps!)
      if (completedRally || nowMs - lastUiEmitRef.current >= 55) {
        lastUiEmitRef.current = nowMs;
        onFrameResults({
          players: lastPlayers,
          shuttle: lastShuttle,
          rally: lastRally,
          fps: currentFps,
          completedRally,
        });
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [onCalibrationUpdate, onFrameResults]);

  // Convert pointer event on canvas -> normalized source image [0..1]
  const clientToNorm = (clientX: number, clientY: number): Point2D | null => {
    const canvas = displayCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const dpr = canvas.width / Math.max(1, rect.width);
    const px = (clientX - rect.left) * dpr;
    const py = (clientY - rect.top) * dpr;
    const { dx, dy, dw, dh } = drawRectRef.current;
    return {
      x: Math.max(0.01, Math.min(0.99, (px - dx) / dw)),
      y: Math.max(0.02, Math.min(0.99, (py - dy) / dh)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!calibration.scanning) return;
    const norm = clientToNorm(e.clientX, e.clientY);
    if (!norm) return;

    // Pick closest corner handle within touch-friendly radius
    let bestIdx = -1;
    let bestDist = 0.085;
    calibration.quad.forEach((pt, idx) => {
      const d = Math.hypot(pt.x - norm.x, pt.y - norm.y);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = idx;
      }
    });

    if (bestIdx >= 0) {
      draggingCornerRef.current = bestIdx;
      manualEditRef.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const idx = draggingCornerRef.current;
    if (idx === null || !calibration.scanning) return;
    const norm = clientToNorm(e.clientX, e.clientY);
    if (!norm) return;

    onCalibrationUpdate((prev) => {
      const next = [...prev.quad] as CourtQuad;
      next[idx] = norm;
      if (!isValidCourtQuad(next)) return prev;
      return {
        ...prev,
        quad: next,
        confidence: 1,
        floorModel: null, // re-sample upon lock
      };
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (draggingCornerRef.current !== null) {
      draggingCornerRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  return (
    <div className="vision-stage">
      <video
        ref={videoRef}
        className="vision-video"
        playsInline
        muted
        autoPlay
      />
      <canvas
        ref={displayCanvasRef}
        className="vision-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />

      {cameraError && sourceMode === 'camera' && (
        <div className="hud-panel camera-error-box">
          <p className="camera-error-title">Không thể mở Camera</p>
          <p className="camera-error-desc">{cameraError}</p>
          <button
            type="button"
            className="action-btn action-btn--accent"
            onClick={onFallbackToDemo}
          >
            Chuyển sang chế độ Demo
          </button>
        </div>
      )}
    </div>
  );
};

/* ---------- Minimalist 3-color Canvas Drawing Helpers ---------- */

function drawCourtOverlay(
  ctx: CanvasRenderingContext2D,
  tf: NonNullable<ReturnType<typeof buildCourtTransform>>,
  toScreen: (p: Point2D) => Point2D,
  mode: GameMode,
  scanning: boolean,
  dpr: number,
  nowMs: number,
  quad: CourtQuad,
): void {
  const isSingles = mode === 'singles';
  ctx.save();

  for (const seg of BWF_COURT_LINES) {
    const a = toScreen(tf.toImage(seg.p1));
    const b = toScreen(tf.toImage(seg.p2));

    let stroke = 'rgba(244, 246, 248, 0.22)';
    let lw = 1 * dpr;

    if (seg.kind === 'outer') {
      stroke = scanning
        ? 'rgba(94, 194, 158, 0.82)'
        : isSingles
          ? 'rgba(244, 246, 248, 0.16)'
          : 'rgba(94, 194, 158, 0.48)';
      lw = (scanning ? 1.6 : 1.15) * dpr;
    } else if (seg.kind === 'singles') {
      stroke = isSingles
        ? scanning
          ? 'rgba(94, 194, 158, 0.85)'
          : 'rgba(94, 194, 158, 0.52)'
        : 'rgba(244, 246, 248, 0.16)';
      lw = (isSingles ? 1.25 : 0.9) * dpr;
    } else if (seg.kind === 'net') {
      stroke = 'rgba(244, 246, 248, 0.34)';
      ctx.setLineDash([4 * dpr, 4 * dpr]);
    }

    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Subtle sweeping scanline while scanning court tape
  if (scanning) {
    const t = ((nowMs % 2100) / 2100);
    const tl = toScreen(quad[0]);
    const tr = toScreen(quad[1]);
    const br = toScreen(quad[2]);
    const bl = toScreen(quad[3]);

    const lx = tl.x + (bl.x - tl.x) * t;
    const ly = tl.y + (bl.y - tl.y) * t;
    const rx = tr.x + (br.x - tr.x) * t;
    const ry = tr.y + (br.y - tr.y) * t;

    ctx.strokeStyle = 'rgba(94, 194, 158, 0.45)';
    ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(rx, ry);
    ctx.stroke();
  }

  ctx.restore();
}

function drawCalibrationHandles(
  ctx: CanvasRenderingContext2D,
  quad: CourtQuad,
  toScreen: (p: Point2D) => Point2D,
  dpr: number,
  activeIdx: number | null,
): void {
  const labels = ['TL', 'TR', 'BR', 'BL'];
  ctx.save();
  quad.forEach((pt, i) => {
    const s = toScreen(pt);
    const isActive = activeIdx === i;
    const r = (isActive ? 13 : 10) * dpr;

    ctx.fillStyle = isActive ? 'rgba(94, 194, 158, 0.28)' : 'rgba(15, 17, 21, 0.72)';
    ctx.strokeStyle = '#5EC29E';
    ctx.lineWidth = 1.6 * dpr;
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Precision inner dot
    ctx.fillStyle = '#F4F6F8';
    ctx.beginPath();
    ctx.arc(s.x, s.y, 2.2 * dpr, 0, Math.PI * 2);
    ctx.fill();

    // Small corner code
    ctx.font = `600 ${9 * dpr}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.fillStyle = '#F4F6F8';
    ctx.textAlign = 'center';
    ctx.fillText(labels[i], s.x, s.y - r - 5 * dpr);
  });
  ctx.restore();
}

function drawPlayerOverlays(
  ctx: CanvasRenderingContext2D,
  players: TrackedPlayer[],
  toScreen: (p: Point2D) => Point2D,
  dpr: number,
): void {
  ctx.save();
  for (const pl of players) {
    const tl = toScreen({ x: pl.box.x, y: pl.box.y });
    const br = toScreen({ x: pl.box.x + pl.box.w, y: pl.box.y + pl.box.h });
    const feet = toScreen(pl.feetImage);

    const w = br.x - tl.x;
    const h = br.y - tl.y;
    const corner = Math.max(6 * dpr, Math.min(13 * dpr, Math.min(w, h) * 0.24));

    const color =
      pl.team === 'B'
        ? 'rgba(94, 194, 158, 0.82)'
        : 'rgba(244, 246, 248, 0.74)';

    // Clean minimalist L-brackets (uncluttered, not bulky boxes)
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.3 * dpr;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(tl.x, tl.y + corner);
    ctx.lineTo(tl.x, tl.y);
    ctx.lineTo(tl.x + corner, tl.y);
    // Top-right
    ctx.moveTo(br.x - corner, tl.y);
    ctx.lineTo(br.x, tl.y);
    ctx.lineTo(br.x, tl.y + corner);
    // Bottom-right
    ctx.moveTo(br.x, br.y - corner);
    ctx.lineTo(br.x, br.y);
    ctx.lineTo(br.x - corner, br.y);
    // Bottom-left
    ctx.moveTo(tl.x + corner, br.y);
    ctx.lineTo(tl.x, br.y);
    ctx.lineTo(tl.x, br.y - corner);
    ctx.stroke();

    // Subtle feet anchor point
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(feet.x, feet.y, 2.4 * dpr, 0, Math.PI * 2);
    ctx.fill();

    // Compact tag pill above player
    const tag = pl.label;
    ctx.font = `600 ${9.5 * dpr}px -apple-system, BlinkMacSystemFont, sans-serif`;
    const tw = ctx.measureText(tag).width + 8 * dpr;
    const th = 14 * dpr;
    const tx = tl.x;
    const ty = Math.max(4 * dpr, tl.y - th - 4 * dpr);

    ctx.fillStyle = 'rgba(15, 17, 21, 0.72)';
    ctx.beginPath();
    ctx.roundRect(tx, ty, tw, th, 4 * dpr);
    ctx.fill();

    ctx.fillStyle = pl.team === 'B' ? '#5EC29E' : '#F4F6F8';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, tx + 4 * dpr, ty + th * 0.52);
  }
  ctx.restore();
}

/**
 * Draws a deliberately thin, subtle, understated shuttlecock trail
 * ("trail mỏng mỏng không cần quá nổi bật") — tapered 0.8px..2.0px chalk-white stroke.
 */
function drawShuttleTrail(
  ctx: CanvasRenderingContext2D,
  shuttle: ShuttleTracking,
  toScreen: (p: Point2D) => Point2D,
  dpr: number,
): void {
  const pts = shuttle.trail;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (pts.length >= 2) {
    for (let i = 1; i < pts.length; i++) {
      const prev = toScreen(pts[i - 1]);
      const curr = toScreen(pts[i]);
      const progress = i / (pts.length - 1);

      // Subtle fade: 0 -> 0.46 opacity, 0.8px -> 2.0px thin line
      const alpha = Math.pow(progress, 1.35) * 0.46;
      const width = (0.75 + progress * 1.25) * dpr;

      ctx.strokeStyle = `rgba(244, 246, 248, ${alpha.toFixed(3)})`;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(curr.x, curr.y);
      ctx.stroke();
    }
  }

  // Minimalist crisp reticle ring around current shuttlecock
  if (shuttle.detected && shuttle.imagePos) {
    const pos = toScreen(shuttle.imagePos);
    ctx.strokeStyle = 'rgba(244, 246, 248, 0.78)';
    ctx.lineWidth = 1.15 * dpr;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 4.2 * dpr, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.restore();
}
