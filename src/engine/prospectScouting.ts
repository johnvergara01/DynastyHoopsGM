import type { LeagueSnapshot, Player, PlayerRatings } from './types';

/** Stable scouting error shrinks as a prospect is observed. */
export function scoutedRatings(player: Player, confidence = 0.4): PlayerRatings {
  const uncertainty = Math.max(0, Math.min(1, 1 - confidence));
  const ratings = { ...player.ratings };
  for (const key of Object.keys(ratings) as (keyof PlayerRatings)[]) {
    let hash = 2166136261;
    const seed = player.id + ':' + key;
    for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
    const error = ((hash >>> 0) % 11) - 5;
    ratings[key] = Math.max(35, Math.min(99, ratings[key] + Math.round(error * uncertainty)));
  }
  return ratings;
}

export function prospectCeilingRange(player: Player, confidence = 0.4): string {
  if (confidence >= 1) return String(player.ratings.potential);
  const center = scoutedRatings(player, confidence).potential;
  const radius = Math.max(1, Math.round(5 * (1 - confidence)));
  return `${Math.max(35, center - radius)}–${Math.min(99, center + radius)}`;
}

/** One observation per seven game days, plus an offseason observation window. */
export function scoutingWindow(snapshot: LeagueSnapshot): number {
  return snapshot.league.seasonYear * 100 + (snapshot.offseason ? 99 : Math.floor(snapshot.league.currentGameDay / 7));
}

export function scoutingConfidence(snapshot: LeagueSnapshot, id: string): number {
  return Math.min(0.9, 0.4 + (snapshot.prospectScouting?.[id]?.visits ?? 0) * 0.15);
}

export function observeProspect(snapshot: LeagueSnapshot, id: string): LeagueSnapshot {
  const prospects = [...(snapshot.draftPreview?.prospects ?? []), ...(snapshot.offseason?.prospects ?? [])];
  if (!prospects.some((p) => p.id === id && !p.teamId)) return snapshot;
  const previous = snapshot.prospectScouting?.[id];
  const window = scoutingWindow(snapshot);
  if (previous?.lastWindow === window || (previous?.visits ?? 0) >= 4) return snapshot;
  return { ...snapshot, prospectScouting: {
    ...snapshot.prospectScouting, [id]: { visits: (previous?.visits ?? 0) + 1, lastWindow: window },
  } };
}

export function canScoutProspect(snapshot: LeagueSnapshot, id: string): boolean {
  const record = snapshot.prospectScouting?.[id];
  return (record?.visits ?? 0) < 4 && record?.lastWindow !== scoutingWindow(snapshot);
}
