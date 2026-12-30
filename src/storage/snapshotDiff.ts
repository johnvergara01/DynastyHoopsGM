/**
 * Pure snapshot-diff helpers (no AsyncStorage import, so React Native-free
 * tests and the app's persist controller can import them under Node).
 */
import type { LeagueSnapshot } from '../engine/types';
import { CURRENT_SCHEMA_VERSION } from './migrations';

const EMPTY_STRING_LIST: readonly unknown[] = [];
const sameRefList = (
  a: readonly unknown[] | null | undefined,
  b: readonly unknown[] | null | undefined
): boolean => (a ?? EMPTY_STRING_LIST) === (b ?? EMPTY_STRING_LIST);

/**
 * True when every league-data field is reference-equal. Cloud rev is optional
 * because the local storage fast path can also isolate a cloudRev-only change.
 */
export function sameSnapshotData(
  prev: LeagueSnapshot,
  next: LeagueSnapshot,
  includeCloudRev: boolean
): boolean {
  return !(
    // Compare the whole league object by reference: every LeagueState field
    // (clock pause/command, draft timer, multi-player flags, idle pause, ...)
    // is league data, so a hand-maintained field list would miss new ones.
    prev.league !== next.league ||
    prev.userTeamId !== next.userTeamId ||
    prev.lastSyncedAt !== next.lastSyncedAt ||
    (includeCloudRev && prev.cloudRev !== next.cloudRev) ||
    (prev.schemaVersion ?? CURRENT_SCHEMA_VERSION) !==
      (next.schemaVersion ?? CURRENT_SCHEMA_VERSION) ||
    prev.teams !== next.teams ||
    prev.players !== next.players ||
    prev.schedule !== next.schedule ||
    !sameRefList(prev.news, next.news) ||
    !sameRefList(prev.futurePicks, next.futurePicks) ||
    !sameRefList(prev.lotteryHistory, next.lotteryHistory) ||
    !sameRefList(prev.history, next.history) ||
    !sameRefList(prev.hallOfFame, next.hallOfFame) ||
    !sameRefList(prev.waivers, next.waivers) ||
    !sameRefList(prev.seasonGoals, next.seasonGoals) ||
    (prev.playoffs ?? null) !== (next.playoffs ?? null) ||
    (prev.offseason ?? null) !== (next.offseason ?? null) ||
    (prev.pendingTradeOffer ?? null) !== (next.pendingTradeOffer ?? null) ||
    !sameRefList(prev.pendingTradeOffers, next.pendingTradeOffers) ||
    !sameRefList(prev.pendingCpuTrades, next.pendingCpuTrades) ||
    !sameRefList(prev.pendingUserTrades, next.pendingUserTrades) ||
    !sameRefList(prev.pendingThreeTeamTrades, next.pendingThreeTeamTrades) ||
    !sameRefList(prev.leagueAlerts, next.leagueAlerts) ||
    (prev.prospectScouting ?? null) !== (next.prospectScouting ?? null) ||
    !sameRefList(prev.tradeHistory, next.tradeHistory) ||
    (prev.draftPreview ?? null) !== (next.draftPreview ?? null) ||
    (prev.sharedBoxScores ?? null) !== (next.sharedBoxScores ?? null)
  );
}

export function prefsDiffer(prev: LeagueSnapshot, next: LeagueSnapshot): boolean {
  return (
    (prev.watchlistIds ?? EMPTY_STRING_LIST) !== (next.watchlistIds ?? EMPTY_STRING_LIST) ||
    (prev.newsSeenKey ?? null) !== (next.newsSeenKey ?? null)
  );
}

/**
 * True when two snapshots carry the same league data and only the small
 * convenience fields (watchlist, news read marker) can differ.
 */
export function onlyLocalPrefsDiffer(prev: LeagueSnapshot, next: LeagueSnapshot): boolean {
  return sameSnapshotData(prev, next, true) && prefsDiffer(prev, next);
}

/** True when only local prefs and/or cloudRev changed (tiny side-key write). */
export function onlyPrefsOrCloudRevDiffer(prev: LeagueSnapshot, next: LeagueSnapshot): boolean {
  return (
    sameSnapshotData(prev, next, false) &&
    (prefsDiffer(prev, next) || prev.cloudRev !== next.cloudRev)
  );
}
