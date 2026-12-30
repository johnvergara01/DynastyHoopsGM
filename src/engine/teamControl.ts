import { setClockPaused } from './clockControl';
import { actionDay } from './teamAction';
import type { LeagueSnapshot, Team } from './types';

export { recordLeagueResumeAction, recordTeamAction } from './teamAction';

/** Days an idle-paused league waits before the clock runner deletes it. */
export const IDLE_LEAGUE_DELETE_DAYS = 10;

/** A claimed team retains its GM while CPU management is active. */
export function isHumanTeam(team: Team | undefined, userTeamId: string): boolean {
  return Boolean(team && !team.cpuAutopilot && (team.id === userTeamId || team.ownerUserId));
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

/** True when any claimed GM took an action during `seasonYear`. */
export function leagueHadUserActionInSeason(s: LeagueSnapshot, seasonYear: number): boolean {
  return s.teams.some(
    (t) => Boolean(t.ownerUserId) && (t.lastActionSeasonYear ?? 0) >= seasonYear
  );
}

/**
 * True when some claimed GM is uninitialized (no action record yet) or acted
 * in `minSeasonYear` or later. Uninitialized claims are seeded as active by
 * updateTeamInactivity, so they never count as idle.
 */
export function leagueHadRecentUserAction(s: LeagueSnapshot, minSeasonYear: number): boolean {
  return s.teams.some(
    (t) =>
      Boolean(t.ownerUserId) &&
      (t.lastActionSeasonYear === undefined || t.lastActionSeasonYear >= minSeasonYear)
  );
}

/**
 * Auto-pause a shared league when an entire season passed without a single
 * GM action. The clock runners call this after each tick: a league is idle
 * when every claimed GM's last action is older than the previous season
 * (or no GM claimed a team). Works without a season-rollover marker, so a
 * failed write or a multi-season catch-up cannot lose the pause. Returns
 * idlePaused=true only when this call paused the league, so the runner can
 * stamp the idle deletion timer.
 */
export function pauseIdleLeagueIfIdle(
  s: LeagueSnapshot,
  nowMs: number
): { snapshot: LeagueSnapshot; idlePaused: boolean } {
  if (!Number.isFinite(nowMs)) return { snapshot: s, idlePaused: false };
  if (s.league.clockPausedAt) return { snapshot: s, idlePaused: false };
  const previousSeasonYear = s.league.seasonYear - 1;
  if (leagueHadRecentUserAction(s, previousSeasonYear)) {
    return { snapshot: s, idlePaused: false };
  }
  const paused = setClockPaused(s, true, nowMs);
  if (!paused.league.clockPausedAt) return { snapshot: s, idlePaused: false };
  return { snapshot: paused, idlePaused: true };
}

/**
 * Resume an idle-paused league when any claimed GM acted in the league's
 * current season. Uses the server-managed season year, not device timestamps:
 * a device clock that is slow or fast cannot keep the league paused or get it
 * deleted. The pause only happens after a full season with no GM action, so
 * any claimed team at the current season year must have acted after it. A
 * manual pause (no `idlePausedAt`) is never revived here. Resuming clears the
 * pause, shifts pending deadlines by the paused time and cancels the timer.
 */
export function resumeIdleLeagueOnAction(
  s: LeagueSnapshot,
  idlePausedAt: string | null | undefined,
  nowMs: number
): { snapshot: LeagueSnapshot; revived: boolean } {
  if (!s.league.clockPausedAt || !idlePausedAt || !Number.isFinite(nowMs)) {
    return { snapshot: s, revived: false };
  }
  const acted = s.teams.some(
    (t) =>
      Boolean(t.ownerUserId) &&
      t.lastActionSeasonYear !== undefined &&
      t.lastActionSeasonYear >= s.league.seasonYear
  );
  if (!acted) return { snapshot: s, revived: false };
  const resumed = setClockPaused(s, false, nowMs);
  if (resumed.league.clockPausedAt) return { snapshot: s, revived: false };
  return { snapshot: resumed, revived: true };
}
