import { getYearsInLeague } from './gmActions';
import type { LeagueNewsItem, Player, Team } from './types';

/** Shared per-game production score used for MVP, All-NBA, All-Star, and ROY. */
export function seasonPerformanceScore(p: Player, teamWins: Map<string, number>): number {
  const gp = Math.max(1, p.seasonStats.gamesPlayed);
  const s = p.seasonStats;
  const wins = p.teamId ? (teamWins.get(p.teamId) ?? 0) : 0;
  return (
    s.points / gp +
    (s.rebounds / gp) * 0.7 +
    (s.assists / gp) * 0.8 +
    ((s.steals + s.blocks) / gp) * 0.5 +
    wins * 0.25
  );
}

export function statsLineFor(p: Player): string {
  const gp = Math.max(1, p.seasonStats.gamesPlayed);
  const s = p.seasonStats;
  return `${(s.points / gp).toFixed(1)} PPG / ${(s.rebounds / gp).toFixed(1)} RPG / ${(
    s.assists / gp
  ).toFixed(1)} APG`;
}

export function pickTopByScore(
  pool: Player[],
  scoreFn: (p: Player) => number,
  count: number
): Player[] {
  return [...pool].sort((a, b) => scoreFn(b) - scoreFn(a)).slice(0, count);
}

/** Defensive Player of the Year score: stocks + team success, min 50 games at season end. */
export function defensivePoyScore(p: Player, teamWins: Map<string, number>): number {
  const gp = Math.max(1, p.seasonStats.gamesPlayed);
  const s = p.seasonStats;
  const wins = p.teamId ? (teamWins.get(p.teamId) ?? 0) : 0;
  return (
    ((s.steals + s.blocks) * 2.2 + s.rebounds * 0.35) / gp +
    wins * 0.15 +
    (s.turnovers / gp) * -0.3
  );
}

/**
 * Rookie eligibility for awards: a first-year player (no completed seasons in
 * the league and no prior career games). Generated veterans have `yearsPro`
 * even before they have career stats, so both checks are needed.
 */
export function isRookieForAwards(p: Player): boolean {
  return getYearsInLeague(p) === 0 && (!p.careerStats || p.careerStats.gamesPlayed === 0);
}

/** Rookie of the Year score: counting stats minus the team-wins bonus, plus potential. */
export function rookieOfYearScore(p: Player, teamWins: Map<string, number>): number {
  const wins = p.teamId ? (teamWins.get(p.teamId) ?? 0) : 0;
  return (
    seasonPerformanceScore(p, teamWins) -
    wins * 0.25 +
    Math.min(3, p.ratings.potential - p.ratings.overall) * 0.1
  );
}

export function defensivePoyStatsLine(p: Player): string {
  const gp = Math.max(1, p.seasonStats.gamesPlayed);
  const s = p.seasonStats;
  return `${(s.steals / gp).toFixed(1)} SPG / ${(s.blocks / gp).toFixed(1)} BPG / ${(
    s.rebounds / gp
  ).toFixed(1)} RPG`;
}

/**
 * Award race checkpoints: 25%, 50%, and 75% of the regular-season game days.
 * Checkpoints that land on the last day or repeat (very short schedules) are skipped.
 */
export function awardRaceCheckpoints(lastDay: number): { day: number; percent: number }[] {
  if (lastDay < 2) return [];
  const out: { day: number; percent: number }[] = [];
  const seen = new Set<number>();
  for (const percent of [25, 50, 75]) {
    const day = Math.max(1, Math.round((lastDay * percent) / 100));
    if (day >= lastDay || seen.has(day)) continue;
    seen.add(day);
    out.push({ day, percent });
  }
  return out;
}

/**
 * Mid-season award race headlines: current leaders for MVP, Rookie of the Year,
 * Defensive Player of the Year, and All-Star (conference leaders), each with a
 * short stat line. Uses the same scoring as the end-of-season awards.
 */
export function midseasonAwardRaceNews(
  teams: Team[],
  players: Player[],
  seasonYear: number,
  gameDay: number,
  percent: number
): LeagueNewsItem[] {
  const items: LeagueNewsItem[] = [];
  const push = (text: string) => items.push({ text, seasonYear, gameDay });
  const played = players.filter((p) => p.seasonStats.gamesPlayed > 0);
  if (played.length === 0) return items;

  const teamWins = new Map(teams.map((t) => [t.id, t.wins]));
  const confOf = new Map(teams.map((t) => [t.id, t.conference]));
  const playerLabel = (p: Player) => {
    const team = p.teamId ? teams.find((t) => t.id === p.teamId) : undefined;
    return team
      ? `${p.firstName} ${p.lastName} (${team.abbreviation})`
      : `${p.firstName} ${p.lastName}`;
  };
  const mark = `at the ${percent}% mark`;

  const mvp = pickTopByScore(played, (p) => seasonPerformanceScore(p, teamWins), 1)[0];
  if (mvp) {
    push(`MVP race ${mark}: ${playerLabel(mvp)} leads with ${statsLineFor(mvp)}`);
  }

  const rookies = played.filter(isRookieForAwards);
  if (rookies.length > 0) {
    const roy = pickTopByScore(rookies, (p) => rookieOfYearScore(p, teamWins), 1)[0];
    push(`Rookie of the Year race ${mark}: ${playerLabel(roy)} leads with ${statsLineFor(roy)}`);
  }

  const dpoy = pickTopByScore(played, (p) => defensivePoyScore(p, teamWins), 1)[0];
  if (dpoy) {
    push(
      `Defensive Player of the Year race ${mark}: ${playerLabel(dpoy)} leads with ${defensivePoyStatsLine(dpoy)}`
    );
  }

  const confLeader = (conf: 'East' | 'West') => {
    const pool = played.filter((p) => p.teamId !== null && confOf.get(p.teamId) === conf);
    return pool.length > 0
      ? pickTopByScore(pool, (p) => seasonPerformanceScore(p, teamWins), 1)[0]
      : null;
  };
  const east = confLeader('East');
  const west = confLeader('West');
  if (east || west) {
    const parts: string[] = [];
    if (east) parts.push(`${playerLabel(east)} leads the East with ${statsLineFor(east)}`);
    if (west) parts.push(`${playerLabel(west)} leads the West with ${statsLineFor(west)}`);
    push(`All-Star race ${mark}: ${parts.join('; ')}`);
  }

  return items;
}
