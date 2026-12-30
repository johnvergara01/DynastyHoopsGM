/**
 * Trade block helpers (pure): a team can tag its own players as available.
 * `Team.tradeBlockIds` holds the tagged player ids; ids for players who left
 * the team are dropped by `sanitizeTradeBlock`.
 */
import type { Player, Team } from './types';

/** True when the player id is on the team's trade block. */
export function isOnTradeBlock(team: Team | undefined, playerId: string): boolean {
  return Boolean(team?.tradeBlockIds?.includes(playerId));
}

/** Trade-block ids that are still on the team's roster (in stored order). */
export function tradeBlockPlayerIds(
  teams: Team[],
  players: Player[],
  teamId: string
): string[] {
  const team = teams.find((t) => t.id === teamId);
  if (!team?.tradeBlockIds?.length) return [];
  const roster = new Set(players.filter((p) => p.teamId === teamId).map((p) => p.id));
  return team.tradeBlockIds.filter((id) => roster.has(id));
}

/**
 * Drops per-team player references (trade-block ids and role promises) for
 * players who are no longer on that team's roster.
 */
export function sanitizeTradeBlock(teams: Team[], players: Player[]): Team[] {
  let changed = false;
  const next = teams.map((t) => {
    if (!t.tradeBlockIds?.length && !t.rolePromises?.length) return t;
    const roster = new Set(players.filter((p) => p.teamId === t.id).map((p) => p.id));
    const keptBlock = t.tradeBlockIds?.filter((id) => roster.has(id));
    const keptPromises = t.rolePromises?.filter((promise) => roster.has(promise.playerId));
    const blockChanged = Boolean(
      t.tradeBlockIds && keptBlock && keptBlock.length !== t.tradeBlockIds.length
    );
    const promisesChanged = Boolean(
      t.rolePromises && keptPromises && keptPromises.length !== t.rolePromises.length
    );
    if (!blockChanged && !promisesChanged) return t;
    changed = true;
    const copy: Team = { ...t };
    if (blockChanged) {
      if (keptBlock && keptBlock.length > 0) copy.tradeBlockIds = keptBlock;
      else delete copy.tradeBlockIds;
    }
    if (promisesChanged) {
      if (keptPromises && keptPromises.length > 0) copy.rolePromises = keptPromises;
      else delete copy.rolePromises;
    }
    return copy;
  });
  return changed ? next : teams;
}

/**
 * Replaces a team's trade block with the given player ids. Ids that are not on
 * the team's roster are ignored; duplicates are removed. An empty list removes
 * the field.
 */
export function setTradeBlockPlayers(
  teams: Team[],
  players: Player[],
  teamId: string,
  playerIds: string[]
): Team[] {
  const roster = new Set(players.filter((p) => p.teamId === teamId).map((p) => p.id));
  const unique = Array.from(new Set(playerIds.filter((id) => roster.has(id))));
  return teams.map((t) => {
    if (t.id !== teamId) return t;
    if (unique.length === 0) {
      if (!t.tradeBlockIds || t.tradeBlockIds.length === 0) return t;
      const copy = { ...t };
      delete copy.tradeBlockIds;
      return copy;
    }
    return { ...t, tradeBlockIds: unique };
  });
}

/**
 * Adds or removes one rosters player from a team's trade block. A player who
 * is not on that team (or a team that does not exist) leaves the teams list
 * unchanged.
 */
export function toggleTradeBlockPlayer(
  teams: Team[],
  players: Player[],
  teamId: string,
  playerId: string
): Team[] {
  const team = teams.find((t) => t.id === teamId);
  if (!team) return teams;
  const owner = players.find((p) => p.id === playerId);
  if (!owner || owner.teamId !== teamId) return teams;
  const current = tradeBlockPlayerIds(teams, players, teamId);
  const next = current.includes(playerId)
    ? current.filter((id) => id !== playerId)
    : [...current, playerId];
  return setTradeBlockPlayers(teams, players, teamId, next);
}
