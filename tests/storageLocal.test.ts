/// <reference types="node" />
/**
 * Local storage tests for hybridStore with an in-memory AsyncStorage fake:
 *  - save -> load round trip, split-key envelopes and validation
 *  - prefs-only and cloudRev-only fast paths (main snapshot untouched)
 *  - legacy inline save fallback, old side-key formats and rewrite
 *  - needsResave and damaged-side-key warnings
 *  - clear/reset, malformed prefs and save-failure reporting
 *  - onlyLocalPrefsDiffer covers every snapshot field
 */
import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  clearLocalData,
  listStoredBoxScoreIds,
  loadLocalSnapshot,
  onlyLocalPrefsDiffer,
  saveLocalBoxScores,
  saveLocalSnapshot,
} from '../src/storage/hybridStore';
import { MAX_LOCAL_BOX_SCORE_CHARS } from '../src/storage/boxScoreStore';
import { CURRENT_SCHEMA_VERSION } from '../src/storage/migrations';
import type {
  LeagueSnapshot,
  ScheduledGame,
  SeasonHistoryEntry,
} from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

const SNAPSHOT_KEY = 'dynastyhoopsgm:snapshot:v1';
const SCHEDULE_KEY = 'dynastyhoopsgm:schedule:v1';
const SCHEDULE_BACKUP_KEY = 'dynastyhoopsgm:schedule:corrupt-backup';
const DRAFT_PREVIEW_KEY = 'dynastyhoopsgm:draftpreview:v1';
const PREFS_KEY = 'dynastyhoopsgm:prefs:v1';
const CLOUD_REV_KEY = 'dynastyhoopsgm:cloudrev:v1';
const HISTORY_INDEX_KEY = 'dynastyhoopsgm:history:index';
const HISTORY_PREFIX = 'dynastyhoopsgm:history:';

/** In-memory AsyncStorage replacement (the native module is unavailable under Node). */
const memory = new Map<string, string>();
const fakeStorage = {
  getItem: async (key: string): Promise<string | null> => memory.get(key) ?? null,
  setItem: async (key: string, value: string): Promise<void> => {
    memory.set(key, value);
  },
  removeItem: async (key: string): Promise<void> => {
    memory.delete(key);
  },
  multiGet: async (keys: readonly string[]): Promise<[string, string | null][]> =>
    keys.map((key) => [key, memory.get(key) ?? null]),
  multiSet: async (pairs: readonly (readonly [string, string])[]): Promise<void> => {
    for (const [key, value] of pairs) memory.set(key, value);
  },
  multiRemove: async (keys: readonly string[]): Promise<void> => {
    for (const key of keys) memory.delete(key);
  },
  getAllKeys: async (): Promise<string[]> => Array.from(memory.keys()),
};
Object.assign(AsyncStorage as unknown as Record<string, unknown>, fakeStorage);

const historyEntry: SeasonHistoryEntry = {
  seasonYear: 2025,
  championTeamId: 'T1',
  championName: 'T1 Club',
  runnerUpName: 'T2 Club',
  finalsScore: '4-2',
  mvpPlayerId: 'p1',
  mvpName: 'p1 Tester',
  mvpStatsLine: '30.1 PPG, 8.0 APG',
  userRecord: '50-32',
};

const schedule: ScheduledGame[] = [
  {
    id: 'g-2026-1-1',
    gameDay: 1,
    homeTeamId: 'T1',
    awayTeamId: 'T2',
    played: false,
  },
  {
    id: 'g-2026-1-2',
    gameDay: 1,
    homeTeamId: 'T2',
    awayTeamId: 'T1',
    played: false,
  },
];

function makeTestSnapshot(): LeagueSnapshot {
  const teams = [makeTeam('T1'), makeTeam('T2')];
  const players = [
    makePlayer({ id: 'p1', teamId: 'T1', ovr: 80, salaryM: 20 }),
    makePlayer({ id: 'p2', teamId: 'T2', ovr: 76, salaryM: 12 }),
  ];
  const base = makeSnapshotShell(teams, players, {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    schedule,
    draftPreview: {
      draftYear: 2027,
      prospects: [makePlayer({ id: 'prospect-1', teamId: null, ovr: 70, pot: 86 })],
    },
    history: [historyEntry],
    watchlistIds: ['p1'],
    newsSeenKey: 'news-1',
  });
  return { ...base, cloudRev: 5 };
}

