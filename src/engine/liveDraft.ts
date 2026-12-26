import { bestAvailableProspect, getOnTheClock, simulateDraftStep, draftProspect } from './draft';
import { advanceToFreeAgency } from './offseason';
import type { ActionResult } from './gmActions';
import type { LeagueSnapshot } from './types';

export interface LiveDraftStep {
  snapshot: LeagueSnapshot;
  changed: boolean;
}

/** Start the clock for the current slot. Repeated calls preserve its deadline. */
export function startDraftClock(snapshot: LeagueSnapshot, nowMs: number): LeagueSnapshot {
  const off = snapshot.offseason;
  const slot = getOnTheClock(off);
  if (!off || !slot || !Number.isFinite(nowMs)) return snapshot;
  if (off.draftClock?.pick === slot.pick && Number.isFinite(Date.parse(off.draftClock.deadline))) {
    return snapshot;
  }
  const minutes = Math.max(1, snapshot.league.draftTimerMinutes ?? 5);
  return {
    ...snapshot,
    offseason: {
      ...off,
      draftClock: { pick: slot.pick, deadline: new Date(nowMs + minutes * 60000).toISOString() },
    },
  };
}

/** Submit a live pick before its deadline and start the next slot's clock. */
export function submitLiveDraftPick(
  snapshot: LeagueSnapshot,
  prospectId: string,
  nowMs: number
): ActionResult<LeagueSnapshot> {
  if (snapshot.league.clockPausedAt) return { ok: false, error: 'The league clock is paused.' };
  const slot = getOnTheClock(snapshot.offseason);
  const clock = snapshot.offseason?.draftClock;
  if (!Number.isFinite(nowMs) || !slot || clock?.pick !== slot.pick) {
    return { ok: false, error: 'The live draft clock is not ready.' };
  }
  const deadline = Date.parse(clock.deadline);
  if (!Number.isFinite(deadline) || nowMs >= deadline) {
    return { ok: false, error: 'The pick timer has expired.' };
  }
  const result = draftProspect(snapshot, prospectId);
  if (!result.ok || !result.data) return result;
  return { ok: true, data: startDraftClock(result.data, nowMs) };
}

/**
 * Process at most one slot. CPU teams pick immediately. Claimed teams get
 * their full timer, then use their ordered draft watchlist or best available.
 * Callers supply the same clock used for league progression.
 */
export function advanceLiveDraft(snapshot: LeagueSnapshot, nowMs: number): LiveDraftStep {
  if (!Number.isFinite(nowMs)) return { snapshot, changed: false };
  const off = snapshot.offseason;
  if (off?.phase === 'draft' && off.draftOrder.length > 0 && off.draftOrder.every((p) => p.playerId !== null)) {
    const result = advanceToFreeAgency(snapshot);
    if (result.ok && result.data) {
      const next = result.data;
      const interval = Math.max(1, next.league.simIntervalHours) * 3600000;
      return { snapshot: { ...next, league: { ...next.league, nextSimTimestamp: new Date(nowMs + interval).toISOString() } }, changed: true };
    }
  }
  const current = startDraftClock(snapshot, nowMs);
  const slot = getOnTheClock(current.offseason);
  if (!slot) return { snapshot: current, changed: current !== snapshot };
  const team = current.teams.find((t) => t.id === slot.teamId);
  if (!team) return { snapshot: current, changed: current !== snapshot };
  const clock = current.offseason?.draftClock;
  if (team.ownerUserId && !team.cpuAutopilot && (!clock || nowMs < Date.parse(clock.deadline))) {
    return { snapshot: current, changed: current !== snapshot };
  }

  let picked: LeagueSnapshot | undefined;
  if (team.ownerUserId && !team.cpuAutopilot) {
    const prospects = current.offseason?.prospects ?? [];
    const preferred = (team.draftWatchlistIds ?? [])
      .map((id) => prospects.find((p) => p.id === id))
      .find((p) => p !== undefined);
    // Reuse the normal pick path with the on-clock team as the acting team.
    const prospect = preferred ?? bestAvailableProspect(prospects);
    if (prospect) {
      const result = draftProspect({ ...current, userTeamId: slot.teamId }, prospect.id);
      if (result.ok && result.data) picked = { ...result.data, userTeamId: current.userTeamId };
    }
  } else {
    const step = simulateDraftStep({ ...current, userTeamId: '' }, false);
    if (step.progress) picked = { ...step.snapshot, userTeamId: current.userTeamId };
  }
  if (!picked) return { snapshot: current, changed: current !== snapshot };
  return { snapshot: startDraftClock(picked, nowMs), changed: true };
}


/** Update the current GM's ordered draft watchlist. */
export function toggleDraftWatchlist(snapshot: LeagueSnapshot, prospectId: string): LeagueSnapshot {
  if (!snapshot.offseason?.prospects.some((p) => p.id === prospectId)) return snapshot;
  const team = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
  if (!team?.ownerUserId) return snapshot;
  const ids = team.draftWatchlistIds ?? [];
  const next = ids.includes(prospectId) ? ids.filter((id) => id !== prospectId) : [...ids, prospectId];
  return {
    ...snapshot,
    teams: snapshot.teams.map((t) => t.id === team.id ? { ...t, draftWatchlistIds: next } : t),
  };
}
