import type { LeagueSnapshot } from './types';

/** Day marker for GM actions: the regular season plus one transition day. */
export function actionDay(s: LeagueSnapshot): number {
  const lastRegularDay = s.schedule.reduce((max, game) => Math.max(max, game.gameDay), 0);
  return lastRegularDay ? Math.min(s.league.currentGameDay, lastRegularDay + 1) : s.league.currentGameDay;
}

/**
 * Record a deliberate action for one claimed owner and return control to that
 * GM. Shared by the device flow (recordTeamAction) and the clock runner
 * (resuming a clock command is a GM action).
 */
export function recordOwnerAction(
  s: LeagueSnapshot,
  ownerUserId: string,
  nowMs: number
): LeagueSnapshot {
  if (!ownerUserId || !Number.isFinite(nowMs)) return s;
  const team = s.teams.find((t) => t.ownerUserId === ownerUserId);
  if (!team) return s;
  const iso = new Date(nowMs).toISOString();
  const day = actionDay(s);
  return {
    ...s,
    teams: s.teams.map((t) =>
      t.id === team.id
        ? {
            ...t,
            lastActionAt: iso,
            lastActionSeasonYear: s.league.seasonYear,
            lastActionGameDay: day,
            cpuAutopilot: false,
          }
        : t
    ),
  };
}

/** Record a deliberate GM action by this device's team owner. */
export function recordTeamAction(s: LeagueSnapshot, nowMs: number): LeagueSnapshot {
  const team = s.teams.find((t) => t.id === s.userTeamId);
  if (!team?.ownerUserId || !Number.isFinite(nowMs)) return s;
  return recordOwnerAction(s, team.ownerUserId, nowMs);
}

/**
 * Mark every claimed GM as active this season. Used when an operator resumes
 * a paused clock: the resume is deliberate, but CPU auto-pilot stays as-is.
 */
export function recordLeagueResumeAction(s: LeagueSnapshot, nowMs: number): LeagueSnapshot {
  if (!Number.isFinite(nowMs)) return s;
  const iso = new Date(nowMs).toISOString();
  const day = actionDay(s);
  let changed = false;
  const teams = s.teams.map((t) => {
    if (!t.ownerUserId) return t;
    if (
      t.lastActionAt === iso &&
      t.lastActionSeasonYear === s.league.seasonYear &&
      t.lastActionGameDay === day
    ) {
      return t;
    }
    changed = true;
    return {
      ...t,
      lastActionAt: iso,
      lastActionSeasonYear: s.league.seasonYear,
      lastActionGameDay: day,
    };
  });
  return changed ? { ...s, teams } : s;
}