function keysWithPrefix(prefix: string): string[] {
  return [...memory.keys()].filter((key) => key.startsWith(prefix));
}

async function loadSnapshot(): Promise<LeagueSnapshot | null> {
  return (await loadLocalSnapshot()).snapshot;
}

beforeEach(async () => {
  memory.clear();
  await clearLocalData();
});

afterEach(async () => {
  Object.assign(AsyncStorage as unknown as Record<string, unknown>, fakeStorage);
  await clearLocalData();
  memory.clear();
});

test('save -> load round trip splits schedule, draft preview, history, prefs and cloudRev into envelopes', async () => {
  const snapshot = makeTestSnapshot();
  const saved = await saveLocalSnapshot(snapshot);
  assert.equal(saved.ok, true);
  assert.ok(saved.bytes > 0);

  // Side keys exist and history is indexed.
  assert.ok(memory.get(SCHEDULE_KEY), 'schedule side key written');
  assert.ok(memory.get(DRAFT_PREVIEW_KEY), 'draft preview side key written');
  assert.ok(memory.get(PREFS_KEY), 'prefs side key written');
  assert.ok(memory.get(CLOUD_REV_KEY), 'cloud rev side key written');
  assert.ok(memory.get(HISTORY_INDEX_KEY), 'history index written');
  assert.deepEqual(
    keysWithPrefix(HISTORY_PREFIX).filter((k) => k !== HISTORY_INDEX_KEY),
    [`${HISTORY_PREFIX}2025`]
  );

  // Schedule and draft preview use validated envelopes.
  const scheduleEnv = JSON.parse(memory.get(SCHEDULE_KEY) as string) as Record<string, unknown>;
  assert.equal(scheduleEnv.leagueId, snapshot.league.id);
  assert.equal(scheduleEnv.seasonYear, snapshot.league.seasonYear);
  assert.deepEqual(scheduleEnv.schedule, snapshot.schedule);
  const draftEnv = JSON.parse(memory.get(DRAFT_PREVIEW_KEY) as string) as Record<string, unknown>;
  assert.equal(draftEnv.leagueId, snapshot.league.id);
  assert.equal(draftEnv.draftYear, snapshot.draftPreview?.draftYear);
  assert.deepEqual(draftEnv.draftPreview, snapshot.draftPreview);
  const revEnv = JSON.parse(memory.get(CLOUD_REV_KEY) as string) as Record<string, unknown>;
  assert.deepEqual(revEnv, { leagueId: snapshot.league.id, cloudRev: 5 });

  // The main entry excludes the split-heavy fields.
  const main = JSON.parse(memory.get(SNAPSHOT_KEY) as string) as Record<string, unknown>;
  assert.equal(main.schedule, undefined);
  assert.equal(main.draftPreview, undefined);
  assert.equal(main.history, undefined);
  assert.deepEqual(main.watchlistIds, ['p1']);

  const loaded = await loadLocalSnapshot();
  assert.deepEqual(loaded.snapshot, snapshot);
  assert.equal(loaded.needsResave, undefined);
  assert.equal(loaded.warning, undefined);
});

