import { recordOwnerAction } from './teamAction';
import type { LeagueClockCommand, LeagueSnapshot } from './types';

/** Pause or resume the operator-managed clock, preserving outstanding deadlines. */
export function setClockPaused(snapshot: LeagueSnapshot, paused: boolean, now: number): LeagueSnapshot {
  if (!Number.isFinite(now)) return snapshot;
  const previous = snapshot.league.clockPausedAt;
  if (paused) {
    if (previous) return snapshot;
    return { ...snapshot, league: { ...snapshot.league, serverManagedClock: true, clockPausedAt: new Date(now).toISOString() } };
  }
  if (!previous) return snapshot;
  const elapsed = Math.max(0, now - Date.parse(previous));
  const shift = (value: string) => {
    const time = Date.parse(value);
    return Number.isFinite(time) ? new Date(time + (Number.isFinite(elapsed) ? elapsed : 0)).toISOString() : value;
  };
  const draftClock = snapshot.offseason?.draftClock;
  return {
    ...snapshot,
    league: { ...snapshot.league, clockPausedAt: undefined, nextSimTimestamp: shift(snapshot.league.nextSimTimestamp) },
    offseason: snapshot.offseason && draftClock
      ? { ...snapshot.offseason, draftClock: { ...draftClock, deadline: shift(draftClock.deadline) } }
      : snapshot.offseason,
  };
}

/**
 * True when `userId` may change league-wide rules (clock commands, draft
 * timer, CPU auto-pilot window): the commissioner, or — before a
 * commissioner is chosen — any GM who owns a claimed team.
 */
export function isLeagueCommissioner(
  snapshot: LeagueSnapshot,
  userId: string | null | undefined
): boolean {
  if (!userId) return false;
  const commissioner = snapshot.league.commissionerUserId;
  if (commissioner) return commissioner === userId;
  return snapshot.teams.some((t) => t.ownerUserId === userId);
}

/**
 * The GM who creates a multiplayer league becomes its commissioner. Called
 * when an undealt league shell is dealt and a franchise is claimed; no-op
 * for single-player leagues, leagues that already have a commissioner, and
 * GMs who do not own a claimed team.
 */
export function ensureLeagueCommissioner(
  snapshot: LeagueSnapshot,
  userId: string | null | undefined
): LeagueSnapshot {
  if (!userId || snapshot.league.commissionerUserId) return snapshot;
  if (snapshot.league.multiplayer === false) return snapshot;
  if (!snapshot.teams.some((t) => t.ownerUserId === userId)) return snapshot;
  return {
    ...snapshot,
    league: { ...snapshot.league, commissionerUserId: userId },
  };
}

/**
 * True when this device may advance league time by hand (sim game days,
 * sim playoffs, advance offseason phases, start the season). Single-player
 * leagues always can; shared leagues only the commissioner, and only while
 * the league is not on the server clock — a managed clock advances itself
 * and the commissioner uses clock commands instead.
 */
export function canAdvanceLeagueTime(
  snapshot: LeagueSnapshot,
  userId: string | null | undefined
): boolean {
  if (snapshot.league.multiplayer === false) return true;
  if (snapshot.league.serverManagedClock) return false;
  // A shared league with no claimed GMs is effectively single-player — the
  // local user must still be able to sim it.
  if (!snapshot.teams.some((t) => t.ownerUserId)) return true;
  return isLeagueCommissioner(snapshot, userId);
}

export interface LeagueRuleResult {
  ok: boolean;
  error?: string;
  snapshot?: LeagueSnapshot;
}

function leagueRuleAccessError(
  snapshot: LeagueSnapshot,
  userId: string | null | undefined
): string | null {
  return isLeagueCommissioner(snapshot, userId)
    ? null
    : 'Only the league commissioner can change league rules.';
}

/** Sets the live-draft pick timer (whole minutes, 1–60). Commissioner only. */
export function setLeagueDraftTimerMinutes(
  snapshot: LeagueSnapshot,
  minutes: number,
  userId: string | null | undefined
): LeagueRuleResult {
  const denied = leagueRuleAccessError(snapshot, userId);
  if (denied) return { ok: false, error: denied };
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) {
    return { ok: false, error: 'Draft timer must be a whole number of minutes (1–60).' };
  }
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      league: { ...snapshot.league, draftTimerMinutes: minutes },
    },
  };
}

