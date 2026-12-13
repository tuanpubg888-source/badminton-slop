import React, { useCallback, useState } from 'react';
import { DEFAULT_COURT_QUAD } from './cv/homography';
import {
  adjustScore,
  awardPoint,
  createInitialMatch,
  swapTeams,
} from './utils/scoring';
import { VisionStage } from './components/VisionStage';
import { HudOverlay } from './components/HudOverlay';
import { MiniMap } from './components/MiniMap';
import { SettingsDrawer } from './components/SettingsDrawer';
import type {
  CourtCalibration,
  GameMode,
  LandingMark,
  MatchState,
  RallyRecord,
  RallyStats,
  ShuttleTracking,
  SourceMode,
  TeamSide,
  TrackedPlayer,
} from './types/tracking';

const INITIAL_SHUTTLE: ShuttleTracking = {
  detected: false,
  imagePos: null,
  courtPos: null,
  speedKmh: 0,
  lastShotSpeedKmh: 0,
  peakSpeedKmh: 0,
  trail: [],
  confidence: 0,
};

const INITIAL_RALLY: RallyStats = {
  phase: 'idle',
  hits: 0,
  currentSpeedKmh: 0,
  lastShotSpeedKmh: 0,
  peakSpeedKmh: 0,
  lastHitter: null,
  landing: null,
};

function getDefaultSourceMode(): SourceMode {
  if (typeof window === 'undefined') return 'demo';
  const isNativeIos = window.location.protocol === 'capacitor:';
  const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  return isNativeIos || isMobile ? 'camera' : 'demo';
}

export const App: React.FC = () => {
  const [mode, setMode] = useState<GameMode>('singles');
  const [sourceMode, setSourceMode] = useState<SourceMode>(getDefaultSourceMode);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);

  const [calibration, setCalibration] = useState<CourtCalibration>({
    quad: DEFAULT_COURT_QUAD,
    locked: false,
    scanning: true,
    confidence: 0,
    floorModel: null,
  });

  const [match, setMatch] = useState<MatchState>(() => createInitialMatch());
  const [players, setPlayers] = useState<TrackedPlayer[]>([]);
  const [shuttle, setShuttle] = useState<ShuttleTracking>(INITIAL_SHUTTLE);
  const [rally, setRally] = useState<RallyStats>(INITIAL_RALLY);
  const [fps, setFps] = useState<number>(60);
  const [resetSignal, setResetSignal] = useState<number>(0);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showCourtGrid, setShowCourtGrid] = useState(true);
  const [showPlayerBoxes, setShowPlayerBoxes] = useState(true);

  const handleFrameResults = useCallback(
    (payload: {
      players: TrackedPlayer[];
      shuttle: ShuttleTracking;
      rally: RallyStats;
      fps: number;
      completedRally: { record: RallyRecord; landing: LandingMark } | null;
    }) => {
      setPlayers(payload.players);
      setShuttle(payload.shuttle);
      setRally(payload.rally);
      setFps(payload.fps);

      if (payload.completedRally) {
        const { record } = payload.completedRally;
        setMatch((prev) =>
          prev.autoScore
            ? awardPoint(prev, record.winner, record)
            : { ...prev, history: [record, ...prev.history].slice(0, 30) },
        );
      }
    },
    [],
  );

  const handleSourceChange = useCallback((nextSource: SourceMode) => {
    setSourceMode(nextSource);
    setCalibration((prev) => ({
      ...prev,
      scanning: true,
      locked: false,
      confidence: 0,
      floorModel: null,
    }));
    setPlayers([]);
    setShuttle(INITIAL_SHUTTLE);
    setRally(INITIAL_RALLY);
    setResetSignal((n) => n + 1);
  }, []);

  const handleUploadVideo = useCallback((file: File) => {
    setVideoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setSourceMode('video');
    setCalibration((prev) => ({
      ...prev,
      scanning: true,
      locked: false,
      confidence: 0,
      floorModel: null,
    }));
    setPlayers([]);
    setResetSignal((n) => n + 1);
  }, []);

  const handleStartScan = useCallback(() => {
    setCalibration((prev) => ({
      ...prev,
      scanning: true,
      locked: false,
      confidence: 0,
      floorModel: null,
    }));
  }, []);

  const handleLockCourt = useCallback(() => {
    setCalibration((prev) => ({
      ...prev,
      scanning: false,
      locked: true,
    }));
  }, []);

  const handleResetCorners = useCallback(() => {
    setCalibration((prev) => ({
      ...prev,
      quad: DEFAULT_COURT_QUAD,
      confidence: 0,
      floorModel: null,
    }));
  }, []);

  const handlePointClick = useCallback((side: TeamSide) => {
    setMatch((prev) => awardPoint(prev, side));
  }, []);

  const handleAdjustScore = useCallback((side: TeamSide, delta: 1 | -1) => {
    setMatch((prev) => adjustScore(prev, side, delta));
  }, []);

  return (
    <main className="app-shell">
      <VisionStage
        mode={mode}
        sourceMode={sourceMode}
        videoUrl={videoUrl}
        calibration={calibration}
        showCourtGrid={showCourtGrid}
        showPlayerBoxes={showPlayerBoxes}
        resetSignal={resetSignal}
        onCalibrationUpdate={setCalibration}
        onFrameResults={handleFrameResults}
        onFallbackToDemo={() => handleSourceChange('demo')}
      />

      <HudOverlay
        mode={mode}
        sourceMode={sourceMode}
        calibration={calibration}
        match={match}
        rally={rally}
        playerCount={players.length}
        fps={fps}
        onModeChange={setMode}
        onSourceChange={handleSourceChange}
        onUploadVideo={handleUploadVideo}
        onStartScan={handleStartScan}
        onLockCourt={handleLockCourt}
        onResetCorners={handleResetCorners}
        onPointClick={handlePointClick}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <MiniMap
        mode={mode}
        players={players}
        shuttle={shuttle}
        landing={rally.landing}
        courtLocked={calibration.locked}
      />

      <SettingsDrawer
        open={settingsOpen}
        match={match}
        showCourtGrid={showCourtGrid}
        showPlayerBoxes={showPlayerBoxes}
        onClose={() => setSettingsOpen(false)}
        onAdjustScore={handleAdjustScore}
        onToggleAutoScore={() =>
          setMatch((prev) => ({ ...prev, autoScore: !prev.autoScore }))
        }
        onToggleCourtGrid={() => setShowCourtGrid((v) => !v)}
        onTogglePlayerBoxes={() => setShowPlayerBoxes((v) => !v)}
        onSwapTeams={() => setMatch((prev) => swapTeams(prev))}
        onResetRally={() => {
          setShuttle(INITIAL_SHUTTLE);
          setRally(INITIAL_RALLY);
          setResetSignal((n) => n + 1);
        }}
        onResetMatch={() => {
          setMatch(createInitialMatch());
          setShuttle(INITIAL_SHUTTLE);
          setRally(INITIAL_RALLY);
          setResetSignal((n) => n + 1);
        }}
      />
    </main>
  );
};

export default App;
