import type { FutureDraftPick } from './types';

/**
 * Cache key for a pick's value: protection and swap terms change what the
 * pick is worth, so any value cache must key on all of them plus the pick id.
 * Shared by the two-team and three-team trade models so the key format stays
 * identical everywhere.
 */
export function pickStateKey(fp: FutureDraftPick): string {
  const prot = fp.protection;
  return `${fp.id}|${
    prot ? `${prot.topN ?? ''}:${prot.lottery ? 'L' : ''}:${prot.throughYear}:${prot.fallback}` : ''
  }|${fp.swap?.holderTeamId ?? ''}`;
}
