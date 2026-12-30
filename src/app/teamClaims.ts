import type { Team } from '../engine/types';

export const EMPTY_IDS: string[] = [];

/** Claims a team for this GM; old owner's alerts token and draft watchlist are cleared. */
export function claimTeamForGm(team: Team, gmId: string): Team {
  if (team.ownerUserId === gmId) return team;
  return { ...releaseTeamClaim(team), ownerUserId: gmId };
}

/** Releases a GM's claim and clears private data tied to the old device/owner. */
export function releaseTeamClaim(team: Team): Team {
  const released: Team = { ...team, ownerUserId: null };
  delete released.draftPushToken;
  delete released.draftWatchlistIds;
  return released;
}