test('prefs-only saves do not rewrite the main snapshot or schedule keys', async () => {
  const snapshot = makeTestSnapshot();
  await saveLocalSnapshot(snapshot);
  const mainBefore = memory.get(SNAPSHOT_KEY);
  const scheduleBefore = memory.get(SCHEDULE_KEY);
  const prefsBefore = memory.get(PREFS_KEY);
  assert.ok(mainBefore && scheduleBefore && prefsBefore);

  // Watchlist toggle: reference-equal snapshot except watchlistIds.
  const watchlisted: LeagueSnapshot = { ...snapshot, watchlistIds: ['p2', 'p9'] };
  const res1 = await saveLocalSnapshot(watchlisted);
  assert.equal(res1.ok, true);
  assert.equal(memory.get(SNAPSHOT_KEY), mainBefore, 'main snapshot untouched');
  assert.equal(memory.get(SCHEDULE_KEY), scheduleBefore, 'schedule untouched');
  assert.notEqual(memory.get(PREFS_KEY), prefsBefore, 'prefs updated');
  assert.ok(res1.bytes < 300, 'prefs save reports only the tiny prefs entry');

  const loaded1 = await loadSnapshot();
  assert.deepEqual(loaded1?.watchlistIds, ['p2', 'p9']);
  assert.equal(loaded1?.newsSeenKey, 'news-1');

  // News marker toggle on top of the new snapshot.
  const readMarker: LeagueSnapshot = { ...watchlisted, newsSeenKey: 'news-2' };
  const res2 = await saveLocalSnapshot(readMarker);
  assert.equal(res2.ok, true);
  assert.equal(memory.get(SNAPSHOT_KEY), mainBefore, 'main snapshot still untouched');
  const loaded2 = await loadSnapshot();
  assert.equal(loaded2?.newsSeenKey, 'news-2');
  assert.deepEqual(loaded2?.watchlistIds, ['p2', 'p9']);

  // A real data change (new schedule array) takes the full path and rewrites the side key.
  const nextSchedule: ScheduledGame[] = [
    ...schedule,
    {
      id: 'g-2026-2-1',
      gameDay: 2,
      homeTeamId: 'T1',
      awayTeamId: 'T2',
      played: false,
    },
  ];
  const rescheduled: LeagueSnapshot = { ...readMarker, schedule: nextSchedule };
  const res3 = await saveLocalSnapshot(rescheduled);
  assert.equal(res3.ok, true);
  assert.notEqual(memory.get(SCHEDULE_KEY), scheduleBefore, 'schedule key rewritten');
  const loaded3 = await loadSnapshot();
  assert.deepEqual(loaded3, rescheduled);
});

test('cloudRev-only and combined prefs/cloudRev saves write only the tiny side keys', async () => {
  const snapshot = makeTestSnapshot();
  await saveLocalSnapshot(snapshot);
  const mainBefore = memory.get(SNAPSHOT_KEY);
  const scheduleBefore = memory.get(SCHEDULE_KEY);
  const draftBefore = memory.get(DRAFT_PREVIEW_KEY);
  const prefsBefore = memory.get(PREFS_KEY);
  const revBefore = memory.get(CLOUD_REV_KEY);
  assert.ok(mainBefore && scheduleBefore && draftBefore && prefsBefore && revBefore);

  const synced: LeagueSnapshot = { ...snapshot, cloudRev: 9 };
  const res = await saveLocalSnapshot(synced);
  assert.equal(res.ok, true);
  assert.ok(res.bytes < 200, 'cloudRev-only save is tiny');
  assert.equal(memory.get(SNAPSHOT_KEY), mainBefore, 'main untouched');
  assert.equal(memory.get(SCHEDULE_KEY), scheduleBefore, 'schedule untouched');
  assert.equal(memory.get(DRAFT_PREVIEW_KEY), draftBefore, 'draft preview untouched');
  assert.equal(memory.get(PREFS_KEY), prefsBefore, 'prefs untouched');
  assert.notEqual(memory.get(CLOUD_REV_KEY), revBefore, 'cloudRev key updated');
  assert.equal((await loadSnapshot())?.cloudRev, 9);

  // Both prefs and cloudRev in one change.
  const both: LeagueSnapshot = { ...synced, cloudRev: 10, watchlistIds: ['p2'] };
  const res2 = await saveLocalSnapshot(both);
  assert.equal(res2.ok, true);
  assert.equal(memory.get(SNAPSHOT_KEY), mainBefore, 'main still untouched');
  assert.notEqual(memory.get(PREFS_KEY), prefsBefore);
  assert.deepEqual((await loadSnapshot())?.watchlistIds, ['p2']);
  assert.equal((await loadSnapshot())?.cloudRev, 10);
});

