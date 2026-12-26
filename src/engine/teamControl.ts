import type { LeagueSnapshot, Team } from './types';

/** A claimed team retains its GM while CPU management is active. */
export function isHumanTeam(team: Team | undefined, userTeamId: string): boolean {
  return Boolean(team && !team.cpuAutopilot && (team.id === userTeamId || team.ownerUserId));
}

function actionDay(s: LeagueSnapshot): number {
  const lastRegularDay = s.schedule.reduce((max, game) => Math.max(max, game.gameDay), 0);
  return lastRegularDay ? Math.min(s.league.currentGameDay, lastRegularDay + 1) : s.league.currentGameDay;
}

/** Record a deliberate GM action and return control to the GM. */
export function recordTeamAction(s: LeagueSnapshot, nowMs: number): LeagueSnapshot {
  const team = s.teams.find((t) => t.id === s.userTeamId);
  if (!team?.ownerUserId || !Number.isFinite(nowMs)) return s;
  return { ...s, teams: s.teams.map((t) => t.id === team.id ? {
    ...t, lastActionAt: new Date(nowMs).toISOString(), lastActionSeasonYear: s.league.seasonYear,
    lastActionGameDay: actionDay(s), cpuAutopilot: false,
  } : t) };
}

/** Evaluate inactivity at a league tick. Old claims start their window here. */
export function updateTeamInactivity(s: LeagueSnapshot, nowMs: number): LeagueSnapshot {
  if (!Number.isFinite(nowMs)) return s;
  const seasons = Math.max(1, Math.floor(s.league.inactivitySeasons ?? 1));
  let changed = false;
  const teams = s.teams.map((t) => {
    if (!t.ownerUserId) return t;
    if (t.lastActionSeasonYear === undefined || t.lastActionGameDay === undefined) {
      changed = true;
      return { ...t, lastActionAt: new Date(nowMs).toISOString(), lastActionSeasonYear: s.league.seasonYear,
        lastActionGameDay: actionDay(s) };
    }
    const elapsed = s.league.seasonYear - t.lastActionSeasonYear;
    const inactive = elapsed > seasons || (elapsed === seasons && actionDay(s) >= t.lastActionGameDay);
    if (inactive && !t.cpuAutopilot) { changed = true; return { ...t, cpuAutopilot: true }; }
    return t;
  });
  return changed ? { ...s, teams } : s;
}
