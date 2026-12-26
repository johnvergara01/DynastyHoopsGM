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

export interface AppliedClockCommand {
  snapshot: LeagueSnapshot;
  /** True when an authorized 'advance' command should force one league step. */
  advance: boolean;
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
  if (!command) return { snapshot, advance: false, consumed: false };
  const commissioner = snapshot.league.commissionerUserId;
  const authorized = !commissioner || commissioner === command.requestedBy;
  // Commands older than 30 minutes are stale (the runner was likely down);
  // drop them rather than surprise the league with a delayed advance.
  const requestedMs = Date.parse(command.requestedAt);
  const fresh = Number.isFinite(requestedMs) && nowMs - requestedMs <= 30 * 60 * 1000;
  let next = snapshot;
  let advance = false;
  if (authorized && fresh && Number.isFinite(nowMs)) {
    if (command.action === 'pause') {
      next = setClockPaused(next, true, nowMs);
    } else if (command.action === 'resume') {
      next = setClockPaused(next, false, nowMs);
    } else if (command.action === 'advance') {
      advance = true;
    }
  }
  return {
    snapshot: {
      ...next,
      league: { ...next.league, clockCommand: undefined },
    },
    advance,
    consumed: true,
  };
}