test('legacy inline save loads with needsResave and rewrites into envelope side keys', async () => {
  const snapshot = makeTestSnapshot();
  // Legacy layout: everything inline in the main key, no side keys.
  memory.set(SNAPSHOT_KEY, JSON.stringify(snapshot));
  assert.equal(memory.get(SCHEDULE_KEY), undefined);
  assert.equal(memory.get(DRAFT_PREVIEW_KEY), undefined);
  assert.equal(memory.get(PREFS_KEY), undefined);

  const loaded = await loadLocalSnapshot();
  assert.deepEqual(loaded.snapshot, snapshot);
  assert.equal(loaded.needsResave, true);
  assert.equal(loaded.warning, undefined);

  // First save of the loaded snapshot writes the side keys and keeps all data.
  const saved = await saveLocalSnapshot(loaded.snapshot as LeagueSnapshot);
  assert.equal(saved.ok, true);
  assert.ok(memory.get(SCHEDULE_KEY), 'schedule moved to side key');
  assert.ok(memory.get(DRAFT_PREVIEW_KEY), 'draft preview moved to side key');
  assert.ok(memory.get(PREFS_KEY), 'prefs moved to side key');
  assert.ok(memory.get(CLOUD_REV_KEY), 'cloud rev moved to side key');
  const main = JSON.parse(memory.get(SNAPSHOT_KEY) as string) as Record<string, unknown>;
  assert.equal(main.schedule, undefined);
  assert.equal(main.draftPreview, undefined);
  assert.equal(main.history, undefined);

  const reloaded = await loadLocalSnapshot();
  assert.deepEqual(reloaded.snapshot, snapshot);
  assert.equal(reloaded.needsResave, undefined);
});

test('old raw side-key formats are accepted and marked for envelope rewrite', async () => {
  const snapshot = makeTestSnapshot();
  await saveLocalSnapshot(snapshot);
  // Simulate the previous raw-array / raw-object format.
  memory.set(SCHEDULE_KEY, JSON.stringify(snapshot.schedule));
  memory.set(DRAFT_PREVIEW_KEY, JSON.stringify(snapshot.draftPreview));

  const loaded = await loadLocalSnapshot();
  assert.deepEqual(loaded.snapshot, snapshot);
  assert.equal(loaded.needsResave, true);
  assert.equal(loaded.warning, undefined);

  await saveLocalSnapshot(loaded.snapshot as LeagueSnapshot);
  const scheduleEnv = JSON.parse(memory.get(SCHEDULE_KEY) as string) as Record<string, unknown>;
  assert.equal(scheduleEnv.leagueId, snapshot.league.id);
  assert.deepEqual(scheduleEnv.schedule, snapshot.schedule);
  assert.equal(loaded.warning, undefined);
  assert.deepEqual((await loadSnapshot())?.schedule, snapshot.schedule);
});

test('old schemaVersion alone sets needsResave', async () => {
  const snapshot = makeTestSnapshot();
  await saveLocalSnapshot(snapshot);
  const main = JSON.parse(memory.get(SNAPSHOT_KEY) as string) as LeagueSnapshot;
  main.schemaVersion = CURRENT_SCHEMA_VERSION - 1;
  memory.set(SNAPSHOT_KEY, JSON.stringify(main));

  const loaded = await loadLocalSnapshot();
  assert.ok(loaded.snapshot);
  assert.equal(loaded.needsResave, true);
});

test('clearLocalData removes all keys and resets caches for the next save', async () => {
  const snapshot = makeTestSnapshot();
  await saveLocalSnapshot(snapshot);
  memory.set('dynastyhoopsgm:box:g1', '{"fake":true}');
  memory.set('dynastyhoopsgm:box:index', '["g1"]');
  memory.set('dynastyhoopsgm:boxscores:v1', '{}');

  await clearLocalData();
  assert.deepEqual([...memory.keys()], []);

  assert.equal(await loadSnapshot(), null);

  // Saving the same snapshot object after a clear must do a full write again.
  const savedAgain = await saveLocalSnapshot(snapshot);
  assert.equal(savedAgain.ok, true);
  assert.ok(savedAgain.bytes > 0);
  assert.ok(memory.get(SNAPSHOT_KEY));
  assert.ok(memory.get(SCHEDULE_KEY));
  assert.ok(memory.get(CLOUD_REV_KEY));
  assert.deepEqual(await loadSnapshot(), snapshot);
});

