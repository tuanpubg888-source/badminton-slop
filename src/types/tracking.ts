export type GameMode = 'singles' | 'doubles';

export type SourceMode = 'camera' | 'video' | 'demo';

export type TeamSide = 'A' | 'B'; // A = Far side (y < 6.7m), B = Near side (y >= 6.7m)

export interface Point2D {
  x: number;
  y: number;
}

/**
 * 4 court corners in normalized image coordinates [0..1]:
 * [0] = Far-Left  -> BWF (0.00m, 0.00m)
 * [1] = Far-Right -> BWF (6.10m, 0.00m)
 * [2] = Near-Right -> BWF (6.10m, 13.40m)
 * [3] = Near-Left  -> BWF (0.00m, 13.40m)
 */
export type CourtQuad = [Point2D, Point2D, Point2D, Point2D];

export type Mat3 = [
  number, number, number,
  number, number, number,
  number, number, number
];

export interface FloorColorModel {
  r: number;
  g: number;
  b: number;
  std: number;
}

export interface CourtCalibration {
  quad: CourtQuad;
  locked: boolean;
  scanning: boolean;
  confidence: number; // 0..1
  floorModel: FloorColorModel | null;
}

export interface BoundingBox {
  x: number; // normalized [0..1]
  y: number;
  w: number;
  h: number;
}

export interface TrackedPlayer {
  id: string;
  label: string; // e.g., "A1", "A2", "B1", "B2"
  team: TeamSide;
  box: BoundingBox;
  feetImage: Point2D; // normalized [0..1]
  courtPos: Point2D; // BWF meters (x: 0..6.10, y: 0..13.40)
  confidence: number;
}

export interface TrailPoint {
  x: number; // normalized image x [0..1]
  y: number; // normalized image y [0..1]
  courtX: number; // meters
  courtY: number; // meters
  t: number; // timestamp ms
  speedKmh: number;
}

export interface ShuttleTracking {
  detected: boolean;
  imagePos: Point2D | null;
  courtPos: Point2D | null;
  speedKmh: number;
  lastShotSpeedKmh: number;
  peakSpeedKmh: number;
  trail: TrailPoint[];
  confidence: number;
}

export interface LandingMark {
  courtX: number;
  courtY: number;
  isIn: boolean;
  winner: TeamSide;
  timestamp: number;
}

export interface RallyRecord {
  id: number;
  hits: number;
  peakSpeedKmh: number;
  winner: TeamSide;
  isIn: boolean;
  durationSec: number;
}

export interface RallyStats {
  phase: 'idle' | 'active' | 'ended';
  hits: number;
  currentSpeedKmh: number;
  lastShotSpeedKmh: number;
  peakSpeedKmh: number;
  lastHitter: TeamSide | null;
  landing: LandingMark | null;
}

export interface MatchState {
  scoreA: number;
  scoreB: number;
  setsA: number;
  setsB: number;
  setNumber: number;
  server: TeamSide;
  autoScore: boolean;
  teamAName: string;
  teamBName: string;
  history: RallyRecord[];
  winner: TeamSide | null;
}
