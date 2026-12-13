import type { MatchState, RallyRecord, TeamSide } from '../types/tracking';

export function createInitialMatch(teamAName = 'Đội A', teamBName = 'Đội B'): MatchState {
  return {
    scoreA: 0,
    scoreB: 0,
    setsA: 0,
    setsB: 0,
    setNumber: 1,
    server: 'B',
    autoScore: true,
    teamAName,
    teamBName,
    history: [],
    winner: null,
  };
}

/**
 * Checks if a set has been won under BWF 21-point rally scoring:
 * - First to 21 with >= 2 point lead
 * - Sudden death cap at 30 (30-29 wins)
 */
export function checkSetWinner(scoreA: number, scoreB: number): TeamSide | null {
  if (scoreA >= 30) return 'A';
  if (scoreB >= 30) return 'B';
  if (scoreA >= 21 && scoreA - scoreB >= 2) return 'A';
  if (scoreB >= 21 && scoreB - scoreA >= 2) return 'B';
  return null;
}

export function awardPoint(
  state: MatchState,
  side: TeamSide,
  record?: RallyRecord,
): MatchState {
  if (state.winner) return state;

  let scoreA = state.scoreA + (side === 'A' ? 1 : 0);
  let scoreB = state.scoreB + (side === 'B' ? 1 : 0);
  let setsA = state.setsA;
  let setsB = state.setsB;
  let setNumber = state.setNumber;
  let winner: TeamSide | null = null;

  const setWinner = checkSetWinner(scoreA, scoreB);
  if (setWinner) {
    if (setWinner === 'A') setsA++;
    else setsB++;

    if (setsA >= 2 || setsB >= 2) {
      winner = setsA >= 2 ? 'A' : 'B';
    } else {
      // Advance to next set
      scoreA = 0;
      scoreB = 0;
      setNumber++;
    }
  }

  const history = record ? [record, ...state.history].slice(0, 30) : state.history;

  return {
    ...state,
    scoreA,
    scoreB,
    setsA,
    setsB,
    setNumber,
    server: side,
    history,
    winner,
  };
}

export function adjustScore(state: MatchState, side: TeamSide, delta: 1 | -1): MatchState {
  if (delta === 1) {
    return awardPoint(state, side);
  }
  return {
    ...state,
    scoreA: side === 'A' ? Math.max(0, state.scoreA - 1) : state.scoreA,
    scoreB: side === 'B' ? Math.max(0, state.scoreB - 1) : state.scoreB,
    winner: null,
  };
}

export function swapTeams(state: MatchState): MatchState {
  return {
    ...state,
    scoreA: state.scoreB,
    scoreB: state.scoreA,
    setsA: state.setsB,
    setsB: state.setsA,
    teamAName: state.teamBName,
    teamBName: state.teamAName,
    server: state.server === 'A' ? 'B' : 'A',
    winner: state.winner === 'A' ? 'B' : state.winner === 'B' ? 'A' : null,
  };
}