test('corrupt side keys warn and fall back safely without losing main data', async () => {
  const snapshot = makeTestSnapshot();
  await saveLocalSnapshot(snapshot);
  memory.set(SCHEDULE_KEY, '{not json');
  memory.set(DRAFT_PREVIEW_KEY, '{not json');
  memory.set(PREFS_KEY, '{not json');

  const loaded = await loadLocalSnapshot();
  assert.ok(loaded.snapshot, 'snapshot still loads');
  assert.equal(loaded.snapshot?.league.id, snapshot.league.id);
  assert.deepEqual(loaded.snapshot?.teams, snapshot.teams);
  assert.deepEqual(loaded.snapshot?.players, snapshot.players);
  // Prefs fall back to the values stored in the main snapshot.
  assert.deepEqual(loaded.snapshot?.watchlistIds, ['p1']);
  assert.equal(loaded.snapshot?.newsSeenKey, 'news-1');
  // Schedule and draft preview have no inline fallback in the new layout.
  assert.deepEqual(loaded.snapshot?.schedule, []);
  assert.equal(loaded.snapshot?.draftPreview, null);
  assert.equal(loaded.needsResave, true);
  assert.match(loaded.warning ?? '', /schedule/i);
  assert.match(loaded.warning ?? '', /draft preview/i);
  // The unreadable schedule is kept aside for recovery, and reset clears it.
  assert.match(loaded.warning ?? '', /kept for recovery/i);
  assert.equal(memory.get(SCHEDULE_BACKUP_KEY), '{not json');
  await clearLocalData();
  assert.equal(memory.get(SCHEDULE_BACKUP_KEY), undefined);
});

test('side-key envelope with a different leagueId or season is rejected with a warning', async () => {
  const snapshot = makeTestSnapshot();
  await saveLocalSnapshot(snapshot);
  memory.set(
    SCHEDULE_KEY,
    JSON.stringify({ leagueId: 'other-league', seasonYear: 2026, schedule: [] })
  );
  memory.set(
    DRAFT_PREVIEW_KEY,
    JSON.stringify({ leagueId: snapshot.league.id, draftYear: 1999, draftPreview: null })
  );

  const loaded = await loadLocalSnapshot();
  assert.ok(loaded.snapshot);
  assert.deepEqual(loaded.snapshot?.schedule, []);
  assert.equal(loaded.snapshot?.draftPreview, null);
  assert.match(loaded.warning ?? '', /schedule/i);
  assert.equal(loaded.snapshot?.league.id, snapshot.league.id);
  assert.deepEqual(loaded.snapshot?.players, snapshot.players);
});

test('malformed prefs values are ignored and main snapshot prefs are kept', async () => {
  const snapshot = makeTestSnapshot();
  await saveLocalSnapshot(snapshot);
  memory.set(
    PREFS_KEY,
    JSON.stringify({ leagueId: snapshot.league.id, watchlistIds: 'p1', newsSeenKey: 123 })
  );
  const loaded1 = await loadSnapshot();
  assert.deepEqual(loaded1?.watchlistIds, ['p1']);
  assert.equal(loaded1?.newsSeenKey, 'news-1');

  memory.set(
    PREFS_KEY,
    JSON.stringify({ leagueId: snapshot.league.id, watchlistIds: ['p2', 5], newsSeenKey: null })
  );
  const loaded2 = await loadSnapshot();
  assert.deepEqual(loaded2?.watchlistIds, ['p1'], 'non-string list ignored');
  assert.equal(loaded2?.newsSeenKey, undefined, 'null marker is valid');
});

test('save failures are reported and leave caches retryable', async () => {
  const snapshot = makeTestSnapshot();
  await saveLocalSnapshot(snapshot);
  const mainBefore = memory.get(SNAPSHOT_KEY);

  const originalMultiSet = AsyncStorage.multiSet;
  Object.assign(AsyncStorage as unknown as Record<string, unknown>, {
    multiSet: async (): Promise<void> => {
      throw new Error('disk full');
    },
  });
  try {
    // Fast path (prefs only).
    const prefsFail = await saveLocalSnapshot({ ...snapshot, watchlistIds: ['p2'] });
    assert.equal(prefsFail.ok, false);
    assert.match(prefsFail.error ?? '', /disk full/);

    // Full path (new players array reference).
    const fullFail = await saveLocalSnapshot({ ...snapshot, players: [...snapshot.players] });
    assert.equal(fullFail.ok, false);
    assert.match(fullFail.error ?? '', /disk full/);
  } finally {
    Object.assign(AsyncStorage as unknown as Record<string, unknown>, {
      multiSet: originalMultiSet,
    });
  }

  // Nothing was written by the failed saves, and a retry succeeds.
  assert.equal(memory.get(SNAPSHOT_KEY), mainBefore);
  const retry = await saveLocalSnapshot({ ...snapshot, watchlistIds: ['p2'] });
  assert.equal(retry.ok, true);
  assert.deepEqual((await loadSnapshot())?.watchlistIds, ['p2']);
});

