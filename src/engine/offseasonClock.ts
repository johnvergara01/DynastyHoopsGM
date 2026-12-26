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

function stampNextSim(snapshot: LeagueSnapshot, advanceTimestamp: boolean): LeagueSnapshot {
  if (!advanceTimestamp) return snapshot;
  const intervalMs = Math.max(1, snapshot.league.simIntervalHours) * 60 * 60 * 1000;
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
  // Queued CPU trades resolve at the start of the offseason step too.
  let current = resolveThreeTeamProposals(resolvePendingCpuTrades(snapshot).snapshot);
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
      if (res.ok && res.data) next = res.data;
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
  return { snapshot: stampNextSim(next, advanceTimestamp), simulated: true };
}
