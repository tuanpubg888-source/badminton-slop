import React from 'react';
import { ArrowLeftRight, Minus, Plus, RotateCcw, X } from 'lucide-react';
import type { MatchState, TeamSide } from '../types/tracking';

interface SettingsDrawerProps {
  open: boolean;
  match: MatchState;
  showCourtGrid: boolean;
  showPlayerBoxes: boolean;
  onClose: () => void;
  onAdjustScore: (side: TeamSide, delta: 1 | -1) => void;
  onToggleAutoScore: () => void;
  onToggleCourtGrid: () => void;
  onTogglePlayerBoxes: () => void;
  onSwapTeams: () => void;
  onResetRally: () => void;
  onResetMatch: () => void;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  open,
  match,
  showCourtGrid,
  showPlayerBoxes,
  onClose,
  onAdjustScore,
  onToggleAutoScore,
  onToggleCourtGrid,
  onTogglePlayerBoxes,
  onSwapTeams,
  onResetRally,
  onResetMatch,
}) => {
  if (!open) return null;

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <h2 className="drawer-title">Điều khiển trận đấu</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={15} />
          </button>
        </div>

        {/* Manual Score Controls */}
        <div className="drawer-section">
          <span className="drawer-section-label">Chỉnh tỉ số thủ công (Set {match.setNumber})</span>

          <div className="drawer-row">
            <span>
              <span className="team-dot team-dot--a" style={{ display: 'inline-block', marginRight: 7 }} />
              {match.teamAName} ({match.scoreA})
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 28, height: 28 }}
                onClick={() => onAdjustScore('A', -1)}
                aria-label="Trừ điểm Đội A"
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 28, height: 28 }}
                onClick={() => onAdjustScore('A', 1)}
                aria-label="Cộng điểm Đội A"
              >
                <Plus size={13} />
              </button>
            </div>
          </div>

          <div className="drawer-row">
            <span>
              <span className="team-dot team-dot--b" style={{ display: 'inline-block', marginRight: 7 }} />
              {match.teamBName} ({match.scoreB})
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 28, height: 28 }}
                onClick={() => onAdjustScore('B', -1)}
                aria-label="Trừ điểm Đội B"
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ width: 28, height: 28 }}
                onClick={() => onAdjustScore('B', 1)}
                aria-label="Cộng điểm Đội B"
              >
                <Plus size={13} />
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
            <button type="button" className="action-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={onSwapTeams}>
              <ArrowLeftRight size={13} />
              Đổi sân
            </button>
            <button type="button" className="action-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={onResetRally}>
              <RotateCcw size={13} />
              Reset pha
            </button>
          </div>
          <button
            type="button"
            className="action-btn"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={onResetMatch}
          >
            Bắt đầu trận mới (0 - 0)
          </button>
        </div>

        {/* Vision & Tracking toggles */}
        <div className="drawer-section">
          <span className="drawer-section-label">Theo dõi & Hiển thị</span>

          <div className="drawer-row">
            <span>Tự động cộng điểm cuối pha</span>
            <button
              type="button"
              role="switch"
              aria-checked={match.autoScore}
              className={`toggle-switch ${match.autoScore ? 'toggle-switch--on' : ''}`}
              onClick={onToggleAutoScore}
            />
          </div>

          <div className="drawer-row">
            <span>Lưới vạch sân trên camera</span>
            <button
              type="button"
              role="switch"
              aria-checked={showCourtGrid}
              className={`toggle-switch ${showCourtGrid ? 'toggle-switch--on' : ''}`}
              onClick={onToggleCourtGrid}
            />
          </div>

          <div className="drawer-row">
            <span>Khung nhận diện người chơi</span>
            <button
              type="button"
              role="switch"
              aria-checked={showPlayerBoxes}
              className={`toggle-switch ${showPlayerBoxes ? 'toggle-switch--on' : ''}`}
              onClick={onTogglePlayerBoxes}
            />
          </div>
        </div>

        {/* Rally History */}
        <div className="drawer-section">
          <span className="drawer-section-label">Lịch sử pha cầu ({match.history.length})</span>
          {match.history.length === 0 ? (
            <div className="drawer-row" style={{ color: 'var(--ink-muted)', justifyContent: 'center' }}>
              Chưa có pha cầu nào kết thúc
            </div>
          ) : (
            <div className="history-list">
              {match.history.map((r) => (
                <div key={r.id} className="history-item">
                  <span style={{ color: 'var(--ink-muted)' }}>#{r.id}</span>
                  <span>{r.hits} chạm · {r.durationSec}s</span>
                  <span style={{ color: 'var(--accent)' }}>{r.peakSpeedKmh} km/h</span>
                  <span style={{ color: 'var(--ink-muted)' }}>
                    {r.isIn ? 'IN' : 'OUT'} · {r.winner}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* iPhone XS Max installation note */}
        <div className="drawer-section">
          <span className="drawer-section-label">Chạy trên iPhone XS Max</span>
          <div className="drawer-row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 5, lineHeight: 1.45, color: 'var(--ink-muted)' }}>
            <div>1. Mở bằng Safari (HTTPS) → Chia sẻ → <strong style={{ color: 'var(--ink)' }}>Thêm vào MH chính</strong> để chạy full-screen như app gốc.</div>
            <div>2. Hoặc cài file <strong style={{ color: 'var(--ink)' }}>.ipa</strong> qua Sideloadly / AltStore (hỗ trợ iOS 15+).</div>
          </div>
        </div>
      </aside>
    </div>
  );
};