test('shared box scores persist in chunked side keys, not the main snapshot row', async () => {
  const snapshot = makeTestSnapshot();
  // Play-by-play large enough to span multiple 400KB chunks.
  const playByPlay = Array.from(
    { length: 8000 },
    (_, i) => `Play ${i} ${'x'.repeat(60)}`
  );
  const sharedBoxScores = {
    'g-1': {
      homeTeamId: 'T1',
      awayTeamId: 'T2',
      homeScore: 101,
      awayScore: 99,
      possessions: 100,
      boxScores: {},
      playByPlay,
    },
  };
  const saved = await saveLocalSnapshot({ ...snapshot, sharedBoxScores });
  assert.equal(saved.ok, true);

  // The main snapshot row must not carry the multi-MB payload.
  const mainRaw = memory.get(SNAPSHOT_KEY);
  assert.ok(mainRaw);
  assert.equal(mainRaw!.includes('playByPlay'), false);

  const chunkKeys = keysWithPrefix('dynastyhoopsgm:sharedbox:v1:');
  assert.ok(chunkKeys.length >= 2, `expected multiple chunks, got ${chunkKeys.length}`);

  const loaded = await loadSnapshot();
  assert.deepEqual(loaded?.sharedBoxScores, sharedBoxScores);
});

test('onlyLocalPrefsDiffer rejects every non-pref snapshot field change', () => {
  const base = makeTestSnapshot();
  const full: LeagueSnapshot = {
    ...base,
    news: [],
    futurePicks: [],
    lotteryHistory: [],
    hallOfFame: [],
    playoffs: {} as LeagueSnapshot['playoffs'],
    offseason: {} as LeagueSnapshot['offseason'],
    pendingTradeOffer: {} as LeagueSnapshot['pendingTradeOffer'],
    waivers: [],
    seasonGoals: [],
  };

  // Only personal prefs return true.
  assert.equal(onlyLocalPrefsDiffer(full, { ...full, watchlistIds: ['p2'] }), true);
  assert.equal(onlyLocalPrefsDiffer(full, { ...full, newsSeenKey: 'news-9' }), true);
  assert.equal(
    onlyLocalPrefsDiffer(full, { ...full, watchlistIds: [], newsSeenKey: undefined }),
    true
  );

  const variants: [string, LeagueSnapshot][] = [
    ['league.id', { ...full, league: { ...full.league, id: 'other' } }],
    ['league.name', { ...full, league: { ...full.league, name: 'Other' } }],
    ['league.seasonYear', { ...full, league: { ...full.league, seasonYear: 2030 } }],
    ['league.currentGameDay', { ...full, league: { ...full.league, currentGameDay: 2 } }],
    ['league.nextSimTimestamp', { ...full, league: { ...full.league, nextSimTimestamp: 'x' } }],
    ['league.simIntervalHours', { ...full, league: { ...full.league, simIntervalHours: 12 } }],
    ['league.salaryCap', { ...full, league: { ...full.league, salaryCap: 1 } }],
    ['league.draftTimerMinutes', { ...full, league: { ...full.league, draftTimerMinutes: 9 } }],
    ['league.inactivitySeasons', { ...full, league: { ...full.league, inactivitySeasons: 3 } }],
    ['league.serverManagedClock', { ...full, league: { ...full.league, serverManagedClock: true } }],
    ['league.clockPausedAt', { ...full, league: { ...full.league, clockPausedAt: '2027-01-01T00:00:00.000Z' } }],
    ['league.idlePausedAt', { ...full, league: { ...full.league, idlePausedAt: '2027-01-01T00:00:00.000Z' } }],
    ['league.commissionerUserId', { ...full, league: { ...full.league, commissionerUserId: 'u-1' } }],
    [
      'league.clockCommand',
      {
        ...full,
        league: {
          ...full.league,
          clockCommand: {
            action: 'pause',
            requestedAt: '2027-01-01T00:00:00.000Z',
            requestedBy: 'u-1',
          },
        },
      },
    ],
    ['league.multiplayer', { ...full, league: { ...full.league, multiplayer: true } }],
    ['userTeamId', { ...full, userTeamId: 'T2' }],
    ['lastSyncedAt', { ...full, lastSyncedAt: 'later' }],
    ['cloudRev', { ...full, cloudRev: 6 }],
    ['schemaVersion', { ...full, schemaVersion: CURRENT_SCHEMA_VERSION + 1 }],
    ['teams', { ...full, teams: [...full.teams] }],
    ['players', { ...full, players: [...full.players] }],
    ['schedule', { ...full, schedule: [...full.schedule] }],
    ['news', { ...full, news: [] }],
    ['futurePicks', { ...full, futurePicks: [] }],
    ['lotteryHistory', { ...full, lotteryHistory: [] }],
    ['history', { ...full, history: [] }],
    ['hallOfFame', { ...full, hallOfFame: [] }],
    ['waivers', { ...full, waivers: [] }],
    ['seasonGoals', { ...full, seasonGoals: [] }],
    ['playoffs', { ...full, playoffs: { ...full.playoffs } as LeagueSnapshot['playoffs'] }],
    ['offseason', { ...full, offseason: { ...full.offseason } as LeagueSnapshot['offseason'] }],
    [
      'pendingTradeOffer',
      { ...full, pendingTradeOffer: { ...full.pendingTradeOffer } as LeagueSnapshot['pendingTradeOffer'] },
    ],
    ['pendingTradeOffers', { ...full, pendingTradeOffers: [] }],
    ['pendingCpuTrades', { ...full, pendingCpuTrades: [] }],
    ['pendingUserTrades', { ...full, pendingUserTrades: [] }],
    ['pendingThreeTeamTrades', { ...full, pendingThreeTeamTrades: [] }],
    ['leagueAlerts', { ...full, leagueAlerts: [] }],
    ['prospectScouting', { ...full, prospectScouting: {} }],
    ['tradeHistory', { ...full, tradeHistory: [] }],
    ['draftPreview', { ...full, draftPreview: { ...full.draftPreview! } }],
    ['sharedBoxScores', { ...full, sharedBoxScores: {} }],
  ];
  for (const [label, variant] of variants) {
    assert.equal(onlyLocalPrefsDiffer(full, variant), false, `${label} change must not be prefs-only`);
  }
});

