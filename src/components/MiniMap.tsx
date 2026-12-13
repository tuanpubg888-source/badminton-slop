import React, { useState } from 'react';
import { BWF } from '../cv/homography';
import type {
  GameMode,
  LandingMark,
  ShuttleTracking,
  TrackedPlayer,
} from '../types/tracking';

interface MiniMapProps {
  mode: GameMode;
  players: TrackedPlayer[];
  shuttle: ShuttleTracking;
  landing: LandingMark | null;
  courtLocked: boolean;
}

/**
 * Corner 2D tactical badminton court mini-map.
 * True BWF proportions (6.10m x 13.40m) with unified Charcoal + Chalk + Mint palette.
 * Dynamically emphasizes Singles (5.18m) vs Doubles (6.10m) boundaries.
 */
export const MiniMap: React.FC<MiniMapProps> = ({
  mode,
  players,
  shuttle,
  landing,
  courtLocked,
}) => {
  const [expanded, setExpanded] = useState(false);

  // SVG coordinate system in meters with 0.55m outer margin so out-of-bounds landings remain visible
  const pad = 0.55;
  const vbX = -pad;
  const vbY = -pad;
  const vbW = BWF.WIDTH_DOUBLES + pad * 2;
  const vbH = BWF.LENGTH + pad * 2;

  const isSingles = mode === 'singles';
  const outerOpacity = isSingles ? 0.25 : 0.85;
  const singlesOpacity = isSingles ? 0.9 : 0.32;

  // Build thin SVG path for shuttle trajectory on top-down court
  const trailPts = shuttle.trail.slice(-12);
  const trailPath =
    trailPts.length >= 2
      ? trailPts
          .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.courtX.toFixed(2)} ${pt.courtY.toFixed(2)}`)
          .join(' ')
      : '';

  const showLanding = landing && Date.now() - landing.timestamp < 5500;

  return (
    <div
      className={`hud-panel minimap-wrap ${expanded ? 'minimap-wrap--expanded' : ''}`}
      onClick={() => setExpanded((v) => !v)}
      role="button"
      tabIndex={0}
      aria-label="Bản đồ sân mini"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') setExpanded((v) => !v);
      }}
    >
      <div className="minimap-header">
        <span>SÂN 2D</span>
        <span className="minimap-badge">
          {courtLocked ? (isSingles ? 'ĐƠN' : 'ĐÔI') : 'CHỜ QUÉT'}
        </span>
      </div>

      <svg
        className="minimap-svg"
        viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Subtle dark court floor backing */}
        <rect
          x={0}
          y={0}
          width={BWF.WIDTH_DOUBLES}
          height={BWF.LENGTH}
          rx={0.12}
          fill="rgba(94, 194, 158, 0.08)"
        />

        {/* Active playable area highlight (Singles narrows to 5.18m) */}
        <rect
          x={isSingles ? BWF.SINGLES_MIN_X : 0}
          y={0}
          width={isSingles ? BWF.WIDTH_SINGLES : BWF.WIDTH_DOUBLES}
          height={BWF.LENGTH}
          fill="rgba(94, 194, 158, 0.06)"
        />

        {/* Outer Doubles boundary */}
        <rect
          x={0}
          y={0}
          width={BWF.WIDTH_DOUBLES}
          height={BWF.LENGTH}
          fill="none"
          stroke={`rgba(244, 246, 248, ${outerOpacity})`}
          strokeWidth={0.08}
        />

        {/* Singles sidelines */}
        <line
          x1={BWF.SINGLES_MIN_X}
          y1={0}
          x2={BWF.SINGLES_MIN_X}
          y2={BWF.LENGTH}
          stroke={isSingles ? '#5EC29E' : `rgba(244, 246, 248, ${singlesOpacity})`}
          strokeWidth={isSingles ? 0.09 : 0.06}
        />
        <line
          x1={BWF.SINGLES_MAX_X}
          y1={0}
          x2={BWF.SINGLES_MAX_X}
          y2={BWF.LENGTH}
          stroke={isSingles ? '#5EC29E' : `rgba(244, 246, 248, ${singlesOpacity})`}
          strokeWidth={isSingles ? 0.09 : 0.06}
        />

        {/* Doubles long service lines */}
        <line
          x1={0}
          y1={BWF.FAR_DOUBLES_LONG_Y}
          x2={BWF.WIDTH_DOUBLES}
          y2={BWF.FAR_DOUBLES_LONG_Y}
          stroke="rgba(244, 246, 248, 0.32)"
          strokeWidth={0.055}
        />
        <line
          x1={0}
          y1={BWF.NEAR_DOUBLES_LONG_Y}
          x2={BWF.WIDTH_DOUBLES}
          y2={BWF.NEAR_DOUBLES_LONG_Y}
          stroke="rgba(244, 246, 248, 0.32)"
          strokeWidth={0.055}
        />

        {/* Short service lines */}
        <line
          x1={0}
          y1={BWF.FAR_SHORT_SERVICE_Y}
          x2={BWF.WIDTH_DOUBLES}
          y2={BWF.FAR_SHORT_SERVICE_Y}
          stroke="rgba(244, 246, 248, 0.42)"
          strokeWidth={0.06}
        />
        <line
          x1={0}
          y1={BWF.NEAR_SHORT_SERVICE_Y}
          x2={BWF.WIDTH_DOUBLES}
          y2={BWF.NEAR_SHORT_SERVICE_Y}
          stroke="rgba(244, 246, 248, 0.42)"
          strokeWidth={0.06}
        />

        {/* Center service lines */}
        <line
          x1={BWF.CENTER_X}
          y1={0}
          x2={BWF.CENTER_X}
          y2={BWF.FAR_SHORT_SERVICE_Y}
          stroke="rgba(244, 246, 248, 0.32)"
          strokeWidth={0.055}
        />
        <line
          x1={BWF.CENTER_X}
          y1={BWF.NEAR_SHORT_SERVICE_Y}
          x2={BWF.CENTER_X}
          y2={BWF.LENGTH}
          stroke="rgba(244, 246, 248, 0.32)"
          strokeWidth={0.055}
        />

        {/* Net line */}
        <line
          x1={-0.18}
          y1={BWF.NET_Y}
          x2={BWF.WIDTH_DOUBLES + 0.18}
          y2={BWF.NET_Y}
          stroke="rgba(244, 246, 248, 0.65)"
          strokeWidth={0.1}
          strokeDasharray="0.22 0.14"
        />

        {/* Last shuttle landing mark (IN = mint circle, OUT = chalk cross) */}
        {showLanding && (
          <g>
            {landing.isIn ? (
              <circle
                cx={landing.courtX}
                cy={landing.courtY}
                r={0.26}
                fill="rgba(94, 194, 158, 0.25)"
                stroke="#5EC29E"
                strokeWidth={0.09}
              />
            ) : (
              <g stroke="rgba(244, 246, 248, 0.85)" strokeWidth={0.09} strokeLinecap="round">
                <line
                  x1={landing.courtX - 0.2}
                  y1={landing.courtY - 0.2}
                  x2={landing.courtX + 0.2}
                  y2={landing.courtY + 0.2}
                />
                <line
                  x1={landing.courtX + 0.2}
                  y1={landing.courtY - 0.2}
                  x2={landing.courtX - 0.2}
                  y2={landing.courtY + 0.2}
                />
              </g>
            )}
          </g>
        )}

        {/* Thin subtle shuttlecock trail on mini-map */}
        {trailPath && (
          <path
            d={trailPath}
            fill="none"
            stroke="rgba(244, 246, 248, 0.42)"
            strokeWidth={0.08}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Tracked Players (Team A = Chalk White, Team B = Muted Mint) */}
        {players.map((pl) => {
          const isTeamB = pl.team === 'B';
          const fill = isTeamB ? '#5EC29E' : '#F4F6F8';
          const textColor = '#0F1115';
          return (
            <g key={pl.id} transform={`translate(${pl.courtPos.x}, ${pl.courtPos.y})`}>
              <circle
                r={0.44}
                fill={isTeamB ? 'rgba(94, 194, 158, 0.18)' : 'rgba(244, 246, 248, 0.14)'}
              />
              <circle r={0.31} fill={fill} stroke="#0F1115" strokeWidth={0.06} />
              <text
                y={0.12}
                textAnchor="middle"
                fontSize={0.32}
                fontWeight={700}
                fill={textColor}
                fontFamily="-apple-system, BlinkMacSystemFont, sans-serif"
              >
                {pl.label}
              </text>
            </g>
          );
        })}

        {/* Live shuttlecock dot */}
        {shuttle.detected && shuttle.courtPos && (
          <circle
            cx={shuttle.courtPos.x}
            cy={shuttle.courtPos.y}
            r={0.17}
            fill="#F4F6F8"
            stroke="#0F1115"
            strokeWidth={0.06}
          />
        )}
      </svg>
    </div>
  );
};
