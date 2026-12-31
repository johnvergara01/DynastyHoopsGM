/**
 * Server-clock offseason step (multiplayer prep). One call advances the
 * offseason by one clock tick:
 *  - finished (champion crowned) -> begin offseason (re-sign phase)
 *  - resign   -> lottery (CPU re-signs, undecided user players walk, lottery draw)
 *  - lottery  -> draft
 *  - draft    -> pause (the draft is live: picks are made by GMs, not the clock)
 *  - freeAgency -> one free-agency day; after the last day the user roster is
 *    auto-fixed and the next season starts
 * Pending CPU trades resolve at the start of the step, same as a game day.
 */
import { simulateFreeAgencyDay } from './freeAgency';
import {
  advanceToDraft,
  advanceToLottery,
  autoFixUserRoster,
  beginOffseason,
  runDraftDayCpuTrades,
  runOffseasonCpuActivity,
  startNextSeason,
} from './offseason';
import { resolvePendingCpuTrades } from './pendingTrades';
import { resolveThreeTeamProposals } from './pendingThreeTeamTrades';
import { isHumanTeam } from './teamControl';
import { getSeasonPhase } from './playoffs';
import type { LeagueSnapshot } from './types';

export interface OffseasonClockResult {
  snapshot: LeagueSnapshot;
  simulated: boolean;
}

/**
 * Offseason clock steps (phase transitions and each free-agency day) tick once
 * per hour instead of the regular-season `simIntervalHours` — 14 free-agency
 * days at the game-day cadence would take days of real time.
 */
export const OFFSEASON_STEP_MS = 60 * 60 * 1000;

function stampNextSim(snapshot: LeagueSnapshot, advanceTimestamp: boolean): LeagueSnapshot {
  if (!advanceTimestamp) return snapshot;
  // Once the new season starts (`offseason` cleared) the regular-season
  // interval applies again.
  const intervalMs = snapshot.offseason
    ? OFFSEASON_STEP_MS
    : Math.max(1, snapshot.league.simIntervalHours) * 60 * 60 * 1000;
  return {
    ...snapshot,
    league: {
      ...snapshot.league,
      nextSimTimestamp: new Date(Date.now() + intervalMs).toISOString(),
    },
  };
}

export function advanceOffseasonClock(
  snapshot: LeagueSnapshot,
  advanceTimestamp = true
): OffseasonClockResult {
  // Queued CPU trades resolve at the start of the offseason step too. Keep the
  // returned trade news: pendingTrades no longer writes it into the snapshot.
  const pending = resolvePendingCpuTrades(snapshot);
  const withPendingNews: LeagueSnapshot =
    pending.news.length > 0
      ? {
          ...pending.snapshot,
          news: [...pending.news, ...(pending.snapshot.news ?? [])].slice(0, 100),
        }
      : pending.snapshot;
  let current = resolveThreeTeamProposals(withPendingNews);
  const phase = getSeasonPhase(current);
  let next: LeagueSnapshot | null = null;

  if (phase === 'finished') {
    if (!current.playoffs?.championId) return { snapshot: current, simulated: false };
    next = beginOffseason(current).snapshot;
  } else if (phase === 'offseason' && current.offseason) {
    const off = current.offseason;
    if (off.phase === 'resign') {
      const res = advanceToLottery(current);
      if (res.ok && res.data) next = res.data;
    } else if (off.phase === 'lottery') {
      const res = advanceToDraft(current);
      if (res.ok && res.data) next = runDraftDayCpuTrades(res.data);
    } else if (off.phase === 'draft') {
      // Live draft: the clock pauses until the draft is finished.
      return { snapshot: current, simulated: false };
    } else if (off.phase === 'freeAgency') {
      if (off.freeAgencyDay < off.freeAgencyDays) {
        next = simulateFreeAgencyDay(current);
      } else {
        // Last free-agency day is done: auto-fix the user roster (auto-pilot)
        // and start the next season when the roster is valid.
        let fixed = current;
        const humanTeams = current.teams.filter((t) => isHumanTeam(t, current.userTeamId));
        for (const team of humanTeams) {
          fixed = { ...autoFixUserRoster({ ...fixed, userTeamId: team.id }), userTeamId: current.userTeamId };
        }
        const res = startNextSeason(fixed);
        if (res.ok && res.data) next = res.data;
        else if (fixed !== current) next = fixed;
      }
    }
  }

  if (!next) return { snapshot: current, simulated: false };
  // CPU teams keep making offseason moves after each clock step and FA day.
  next = runOffseasonCpuActivity(next, {
    offerChance: next.offseason?.phase === 'freeAgency' ? 0.2 : 0.4,
  });
  return { snapshot: stampNextSim(next, advanceTimestamp), simulated: true };
}
