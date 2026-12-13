import React, { useRef } from 'react';
import {
  Camera,
  Check,
  Film,
  Play,
  RotateCcw,
  ScanLine,
  SlidersHorizontal,
  User,
  Users,
} from 'lucide-react';
import type {
  CourtCalibration,
  GameMode,
  MatchState,
  RallyStats,
  SourceMode,
  TeamSide,
} from '../types/tracking';

interface HudOverlayProps {
  mode: GameMode;
  sourceMode: SourceMode;
  calibration: CourtCalibration;
  match: MatchState;
  rally: RallyStats;
  playerCount: number;
  fps: number;
  onModeChange: (mode: GameMode) => void;
  onSourceChange: (src: SourceMode) => void;
  onUploadVideo: (file: File) => void;
  onStartScan: () => void;
  onLockCourt: () => void;
  onResetCorners: () => void;
  onPointClick: (side: TeamSide) => void;
  onOpenSettings: () => void;
}

export const HudOverlay: React.FC<HudOverlayProps> = ({
  mode,
  sourceMode,
  calibration,
  match,
  rally,
  playerCount,
  fps,
  onModeChange,
  onSourceChange,
  onUploadVideo,
  onStartScan,
  onLockCourt,
  onResetCorners,
  onPointClick,
  onOpenSettings,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const displaySpeed =
    rally.currentSpeedKmh >= 15
      ? rally.currentSpeedKmh
      : rally.lastShotSpeedKmh;

  const statusText = calibration.scanning
    ? calibration.confidence > 0.45
      ? `Đã phát hiện vạch sân (${Math.round(calibration.confidence * 100)}%) — Kéo góc hoặc Khóa sân`
      : 'Đang quét vạch sân... Hướng camera nhìn rõ 4 góc sân'
    : !calibration.locked
      ? 'Chạm "Quét sân" để nhận diện vạch sân & người chơi'
      : rally.phase === 'ended' && rally.landing && Date.now() - rally.landing.timestamp < 3200
        ? `${rally.landing.isIn ? 'TRONG SÂN' : 'NGOÀI SÂN'} · Điểm cho ${
            rally.landing.winner === 'A' ? match.teamAName : match.teamBName
          }`
        : null;

  return (
    <>
      {/* TOP BAR: Scoreboard + Rally Hits & Speed */}
      <header className="hud-top">
        {/* Minimalist Unified Scoreboard */}
        <div className="hud-panel score-pill" aria-label="Bảng tỉ số">
          <button
            type="button"
            className="score-team-btn"
            onClick={() => onPointClick('A')}
            title="Chạm để +1 điểm cho Đội A"
          >
            <span className="team-dot team-dot--a" />
            <div className="team-meta">
              <span className="team-name">
                {match.teamAName}
                {match.server === 'A' && <span className="serve-indicator" />}
              </span>
              <span className="team-sets">Set {match.setsA}</span>
            </div>
            <span className="score-num">{match.scoreA}</span>
          </button>

          <span className="score-sep">:</span>

          <button
            type="button"
            className="score-team-btn"
            onClick={() => onPointClick('B')}
            title="Chạm để +1 điểm cho Đội B"
          >
            <span className="score-num score-num--b">{match.scoreB}</span>
            <div className="team-meta" style={{ alignItems: 'flex-end' }}>
              <span className="team-name">
                {match.server === 'B' && <span className="serve-indicator" />}
                {match.teamBName}
              </span>
              <span className="team-sets">Set {match.setsB}</span>
            </div>
            <span className="team-dot team-dot--b" />
          </button>
        </div>

        {/* Unified Rally Telemetry: Hits + Shuttle Speed */}
        <div className="hud-panel metrics-pill" aria-label="Thông số pha cầu">
          <div className="metric-item">
            <span className="metric-label">Chạm cầu</span>
            <div className="metric-value-row">
              <span className="metric-value">{String(rally.hits).padStart(2, '0')}</span>
            </div>
            <span className="metric-sub">
              {playerCount}/{mode === 'singles' ? 2 : 4} VĐV
            </span>
          </div>

          <div className="score-divider" />

          <div className="metric-item">
            <span className="metric-label">Tốc độ</span>
            <div className="metric-value-row">
              <span className="metric-value metric-value--accent">
                {displaySpeed > 0 ? displaySpeed : '--'}
              </span>
              <span className="metric-unit">km/h</span>
            </div>
            <span className="metric-sub">
              Max {rally.peakSpeedKmh > 0 ? `${rally.peakSpeedKmh}` : '--'} · {fps}fps
            </span>
          </div>
        </div>
      </header>

      {/* Subtle contextual status banner */}
      {statusText && (
        <div className="hud-panel status-banner">
          <span className="pulse-dot" />
          <span>{statusText}</span>
        </div>
      )}

      {/* Calibration confirm bar when scanning/editing corners */}
      {calibration.scanning && (
        <div className="hud-panel calib-bar">
          <span className="calib-hint">Kéo 4 chấm góc nếu cần tinh chỉnh</span>
          <button
            type="button"
            className="action-btn"
            onClick={onResetCorners}
            style={{ padding: '6px 10px' }}
          >
            <RotateCcw size={13} />
            Đặt lại
          </button>
          <button
            type="button"
            className="action-btn action-btn--accent"
            onClick={onLockCourt}
            style={{ padding: '6px 12px' }}
          >
            <Check size={14} />
            Khóa sân
          </button>
        </div>
      )}

      {/* BOTTOM-LEFT DOCK: Mode (Singles/Doubles), Court Scan, Source & Settings */}
      <div className="hud-bottom-left">
        <div className="control-row">
          {/* Singles / Doubles switcher */}
          <div className="hud-panel segmented" role="group" aria-label="Chế độ thi đấu">
            <button
              type="button"
              className={`seg-btn ${mode === 'singles' ? 'seg-btn--active' : ''}`}
              onClick={() => onModeChange('singles')}
            >
              <User size={13} />
              Đơn
            </button>
            <button
              type="button"
              className={`seg-btn ${mode === 'doubles' ? 'seg-btn--active' : ''}`}
              onClick={() => onModeChange('doubles')}
            >
              <Users size={13} />
              Đôi
            </button>
          </div>

          {/* Scan / Lock court toggle */}
          {calibration.scanning ? (
            <button
              type="button"
              className="action-btn action-btn--accent"
              onClick={onLockCourt}
            >
              <Check size={14} />
              Khóa sân
            </button>
          ) : (
            <button
              type="button"
              className={`action-btn ${!calibration.locked ? 'action-btn--accent' : ''}`}
              onClick={onStartScan}
            >
              <ScanLine size={14} />
              {calibration.locked ? 'Quét lại' : 'Quét sân'}
            </button>
          )}
        </div>

        <div className="control-row">
          {/* Input source switcher: Live Camera / Video file / Built-in Demo */}
          <div className="hud-panel segmented" role="group" aria-label="Nguồn video">
            <button
              type="button"
              className={`seg-btn ${sourceMode === 'camera' ? 'seg-btn--active' : ''}`}
              onClick={() => onSourceChange('camera')}
            >
              <Camera size={13} />
              Cam
            </button>
            <button
              type="button"
              className={`seg-btn ${sourceMode === 'video' ? 'seg-btn--active' : ''}`}
              onClick={() => fileInputRef.current?.click()}
            >
              <Film size={13} />
              Video
            </button>
            <button
              type="button"
              className={`seg-btn ${sourceMode === 'demo' ? 'seg-btn--active' : ''}`}
              onClick={() => onSourceChange('demo')}
            >
              <Play size={13} />
              Demo
            </button>
          </div>

          <button
            type="button"
            className="icon-btn"
            onClick={onOpenSettings}
            aria-label="Cài đặt và lịch sử pha cầu"
            title="Cài đặt & Lịch sử"
          >
            <SlidersHorizontal size={15} />
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                onUploadVideo(file);
              }
              e.target.value = '';
            }}
          />
        </div>
      </div>
    </>
  );
};
