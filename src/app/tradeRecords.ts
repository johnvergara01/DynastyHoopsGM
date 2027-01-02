import { syncDraftOrderWithPicks } from '../engine/draft';
import type { LeagueSnapshot, TradeHistoryEntry } from '../engine/types';

export type ExecutedTradeData = {
  players: LeagueSnapshot['players'];
  teams: LeagueSnapshot['teams'];
  futurePicks?: LeagueSnapshot['futurePicks'];
};

/**
 * Applies the roster and pick changes of a completed trade to the snapshot.
 * Syncs the draft order when the offseason draft order is already set, and
 * returns the new trade-history entry for the log.
 */
export function applyExecutedTrade(
  snapshot: LeagueSnapshot,
  data: ExecutedTradeData,
  summary: string,
  kind: TradeHistoryEntry['kind'],
  extra?: Partial<LeagueSnapshot>
): { synced: LeagueSnapshot; entry: TradeHistoryEntry } {
  const entry: TradeHistoryEntry = {
    id: `trade-${snapshot.league.seasonYear}-${snapshot.league.currentGameDay}-${Date.now()}`,
    seasonYear: snapshot.league.seasonYear,
    gameDay: snapshot.league.currentGameDay,
    summary,
    kind,
  };
  const synced = syncDraftOrderWithPicks({
    ...snapshot,
    ...extra,
    players: data.players,
    teams: data.teams,
    futurePicks: data.futurePicks,
  });
  return { synced, entry };
}
