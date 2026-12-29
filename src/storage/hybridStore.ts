/**
 * Public storage facade. The implementation is split into focused modules:
 *  - localStore.ts    local snapshot, split side keys, prefs, reset
 *  - boxScoreStore.ts per-game box scores + index
 *  - leagueFactory.ts snapshot shell / roster dealing builders
 *  - snapshotDiff.ts  pure reference-equality diff helpers
 *  - cloudSync.ts     server time, CAS push, conflict pull, catch-up
 * Existing imports from `hybridStore` keep working through these re-exports.
 */
export { CURRENT_SCHEMA_VERSION } from './migrations';

export {
  SNAPSHOT_SIZE_WARN_BYTES,
  loadLocalSnapshot,
  saveLocalSnapshot,
  getOrCreatePlayerId,
  clearLocalData,
  setUnsyncedCloudFlag,
  getUnsyncedCloudFlag,
  setPendingLeagueCreation,
  getPendingLeagueCreation,
  clearPendingLeagueCreation,
  invalidateLocalCaches,
} from './localStore';
export type {
  LoadLocalSnapshotResult,
  SaveSnapshotResult,
  PendingLeagueCreation,
} from './localStore';

export {
  MAX_STORED_BOX_SCORES,
  listStoredBoxScoreIds,
  loadLocalBoxScore,
  saveLocalBoxScores,
  clearLocalBoxScores,
} from './boxScoreStore';

export { onlyLocalPrefsDiffer } from './snapshotDiff';

export { getActiveStorageNamespace, setActiveStorageNamespace, MAIN_STORAGE_NS } from './namespace';
export {
  MAIN_SLOT_ID,
  MP_SLOT_ID,
  LOCAL_SLOT_IDS,
  MAX_LOCAL_LEAGUES,
  nsForSlot,
  loadSlotIndex,
  setActiveSlot,
  nextFreeLocalSlot,
  isSlotOccupied,
  recordLeagueSlotMeta,
  deleteLeagueSlotData,
  moveLeagueNamespace,
  isLeagueScopedKey,
} from './leagueSlots';
export type { LeagueSlotInfo, LeagueSlotIndex, SlotKind } from './leagueSlots';

export {
  applyDayOneTeamSetup,
  createLeagueShellSnapshot,
  dealLeagueSnapshot,
  createFreshLeagueSnapshot,
  makeTempLeagueId,
} from './leagueFactory';

export {
  fetchLeagueRev,
  fetchServerTime,
  pushSnapshotToCloud,
  forcePushSnapshotToCloud,
  pullLeagueFromCloud,
  checkAndAdvanceServerDays,
  subscribeLeagueUpdates,
  createLeagueInCloud,
  joinLeagueInCloud,
  joinSavedLeague,
  ensureLeagueMembership,
  listLeagueMembers,
  setLeaguePasswordInCloud,
  removeLeagueMemberInCloud,
  unbanLeagueMemberInCloud,
  releaseLeagueTeamInCloud,
  promoteLeagueMemberInCloud,
} from './cloudSync';
export type {
  CloudWriteResult,
  CloudPullResult,
  CreateCloudLeagueResult,
  JoinCloudLeagueResult,
  MembershipResult,
  MembershipFailureCode,
  LeagueMemberInfo,
  LeagueAdminActionResult,
} from './cloudSync';
export {
  fetchSharedBoxScores,
  fetchSharedBoxScoreIds,
  fetchLeagueBoxScore,
  pushSharedBoxScores,
} from './cloudBoxScores';
export type { ServerTimeResult } from './cloudSync';

export type SyncMode = 'cloud' | 'local';