test('box score store enforces the character budget and drops the oldest games', async () => {
  const boxes: Record<string, { blob: string }> = {};
  for (let i = 0; i < 60; i++) boxes[`g-${i}`] = { blob: 'x'.repeat(50_000) };
  const kept = await saveLocalBoxScores(boxes as never);
  assert.ok(kept, 'box scores saved');
  assert.ok(kept!.length < 60, 'old games are trimmed');
  assert.equal(kept![kept!.length - 1], 'g-59', 'newest game is kept');
  assert.equal(memory.get('dynastyhoopsgm:box:g-0'), undefined, 'oldest game row removed');
  const prefix = 'dynastyhoopsgm:box:';
  const chars = kept!.reduce(
    (sum, id) => sum + prefix.length + id.length + (memory.get(prefix + id)?.length ?? 0),
    0
  );
  assert.ok(chars <= MAX_LOCAL_BOX_SCORE_CHARS, `stored ${chars} chars exceeds budget`);
});

test('loading a snapshot trims an oversized box-score store so saves work again', async () => {
  const snapshot = makeTestSnapshot();
  assert.equal((await saveLocalSnapshot(snapshot)).ok, true);
  // Simulate an old save that filled storage with hundreds of box scores.
  const ids: string[] = [];
  for (let i = 0; i < 80; i++) {
    ids.push(`g-${i}`);
    memory.set(`dynastyhoopsgm:box:g-${i}`, JSON.stringify({ blob: 'x'.repeat(55_000) }));
  }
  memory.set('dynastyhoopsgm:box:index', JSON.stringify(ids));

  const loaded = await loadLocalSnapshot();
  assert.ok(loaded.snapshot);
  const stored = await listStoredBoxScoreIds();
  assert.ok(stored.length < ids.length, 'loaded store is trimmed');
  const prefix = 'dynastyhoopsgm:box:';
  const chars = stored.reduce(
    (sum, id) => sum + prefix.length + id.length + (memory.get(prefix + id)?.length ?? 0),
    0
  );
  assert.ok(chars <= MAX_LOCAL_BOX_SCORE_CHARS, `stored ${chars} chars exceeds budget`);
  // The next snapshot save succeeds after the trim.
  const saved = await saveLocalSnapshot({ ...snapshot, newsSeenKey: 'news-2' });
  assert.equal(saved.ok, true);
});
