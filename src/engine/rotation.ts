import type { Player, Team } from './types';

/** Team rotation budget per game (matches the lineup editor's 240′ limit). */
export const TEAM_ROTATION_MINUTES = 240;
export const MAX_PLAYER_ROTATION_MINUTES = 42;

/** Sum of rotation minutes of one team's players. */
export function teamRotationMinutes(players: readonly Player[], teamId: string): number {
  let total = 0;
  for (const p of players) {
    if (p.teamId === teamId) total += p.rotationMinutes;
  }
  return total;
}

/**
 * Rotation minutes for a player joining a team: the preferred default, capped
 * so the team stays within the 240-minute limit. A full rotation gives a new
 * player 0 minutes until the GM opens room or presses Auto-Set Lineup.
 */
export function addRotationMinutes(
  players: readonly Player[],
  teamId: string,
  preferred: number
): number {
  const room = TEAM_ROTATION_MINUTES - teamRotationMinutes(players, teamId);
  if (room <= 0) return 0;
  return Math.max(0, Math.min(Math.round(preferred), room));
}

/**
 * Repairs a team's starting lineup after roster moves: keeps listed starters
 * who are still on the roster with rotation minutes, then fills open slots
 * with rotation players first (most minutes, then best overall). A player with
 * 0 rotation minutes is only used when fewer than five players have minutes.
 */
export function repairStartingLineup(team: Team, players: readonly Player[]): Team {
  const roster = players.filter((p) => p.teamId === team.id);
  const rosterById = new Map(roster.map((p) => [p.id, p]));
  const starters: string[] = [];
  for (const id of team.startingLineupIds ?? []) {
    const p = rosterById.get(id);
    if (p && p.rotationMinutes > 0 && !starters.includes(id)) starters.push(id);
  }
  const byMinutesThenOverall = (a: Player, b: Player) =>
    b.rotationMinutes - a.rotationMinutes || b.ratings.overall - a.ratings.overall;
  for (const p of roster.filter((p) => p.rotationMinutes > 0).sort(byMinutesThenOverall)) {
    if (starters.length >= 5) break;
    if (!starters.includes(p.id)) starters.push(p.id);
  }
  for (const p of [...roster].sort((a, b) => b.ratings.overall - a.ratings.overall)) {
    if (starters.length >= 5) break;
    if (!starters.includes(p.id)) starters.push(p.id);
  }
  const current = team.startingLineupIds ?? [];
  if (starters.length === current.length && starters.every((id, i) => id === current[i])) {
    return team;
  }
  return { ...team, startingLineupIds: starters };
}

/**
 * Trims a team's rotation to 240 minutes by cutting the lowest-minute players
 * first. This keeps the core rotation intact when roster moves or a new season
 * push the stored total over the limit. Returns the same array when legal.
 */
export function clampTeamRotationMinutes(players: Player[], teamId: string): Player[] {
  let excess = teamRotationMinutes(players, teamId) - TEAM_ROTATION_MINUTES;
  if (excess <= 0) return players;

  const cuts = new Map<string, number>();
  const candidates = players
    .filter((p) => p.teamId === teamId && p.rotationMinutes > 0)
    .sort((a, b) => a.rotationMinutes - b.rotationMinutes || a.id.localeCompare(b.id));
  for (const p of candidates) {
    if (excess <= 0) break;
    const cut = Math.min(p.rotationMinutes, excess);
    cuts.set(p.id, p.rotationMinutes - cut);
    excess -= cut;
  }
  return players.map((p) => {
    const minutes = cuts.get(p.id);
    return minutes === undefined ? p : { ...p, rotationMinutes: minutes };
  });
}
