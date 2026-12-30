/**
 * Playoff coaching adjustments. Coaches tighten rotations once the games
 * matter: deep-bench minutes shrink every playoff game, and a team trailing
 * in the series (or coming off a blowout loss) leans even harder on its top
 * players. Implemented as per-game rotationMinutes overrides on roster
 * copies — the regular-season rotation is never mutated.
 */
import type { PlayoffSeries, Player } from './types';

/** How far behind in the series a team must be to coach desperate. */
const DESPERATE_DEFICIT = 2;
const LATE_SERIES_GAME = 4;
const BLOWOUT_MARGIN = 12;

function seriesStanding(teamId: string, series: PlayoffSeries) {
  const isHigh = teamId === series.highSeedId;
  return {
    wins: isHigh ? series.highWins : series.lowWins,
    losses: isHigh ? series.lowWins : series.highWins,
  };
}

/**
 * 0 = normal playoff rotation, up to 1 = desperate (down 0-2 / 1-3, or a
 * late-series deficit after a blowout loss).
 */
export function playoffUrgency(teamId: string, series: PlayoffSeries): number {
  const { wins, losses } = seriesStanding(teamId, series);
  const played = series.games.length;
  const deficit = losses - wins;
  let urgency = 0;
  if (deficit >= DESPERATE_DEFICIT) {
    urgency = 1;
  } else if (deficit === 1 && played >= LATE_SERIES_GAME) {
    urgency = 0.5;
  }
  const last = series.games[played - 1];
  if (last && last.winnerId !== teamId) {
    const margin = Math.abs(last.homeScore - last.awayScore);
    if (margin >= BLOWOUT_MARGIN) urgency = Math.min(1, urgency + 0.25);
  }
  return urgency;
}

/**
 * Returns the roster with playoff-adjusted rotation minutes. Players outside
 * the core group (top 8-10 by rotation minutes) get a reduced target so the
 * sim concentrates possessions on the rotation; garbage-time eligibility is
 * unchanged since deep reserves keep a few minutes.
 */
export function playoffAdjustedRoster(
  teamId: string,
  roster: Player[],
  series: PlayoffSeries
): Player[] {
  const urgency = playoffUrgency(teamId, series);
  // Reachable urgency values: 0 (normal), 0.25 (coming off a blowout loss),
  // 0.5 (down 1 late in the series) and 0.75-1 (desperation). Each tier below
  // must move the rotation, or a blowout loss would have no effect at all.
  let coreSize = 10;
  let benchFactor = 0.75;
  if (urgency >= 0.7) {
    coreSize = 8;
    benchFactor = 0.45;
  } else if (urgency >= 0.45) {
    coreSize = 9;
    benchFactor = 0.6;
  } else if (urgency >= 0.2) {
    coreSize = 9;
    benchFactor = 0.7;
  }

  const ranked = [...roster].sort(
    (a, b) => b.rotationMinutes - a.rotationMinutes || b.ratings.overall - a.ratings.overall
  );
  const rankOf = new Map(ranked.map((p, i) => [p.id, i]));
  return roster.map((p) => {
    if (p.rotationMinutes <= 0) return p;
    // A player just back from injury gets a short minutes ramp in the playoffs.
    if ((p.injuryReturnGames ?? 0) > 0) {
      return {
        ...p,
        rotationMinutes: Math.max(0, Math.min(20, Math.round(p.rotationMinutes * 0.65))),
      };
    }
    const rank = rankOf.get(p.id) ?? roster.length;
    if (rank < coreSize) return p;
    // Scale down only — the 3-minute floor must never raise a deep bench
    // player's target above his regular-season allocation.
    const scaled = Math.max(3, Math.round(p.rotationMinutes * benchFactor));
    return {
      ...p,
      rotationMinutes: Math.min(p.rotationMinutes, scaled),
    };
  });
}
