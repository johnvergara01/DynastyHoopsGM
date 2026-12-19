import { LeagueNewsItem } from '../engine/types';

/** Stable identity for a news item (they carry no id). */
export function newsItemKey(n: LeagueNewsItem): string {
  return `${n.seasonYear}|${n.gameDay ?? ''}|${n.text}`;
}

/**
 * Count of news items newer than the seen watermark. News is stored
 * newest-first, so unread items are the leading slice before the item
 * whose key matches `seenKey`. If the watermark fell off the capped list,
 * treat the visible window as unread (capped for display).
 */
export function unreadNewsCount(
  news: LeagueNewsItem[] | undefined,
  seenKey: string | undefined
): number {
  const items = news ?? [];
  if (!seenKey || items.length === 0) return 0;
  const idx = items.findIndex((n) => newsItemKey(n) === seenKey);
  return idx === -1 ? Math.min(items.length, 30) : idx;
}