/** Sets the idle-season count before a GM's team goes to CPU auto-pilot (1–10). Commissioner only. */
export function setLeagueInactivitySeasons(
  snapshot: LeagueSnapshot,
  seasons: number,
  userId: string | null | undefined
): LeagueRuleResult {
  const denied = leagueRuleAccessError(snapshot, userId);
  if (denied) return { ok: false, error: denied };
  if (!Number.isInteger(seasons) || seasons < 1 || seasons > 10) {
    return { ok: false, error: 'Auto-pilot window must be a whole number of seasons (1–10).' };
  }
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      league: { ...snapshot.league, inactivitySeasons: seasons },
    },
  };
}

export interface ClockCommandResult {
  ok: boolean;
  error?: string;
  snapshot?: LeagueSnapshot;
}

/**
 * Queue an in-app clock command for the scheduled runner. Only a GM who owns
 * a claimed team may issue one; the first issuer becomes the league
 * commissioner (`commissionerUserId`) when none is set yet.
 */
export function requestClockCommand(
  snapshot: LeagueSnapshot,
  action: LeagueClockCommand['action'],
  userId: string,
  nowMs: number
): ClockCommandResult {
  if (!snapshot.league.serverManagedClock) {
    return { ok: false, error: 'This league is not on the shared clock.' };
  }
  if (!userId || !snapshot.teams.some((t) => t.ownerUserId === userId)) {
    return { ok: false, error: 'Only a claimed GM can control the league clock.' };
  }
  const commissioner = snapshot.league.commissionerUserId;
  if (commissioner && commissioner !== userId) {
    return { ok: false, error: 'Only the league commissioner can control the clock.' };
  }
  if (!Number.isFinite(nowMs)) {
    return { ok: false, error: 'Could not read the clock time.' };
  }
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      league: {
        ...snapshot.league,
        commissionerUserId: commissioner ?? userId,
        clockCommand: {
          action,
          requestedAt: new Date(nowMs).toISOString(),
          requestedBy: userId,
        },
      },
    },
  };
}

/** Fast-forward simulates this many game days in the regular season and playoffs. */
export const FAST_FORWARD_GAME_DAYS = 5;

export interface AppliedClockCommand {
  snapshot: LeagueSnapshot;
  /** True when an authorized 'advance' command should force one league step. */
  advance: boolean;
  /** True when an authorized 'fastForward' command should run offseason steps until the draft or new season, or simulate FAST_FORWARD_GAME_DAYS game days. */
  fastForward: boolean;
  /** True when a pending command was present (and cleared). */
  consumed: boolean;
}

/**
 * Consume a pending in-app clock command. The scheduled runner calls this once
 * per league per tick; the command is always cleared so it cannot replay.
 * Unauthorized commands (requestedBy no longer matches the commissioner) are
 * dropped without effect.
 */
export function applyClockCommand(snapshot: LeagueSnapshot, nowMs: number): AppliedClockCommand {
  const command = snapshot.league.clockCommand;
  if (!command) return { snapshot, advance: false, fastForward: false, consumed: false };
  const commissioner = snapshot.league.commissionerUserId;
  const authorized = !commissioner || commissioner === command.requestedBy;
  // Commands older than 30 minutes are stale (the runner was likely down);
  // drop them rather than surprise the league with a delayed advance.
  const requestedMs = Date.parse(command.requestedAt);
  const fresh = Number.isFinite(requestedMs) && nowMs - requestedMs <= 30 * 60 * 1000;
  let next = snapshot;
  let advance = false;
  let fastForward = false;
  if (authorized && fresh && Number.isFinite(nowMs)) {
    if (command.action === 'pause') {
      next = setClockPaused(next, true, nowMs);
    } else if (command.action === 'resume') {
      // Resuming is a GM action: refresh the requester's action record (and
      // return control to them) so an idle-paused league is not paused again
      // on the next tick.
      next = recordOwnerAction(setClockPaused(next, false, nowMs), command.requestedBy, nowMs);
    } else if (command.action === 'advance') {
      advance = true;
    } else if (command.action === 'fastForward') {
      fastForward = true;
    }
  }
  return {
    snapshot: {
      ...next,
      league: { ...next.league, clockCommand: undefined },
    },
    advance,
    fastForward,
    consumed: true,
  };
}
