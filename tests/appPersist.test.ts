/// <reference types="node" />
/**
 * Node integration tests for the App save/cloud controller and startup
 * helpers (no React Native): newest-wins persist queue, Save Failed /
 * Storage Nearly Full alerts, cloud push offline path, Sync Conflict choice
 * (Load Latest / Keep Mine), prefs-only debounced push, and startup warnings.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  alertPersistSaveIssue,
  alertSaveFailed,
  type AlertButtonSpec,
  type AlertOptions,
} from '../src/app/alerts';
import { mergeBoxIds, pruneBoxScores } from '../src/app/boxScores';
import {
  PersistController,
  type PersistControllerDeps,
  type SnapshotUpdate,
} from '../src/app/persistController';
import {
  alertStartupWarning,
  applyStartupState,
  planStartupLoad,
} from '../src/app/startupFlow';
import type { GameSimulationResult } from '../src/engine/simulateGame';
import type { LeagueSnapshot } from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

interface AlertCall {
  title: string;
  message?: string;
  buttons?: AlertButtonSpec[];
  options?: AlertOptions;
}

const fakeBox = (id: string) => ({ gameId: id }) as unknown as GameSimulationResult;

function makeLeague(cloudRev = 3): LeagueSnapshot {
  const teams = [makeTeam('E1'), makeTeam('E2')];
  const players = [
    makePlayer({ id: 'p1', teamId: 'E1', ovr: 80, salaryM: 20 }),
    makePlayer({ id: 'p2', teamId: 'E2', ovr: 76, salaryM: 12 }),
  ];
  return {
    ...makeSnapshotShell(teams, players, {
      futurePicks: [],
      history: [],
      hallOfFame: [],
      news: [],
      newsSeenKey: 'news-1',
      watchlistIds: [],
    }),
    cloudRev,
  };
}

function createHarness(overrides: Partial<PersistControllerDeps> = {}) {
  const alerts: AlertCall[] = [];
  const calls = {
    save: [] as LeagueSnapshot[],
    push: [] as LeagueSnapshot[],
    force: [] as LeagueSnapshot[],
    pull: [] as [string, string][],
    saveBoxes: [] as Record<string, GameSimulationResult>[],
  };
  const timers: { fn: () => void; ms: number; handle: number; cancelled: boolean }[] = [];
  let snapshot: LeagueSnapshot | null = null;
  let boxScores: Record<string, GameSimulationResult> = {};
  let boxScoreIds: ReadonlySet<string> = new Set();
  let offline = false;

  const deps: PersistControllerDeps = {
    isCloudEnabled: () => true,
    maxBoxScores: 3,
    saveLocalSnapshot: async (snap) => {
      calls.save.push(snap);
      return { ok: true };
    },
    pushSnapshotToCloud: async (snap) => {
      calls.push.push(snap);
      return { synced: true, rev: (snap.cloudRev ?? 0) + 1 };
    },
    forcePushSnapshotToCloud: async (snap) => {
      calls.force.push(snap);
      return { synced: true, rev: (snap.cloudRev ?? 0) + 2 };
    },
    pullLeagueFromCloud: async (leagueId, userTeamId) => {
      calls.pull.push([leagueId, userTeamId]);
      return { snapshot: { ...makeLeague(9), userTeamId } };
    },
    saveLocalBoxScores: async (boxes) => {
      calls.saveBoxes.push(boxes);
      return Object.keys(boxes);
    },
    listStoredBoxScoreIds: async () => ['g-1'],
    alert: (title, message, buttons, options) => {
      alerts.push({ title, message, buttons, options });
    },
    onSnapshot: (update: SnapshotUpdate) => {
      snapshot = typeof update === 'function' ? update(snapshot) : update;
    },
    onBoxScores: (boxes) => {
      boxScores = boxes;
    },
    onBoxScoreIds: (ids) => {
      boxScoreIds = ids;
    },
    onOfflineChange: (value) => {
      offline = value;
    },
    setTimeoutFn: (fn, ms) => {
      const entry = { fn, ms, handle: timers.length + 1, cancelled: false };
      timers.push(entry);
      return entry.handle as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeoutFn: (handle) => {
      const entry = timers.find((t) => t.handle === (handle as unknown as number));
      if (entry) entry.cancelled = true;
    },
    localPushDelayMs: 1200,
    warn: () => {},
    ...overrides,
  };

  const controller = new PersistController(deps);
  return {
    controller,
    deps,
    alerts,
    calls,
    timers,
    getSnapshot: () => snapshot,
    getBoxScores: () => boxScores,
    getBoxScoreIds: () => boxScoreIds,
    isOffline: () => offline,
  };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// ---------------------------------------------------------------------------
// Save failure alerts
// ---------------------------------------------------------------------------

test('persist: a local save failure shows Save Failed once per session', async () => {
  const h = createHarness({
    saveLocalSnapshot: async () => ({ ok: false, error: 'disk full' }),
  });

  await h.controller.persist(makeLeague(3));
  assert.equal(h.alerts.length, 1);
  assert.equal(h.alerts[0].title, 'Save Failed');
  assert.match(h.alerts[0].message ?? '', /could not be saved on this device/);
  assert.equal(h.controller.storageAlerted, true);

  // A second failure does not repeat the alert.
  await h.controller.persist({ ...makeLeague(3), watchlistIds: ['p1'] });
  assert.equal(h.alerts.length, 1);
});

test('persist: a storage-size warning shows Storage Nearly Full once', async () => {
  let calls = 0;
  const h = createHarness({
    saveLocalSnapshot: async () => {
      calls += 1;
      return calls === 1
        ? { ok: true, warning: 'Local save size is 1.60MB.' }
        : { ok: true };
    },
  });

  await h.controller.persist(makeLeague(3));
  assert.equal(h.alerts.length, 1);
  assert.equal(h.alerts[0].title, 'Storage Nearly Full');
  assert.match(h.alerts[0].message ?? '', /Free up device space/);

  await h.controller.persist(makeLeague(4));
  assert.equal(h.alerts.length, 1);
});

test('persist: a failed local save after a cloud push shows Save Failed once', async () => {
  let saves = 0;
  const h = createHarness({
    saveLocalSnapshot: async (snap) => {
      saves += 1;
      h.calls.save.push(snap);
      return saves === 1 ? { ok: true } : { ok: false, error: 'disk full' };
    },
  });

  await h.controller.persist(makeLeague(3));
  assert.equal(h.alerts.length, 1);
  assert.equal(h.alerts[0].title, 'Save Failed');
  assert.match(h.alerts[0].message ?? '', /could not be saved on this device/);
  assert.equal(h.controller.storageAlerted, true);
  // The cloud rev is still recorded locally in memory.
  assert.equal(h.controller.cloudRev, 4);
});

test('persist: a single-player league saves locally but never pushes to cloud', async () => {
  const h = createHarness({ isCloudEnabled: () => false });

  await h.controller.persist(makeLeague(3));

  assert.equal(h.calls.save.length, 1);
  assert.equal(h.calls.push.length, 0);
  assert.equal(h.isOffline(), false);
});

test('alerts: alertSaveFailed and alertPersistSaveIssue use the shared copy', () => {
  const seen: AlertCall[] = [];
  const alert = (title: string, message?: string) => seen.push({ title, message });

  alertSaveFailed(alert, 'out of space');
  assert.equal(seen[0].title, 'Save Failed');
  assert.match(seen[0].message ?? '', /^out of space The league is open/);

  alertPersistSaveIssue(alert, { ok: true, warning: 'Almost full.' });
  assert.equal(seen[1].title, 'Storage Nearly Full');
  assert.match(seen[1].message ?? '', /^Almost full\. Free up device space/);
});

// ---------------------------------------------------------------------------
// Newest-wins queue
// ---------------------------------------------------------------------------

test('persist: a newer queued snapshot supersedes the stale one', async () => {
  const h = createHarness();
  const first = makeLeague(3);
  const second: LeagueSnapshot = { ...makeLeague(3), watchlistIds: ['p1'] };

  const p1 = h.controller.persist(first, { 'g-1': fakeBox('g-1') });
  const p2 = h.controller.persist(second);
  await Promise.all([p1, p2]);

  // Stale job skipped its local save and cloud push...
  assert.equal(h.calls.save[0], second);
  assert.equal(h.calls.save.length, 2, 'only the newest job saves (plus the post-push rev save)');
  assert.ok(h.calls.save.every((s) => s.watchlistIds?.[0] === 'p1'));
  assert.equal(h.calls.push.length, 1);
  assert.equal(h.calls.push[0], second);
  // ...but its box scores were still saved (the newest job may carry none).
  assert.equal(h.calls.saveBoxes.length, 1);
  assert.deepEqual(Object.keys(h.calls.saveBoxes[0]), ['g-1']);
  assert.deepEqual([...h.getBoxScoreIds()], ['g-1']);
  assert.deepEqual(h.getSnapshot()?.watchlistIds, ['p1']);
  assert.equal(h.getSnapshot()?.cloudRev, 4);
  assert.deepEqual(h.controller.latest?.watchlistIds, ['p1']);
  assert.equal(h.controller.cloudRev, 4);
});

test('persist: saves box scores with the cap and updates the known ids', async () => {
  const h = createHarness();
  const boxes = {
    'g-1': fakeBox('g-1'),
    'g-2': fakeBox('g-2'),
    'g-3': fakeBox('g-3'),
    'g-4': fakeBox('g-4'),
  };

  await h.controller.persist(makeLeague(3), boxes);

  const saved = h.calls.saveBoxes[0];
  assert.deepEqual(Object.keys(saved), ['g-2', 'g-3', 'g-4']);
  assert.deepEqual([...h.getBoxScoreIds()].sort(), ['g-2', 'g-3', 'g-4']);
});

// ---------------------------------------------------------------------------
// Cloud push / offline path
// ---------------------------------------------------------------------------

test('persist: a failed cloud push sets offline; a later success clears it and records the rev', async () => {
  let pushOk = false;
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return pushOk
        ? { synced: true, rev: (snap.cloudRev ?? 0) + 1 }
        : { synced: false, error: 'offline' };
    },
  });

  const snap = makeLeague(3);
  await h.controller.persist(snap);
  assert.equal(h.isOffline(), true);
  assert.equal(h.alerts.length, 0, 'a plain push failure does not prompt a conflict');
  assert.equal(h.controller.lastSynced, null);

  pushOk = true;
  const next = { ...makeLeague(3), watchlistIds: ['p1'] };
  await h.controller.persist(next);
  assert.equal(h.isOffline(), false);
  assert.equal(h.controller.cloudRev, 4);
  const lastSynced = h.controller.lastSynced as LeagueSnapshot | null;
  assert.equal(lastSynced?.cloudRev, 4);
  assert.equal(h.getSnapshot()?.cloudRev, 4);
});

test('offline retry: retryPendingPush sends the saved change and clears offline', async () => {
  let pushOk = false;
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return pushOk
        ? { synced: true, rev: (snap.cloudRev ?? 0) + 1 }
        : { synced: false, error: 'offline' };
    },
  });

  await h.controller.persist(makeLeague(3));
  assert.equal(h.isOffline(), true);
  assert.equal(h.controller.hasPendingPush(), true);
  assert.equal(await h.controller.retryPendingPush(), false, 'still offline');
  assert.equal(h.calls.push.length, 2);

  pushOk = true;
  assert.equal(await h.controller.retryPendingPush(), true);
  assert.equal(h.isOffline(), false);
  assert.equal(h.controller.hasPendingPush(), false);
  assert.equal(h.controller.cloudRev, 4);
  assert.equal(h.controller.lastSynced?.cloudRev, 4);
  assert.equal(h.getSnapshot()?.cloudRev, 4);
});

test('server-change refresh: applies the pulled row when no local edit is pending', async () => {
  const h = createHarness();
  const local = makeLeague(3);
  h.controller.setLatest(local);
  h.controller.markCloudSynced(local);
  h.controller.setCloudRev(3);

  const applied = await h.controller.refreshFromCloudAfterServerChange();
  assert.equal(h.calls.pull.length, 1);
  assert.deepEqual(h.calls.pull[0], [local.league.id, local.userTeamId]);
  assert.equal(applied?.cloudRev, 9);
  assert.equal(h.controller.cloudRev, 9);
  assert.equal(h.controller.lastSynced?.cloudRev, 9);
  assert.equal(h.getSnapshot()?.cloudRev, 9);
});

test('server-change refresh: keeps a failed pending push instead of dropping it', async () => {
  let pushOk = false;
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return pushOk
        ? { synced: true, rev: (snap.cloudRev ?? 0) + 1 }
        : { synced: false, error: 'offline' };
    },
  });
  const local = makeLeague(3);
  await h.controller.persist(local);
  assert.equal(h.controller.hasPendingPush(), true);
  assert.equal(h.isOffline(), true);

  const blocked = await h.controller.refreshFromCloudAfterServerChange();
  assert.equal(blocked, null);
  assert.equal(h.controller.hasPendingPush(), true, 'pending edit stays queued');
  assert.equal(h.calls.pull.length, 0, 'no pull overwrites the pending local edit');
  assert.equal(h.getSnapshot()?.cloudRev, 3);

  pushOk = true;
  const applied = await h.controller.refreshFromCloudAfterServerChange();
  assert.equal(h.controller.hasPendingPush(), false);
  assert.equal(h.calls.push.length, 3);
  assert.equal(applied?.cloudRev, 9);
  assert.equal(h.getSnapshot()?.cloudRev, 9);
});

test('server-change refresh: waits for a queued persist in its local-save stage and then pulls', async () => {
  let releaseSave: (() => void) | null = null;
  let firstSave = true;
  const h = createHarness({
    saveLocalSnapshot: async (snap) => {
      h.calls.save.push(snap);
      if (firstSave) {
        firstSave = false;
        await new Promise<void>((resolve) => {
          releaseSave = resolve;
        });
      }
      return { ok: true };
    },
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return { synced: true, rev: 4 };
    },
  });
  const local = makeLeague(3);
  const saving = h.controller.persist(local);
  const refreshing = h.controller.refreshFromCloudAfterServerChange();
  await flush();
  assert.equal(h.calls.save.length, 1, 'persist is paused in its local-save stage');
  assert.ok(releaseSave);
  (releaseSave as () => void)();
  await Promise.all([saving, refreshing]);

  assert.equal(h.calls.pull.length, 1, 'the refresh still pulls after the queued persist');
  assert.equal(h.getSnapshot()?.cloudRev, 9);
  assert.equal(h.controller.cloudRev, 9);
});

test('server-change refresh: a local edit queued during the pull wins over the remote apply', async () => {
  let releasePull: (() => void) | null = null;
  const h = createHarness({
    pullLeagueFromCloud: async (leagueId, userTeamId) => {
      h.calls.pull.push([leagueId, userTeamId]);
      await new Promise<void>((resolve) => {
        releasePull = resolve;
      });
      return { snapshot: { ...makeLeague(9), userTeamId } };
    },
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return { synced: true, rev: 10 };
    },
  });
  const local = makeLeague(3);
  h.controller.setLatest(local);
  h.controller.markCloudSynced(local);
  h.controller.setCloudRev(3);

  const refreshing = h.controller.refreshFromCloudAfterServerChange();
  await flush();
  assert.equal(h.calls.pull.length, 1);
  const edited = { ...local, watchlistIds: ['p9'] };
  const saving = h.controller.persist(edited);
  assert.ok(releasePull);
  (releasePull as () => void)();
  await Promise.all([refreshing, saving]);

  assert.equal(h.getSnapshot()?.watchlistIds?.[0], 'p9', 'the local edit is kept');
});

test('offline retry: pending pushes mirror a durable unsynced flag and clear it on sync', async () => {
  let flag: string | null = null;
  let pushOk = false;
  const h = createHarness({
    setUnsyncedFlag: (leagueId) => {
      flag = leagueId;
    },
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return pushOk
        ? { synced: true, rev: (snap.cloudRev ?? 0) + 1 }
        : { synced: false, error: 'offline' };
    },
  });

  await h.controller.persist(makeLeague(3));
  assert.equal(flag, 'test-league');
  assert.equal(h.controller.hasPendingPush(), true);
  pushOk = true;
  assert.equal(await h.controller.retryPendingPush(), true);
  assert.equal(flag, null);
  assert.equal(h.controller.hasPendingPush(), false);

  // A catch-up simulation whose cloud push failed queues the same marker and
  // pushes that snapshot (not an older tracked latest) on retry.
  const catchUpSnap: LeagueSnapshot = { ...makeLeague(4), watchlistIds: ['p7'] };
  h.controller.markPendingPush(catchUpSnap);
  assert.equal(flag, 'test-league');
  const beforeRetry = h.calls.push.length;
  assert.equal(await h.controller.retryPendingPush(), true);
  assert.equal(flag, null);
  assert.equal(h.calls.push[beforeRetry].watchlistIds?.[0], 'p7');
});

test('offline retry: a pending change that now conflicts rebases silently', async () => {
  const remote = makeLeague(9);
  remote.players = remote.players.map((p) =>
    p.id === 'p1' ? { ...p, ratings: { ...p.ratings, overall: 81 } } : p
  );
  let pushes = 0;
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      pushes += 1;
      if (pushes === 1) return { synced: true, rev: 4 };
      if (pushes === 2) return { synced: false, error: 'offline' };
      if (pushes === 3) return { synced: false, conflict: true };
      return { synced: true, rev: (snap.cloudRev ?? 0) + 1 };
    },
    pullLeagueFromCloud: async (leagueId, userTeamId) => ({
      snapshot: { ...remote, userTeamId },
    }),
  });

  await h.controller.persist(makeLeague(3));
  const next: LeagueSnapshot = {
    ...h.controller.latest!,
    teams: h.controller.latest!.teams.map((t) =>
      t.id === 'E1' ? { ...t, startingLineupIds: ['p1'] } : t
    ),
  };
  await h.controller.persist(next);
  assert.equal(h.controller.hasPendingPush(), true);

  assert.equal(await h.controller.retryPendingPush(), true);
  assert.equal(h.alerts.length, 0, 'disjoint changes merge without prompting');
  assert.equal(h.isOffline(), false);
  assert.equal(h.controller.hasPendingPush(), false);
  assert.equal(h.controller.cloudRev, 10);
  const merged = h.calls.push[h.calls.push.length - 1];
  assert.equal(merged.cloudRev, 9);
  assert.equal(
    merged.teams.find((t) => t.id === 'E1')?.startingLineupIds?.[0],
    'p1'
  );
  assert.equal(merged.players.find((p) => p.id === 'p1')?.ratings.overall, 81);
});

test('persist: prefs-only changes use the debounced local-only push', async () => {
  const h = createHarness();
  const snap = makeLeague(3);

  // First save syncs to the cloud (rev 4) and marks the synced snapshot.
  await h.controller.persist(snap);
  assert.equal(h.calls.push.length, 1);
  assert.equal(h.controller.cloudRev, 4);
  assert.equal(h.timers.length, 0);

  // Watchlist toggle: saved locally, pushed only after the debounce timer.
  const watchlisted: LeagueSnapshot = { ...h.controller.latest!, watchlistIds: ['p1'] };
  await h.controller.persist(watchlisted);
  assert.equal(h.calls.push.length, 1, 'no immediate push for a prefs-only change');
  assert.equal(h.timers.length, 1);
  assert.equal(h.timers[0].ms, 1200);

  h.timers[0].fn();
  await flush();
  assert.equal(h.calls.push.length, 2);
  assert.equal(h.calls.push[1].watchlistIds?.[0], 'p1');
  assert.equal(h.controller.cloudRev, 5);
  assert.equal(h.getSnapshot()?.cloudRev, 5);
  assert.equal(h.isOffline(), false);
});

// ---------------------------------------------------------------------------
// Sync Conflict choice
// ---------------------------------------------------------------------------

test('conflict: push conflict shows the Sync Conflict choice with Load Latest / Keep Mine', async () => {
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return { synced: false, conflict: true };
    },
  });

  await h.controller.persist(makeLeague(3));

  assert.equal(h.alerts.length, 1);
  assert.equal(h.alerts[0].title, 'Sync Conflict');
  assert.deepEqual(
    h.alerts[0].buttons?.map((b) => b.text),
    ['Load Latest', 'Keep Mine']
  );
  assert.equal(h.alerts[0].buttons?.[0].style, 'destructive');
  assert.deepEqual(h.alerts[0].options, { cancelable: false });
  assert.equal(h.isOffline(), false);
  assert.equal(h.controller.conflictPromptOpen, true);
  assert.equal(h.controller.hasPendingPush(), true);
});

test('conflict: Load Latest pulls the cloud league and replaces the local snapshot', async () => {
  const pulled = { ...makeLeague(9), watchlistIds: ['p9'] };
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return { synced: false, conflict: true };
    },
    pullLeagueFromCloud: async (leagueId, userTeamId) => {
      h.calls.pull.push([leagueId, userTeamId]);
      return { snapshot: pulled };
    },
  });

  await h.controller.persist(makeLeague(3));
  const loadLatest = h.alerts[0].buttons?.[0].onPress;
  assert.ok(loadLatest);
  await loadLatest();

  assert.deepEqual(h.calls.pull, [['test-league', 'E1']]);
  assert.equal(h.controller.latest, pulled);
  assert.equal(h.controller.lastSynced, pulled);
  assert.equal(h.controller.cloudRev, 9);
  assert.equal(h.getSnapshot(), pulled);
  assert.equal(h.controller.conflictPromptOpen, false);
  assert.equal(h.controller.hasPendingPush(), false);
  await flush();
  assert.deepEqual([...h.getBoxScoreIds()], ['g-1']);
  assert.equal(h.isOffline(), false);
});

test('conflict: Load Latest alerts when the pull fails or the local save fails', async () => {
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return { synced: false, conflict: true };
    },
    pullLeagueFromCloud: async () => ({ error: 'League not found.' }),
  });

  await h.controller.persist(makeLeague(3));
  await h.alerts[0].buttons?.[0].onPress?.();

  assert.equal(h.isOffline(), true);
  const failed = h.alerts.find((a) => a.title === 'Sync Failed');
  assert.ok(failed);
  assert.equal(failed.message, 'League not found.');

  // Pull succeeds but its local cache save failed: Save Failed alert.
  const h2 = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h2.calls.push.push(snap);
      return { synced: false, conflict: true };
    },
    pullLeagueFromCloud: async () => ({
      snapshot: makeLeague(9),
      saveFailed: true,
      saveError: 'out of space',
    }),
  });
  await h2.controller.persist(makeLeague(3));
  await h2.alerts[0].buttons?.[0].onPress?.();
  assert.equal(h2.alerts.length, 2);
  assert.equal(h2.alerts[1].title, 'Save Failed');
  assert.match(h2.alerts[1].message ?? '', /^out of space/);
});

test('conflict: Load Latest failing offline does not queue the discarded change as a push', async () => {
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return { synced: false, conflict: true };
    },
    pullLeagueFromCloud: async () => ({ error: 'Network down' }),
  });

  await h.controller.persist(makeLeague(3));
  assert.equal(h.controller.hasPendingPush(), true);
  await h.alerts[0].buttons?.[0].onPress?.();

  // The user chose to discard the local change: reconnect must pull the
  // newer cloud row, not push the change it discarded.
  assert.equal(h.controller.hasPendingPush(), false);
  assert.equal(h.isOffline(), true);
  const pushesBefore = h.calls.push.length;
  assert.equal(await h.controller.retryPendingPush(), false);
  assert.equal(h.calls.push.length, pushesBefore);
});

test('conflict: Keep Mine force-pushes the newest snapshot and records the new rev', async () => {
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return { synced: false, conflict: true };
    },
    forcePushSnapshotToCloud: async (snap) => {
      h.calls.force.push(snap);
      return { synced: true, rev: 10 };
    },
  });

  const snap = makeLeague(3);
  await h.controller.persist(snap);
  const keepMine = h.alerts[0].buttons?.[1].onPress;
  assert.ok(keepMine);
  await keepMine();

  assert.equal(h.calls.force.length, 1);
  assert.equal(h.calls.force[0].cloudRev, 3);
  assert.equal(h.controller.cloudRev, 10);
  assert.equal(h.controller.lastSynced?.cloudRev, 10);
  assert.equal(h.getSnapshot()?.cloudRev, 10);
  assert.equal(h.calls.save[h.calls.save.length - 1].cloudRev, 10);
  assert.equal(h.isOffline(), false);
});

test('conflict: Keep Mine pushes the newest change if one arrived after the prompt', async () => {
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return h.calls.push.length === 1 ? { synced: false, conflict: true } : { synced: true, rev: 99 };
    },
    forcePushSnapshotToCloud: async (snap) => {
      h.calls.force.push(snap);
      return { synced: true, rev: 11 };
    },
  });

  const snap = makeLeague(3);
  await h.controller.persist(snap);
  const newest: LeagueSnapshot = { ...snap, watchlistIds: ['p2'] };
  await h.controller.persist(newest);

  await h.alerts[0].buttons?.[1].onPress?.();

  assert.equal(h.calls.force.length, 1);
  assert.deepEqual(h.calls.force[0].watchlistIds, ['p2']);
  assert.equal(h.calls.force[0].cloudRev, 3);
});

test('conflict: a failed Keep Mine shows Sync Failed and marks the cloud offline', async () => {
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return { synced: false, conflict: true };
    },
    forcePushSnapshotToCloud: async (snap) => {
      h.calls.force.push(snap);
      return { synced: false, error: 'Network down' };
    },
  });

  await h.controller.persist(makeLeague(3));
  await h.alerts[0].buttons?.[1].onPress?.();

  assert.equal(h.isOffline(), true);
  const failed = h.alerts.find((a) => a.title === 'Sync Failed');
  assert.ok(failed);
  assert.match(failed.message ?? '', /^Network down Your change is saved on this device\./);
  // The failed force push stays queued and retries with force once online.
  assert.equal(h.controller.hasPendingPush(), true);
});

test('offline retry: a failed Keep Mine force-pushes the newest snapshot on retry', async () => {
  let forceOk = false;
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return { synced: false, conflict: true };
    },
    forcePushSnapshotToCloud: async (snap) => {
      h.calls.force.push(snap);
      return forceOk
        ? { synced: true, rev: 12 }
        : { synced: false, error: 'Network down' };
    },
  });

  await h.controller.persist(makeLeague(3));
  await h.alerts[0].buttons?.[1].onPress?.();
  assert.equal(h.controller.hasPendingPush(), true);
  assert.equal(h.controller.conflictPromptOpen, false);

  forceOk = true;
  assert.equal(await h.controller.retryPendingPush(), true);
  assert.equal(h.calls.force.length, 2, 'retry uses force, not a normal CAS push');
  assert.equal(h.controller.hasPendingPush(), false);
  assert.equal(h.controller.cloudRev, 12);
  assert.equal(h.isOffline(), false);
});

test('conflict: speculative pull does not overwrite the local save before Keep Mine', async () => {
  const remote = makeLeague(9);
  remote.league = { ...remote.league, simIntervalHours: 4 };
  let disk = makeLeague(3);
  const cacheFlags: boolean[] = [];
  let pushes = 0;
  const h = createHarness({
    saveLocalSnapshot: async (snap) => {
      disk = snap;
      h.calls.save.push(snap);
      return { ok: true };
    },
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      pushes += 1;
      return pushes === 1 ? { synced: true, rev: 4 } : { synced: false, conflict: true };
    },
    forcePushSnapshotToCloud: async () => ({ synced: false, error: 'Network down' }),
    pullLeagueFromCloud: async (leagueId, userTeamId, cacheLocally = true) => {
      h.calls.pull.push([leagueId, userTeamId]);
      cacheFlags.push(cacheLocally);
      if (cacheLocally) disk = { ...remote, userTeamId };
      return { snapshot: { ...remote, userTeamId } };
    },
  });

  await h.controller.persist(makeLeague(3));
  const next: LeagueSnapshot = {
    ...h.controller.latest!,
    league: { ...h.controller.latest!.league, simIntervalHours: 12 },
  };
  await h.controller.persist(next);
  assert.equal(h.alerts[0].title, 'Sync Conflict');
  assert.deepEqual(cacheFlags, [false]);
  assert.equal(disk.league.simIntervalHours, 12, 'local save holds the local change');

  // Keep Mine fails offline: the queued change must still be on disk.
  await h.alerts[0].buttons?.[1].onPress?.();
  assert.equal(h.controller.hasPendingPush(), true);
  assert.equal(disk.league.simIntervalHours, 12, 'failed Keep Mine keeps the local save');
});

// ---------------------------------------------------------------------------
// Prepare for replace / reset
// ---------------------------------------------------------------------------

test('prepareForReplace cancels a pending prefs push and invalidates queued saves', async () => {
  const h = createHarness();
  await h.controller.persist(makeLeague(3));

  const watchlisted: LeagueSnapshot = { ...h.controller.latest!, watchlistIds: ['p1'] };
  await h.controller.persist(watchlisted);
  assert.equal(h.timers.length, 1);

  const seqBefore = h.controller.seq;
  await h.controller.prepareForReplace();
  assert.equal(h.timers[0].cancelled, true);
  assert.equal(h.controller.seq, seqBefore + 1);

  h.controller.resetCloudState();
  assert.equal(h.controller.cloudRev, undefined);
  assert.equal(h.controller.lastSynced, null);
});

// ---------------------------------------------------------------------------
// Startup helpers
// ---------------------------------------------------------------------------

test('startup: a damaged-save warning shows the Save Data Damaged alert', () => {
  const seen: AlertCall[] = [];
  const alert = (title: string, message?: string) => seen.push({ title, message });

  assert.equal(alertStartupWarning(alert, undefined), false);
  assert.equal(seen.length, 0);

  const warning =
    'The saved schedule could not be read, so games and standings may be incomplete.';
  assert.equal(alertStartupWarning(alert, warning), true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].title, 'Save Data Damaged');
  assert.equal(seen[0].message, warning);
});

test('startup: planStartupLoad picks the stored snapshot, shell and onboarding state', () => {
  const shell = makeSnapshotShell([makeTeam('E1')], [], { futurePicks: [] });
  const dealt = makeLeague(3);

  const fresh = planStartupLoad({ snapshot: null }, () => shell);
  assert.equal(fresh.initial, shell);
  assert.equal(fresh.showOnboarding, true);
  assert.equal(fresh.saveInitial, true);

  const saved = planStartupLoad({ snapshot: dealt }, () => shell);
  assert.equal(saved.initial, dealt);
  assert.equal(saved.showOnboarding, false);
  assert.equal(saved.saveInitial, false);

  // A saved undealt shell opens onboarding but is already stored.
  const undealt = planStartupLoad({ snapshot: shell }, () => shell);
  assert.equal(undealt.initial, shell);
  assert.equal(undealt.showOnboarding, true);
  assert.equal(undealt.saveInitial, false);
});

test('startup: applyStartupState claims the user franchise and adds season goals', () => {
  const snap = makeLeague(3);
  const team = snap.teams.find((t) => t.id === snap.userTeamId);
  assert.equal(team?.ownerUserId, null);

  const fixed = applyStartupState(snap, 'mp-123');
  assert.equal(fixed.teams.find((t) => t.id === snap.userTeamId)?.ownerUserId, 'mp-123');
  assert.ok((fixed.seasonGoals ?? []).length > 0);
  // Original snapshot is not mutated.
  assert.equal(snap.teams.find((t) => t.id === snap.userTeamId)?.ownerUserId, null);

  // Cloud startup must not re-claim a team the commissioner released.
  const freed = applyStartupState(snap, 'mp-123', { autoClaim: false });
  assert.equal(freed.teams.find((t) => t.id === snap.userTeamId)?.ownerUserId, null);
  assert.ok((freed.seasonGoals ?? []).length > 0);
});

// ---------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------

test('box score helpers prune to the newest entries and merge ids', () => {
  const boxes = {
    a: fakeBox('a'),
    b: fakeBox('b'),
    c: fakeBox('c'),
  };
  assert.deepEqual(Object.keys(pruneBoxScores(boxes, 2)), ['b', 'c']);
  assert.equal(pruneBoxScores(boxes, 5), boxes);

  const before: ReadonlySet<string> = new Set(['x']);
  const merged = mergeBoxIds(before, { b: fakeBox('b'), c: fakeBox('c') });
  assert.deepEqual([...merged].sort(), ['b', 'c', 'x']);
  // Unchanged result returns the same set reference.
  assert.equal(mergeBoxIds(before, { }),
    before);
});

// ---------------------------------------------------------------------------
// Silent conflict rebase (three-way merge)
// ---------------------------------------------------------------------------

test('conflict rebase: disjoint remote change merges and re-pushes without prompting', async () => {
  // Remote moved: a clock-sim-style player stat change at rev 9.
  const remote = makeLeague(9);
  remote.players = remote.players.map((p) =>
    p.id === 'p1' ? { ...p, ratings: { ...p.ratings, overall: 81 } } : p
  );
  let pushes = 0;
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      pushes += 1;
      if (pushes === 1) return { synced: true, rev: 4 };
      if (pushes === 2) return { synced: false, conflict: true };
      return { synced: true, rev: (snap.cloudRev ?? 0) + 1 };
    },
    pullLeagueFromCloud: async (leagueId, userTeamId) => {
      h.calls.pull.push([leagueId, userTeamId]);
      return { snapshot: { ...remote, userTeamId } };
    },
  });

  // First persist syncs cleanly so lastSynced is established.
  await h.controller.persist(makeLeague(3));
  assert.equal(h.alerts.length, 0);

  // Local team action loses the CAS race to the remote rev bump.
  const next: LeagueSnapshot = {
    ...h.controller.latest!,
    teams: h.controller.latest!.teams.map((t) =>
      t.id === 'E1' ? { ...t, startingLineupIds: ['p1'] } : t
    ),
  };
  await h.controller.persist(next);

  // No prompt: the merge re-pushed silently.
  assert.equal(h.alerts.length, 0);
  assert.equal(h.calls.push.length, 3);
  const mergedPush = h.calls.push[2];
  assert.equal(
    mergedPush.teams.find((t) => t.id === 'E1')?.startingLineupIds?.[0],
    'p1'
  );
  assert.equal(mergedPush.players.find((p) => p.id === 'p1')?.ratings.overall, 81);
  assert.equal(mergedPush.cloudRev, 9, 'merged push CASes on the pulled rev');
  assert.equal(h.controller.cloudRev, 10);
  assert.equal(h.getSnapshot()?.cloudRev, 10);
  assert.equal(h.getSnapshot()?.teams.find((t) => t.id === 'E1')?.startingLineupIds?.[0], 'p1');
});

test('conflict rebase: a local edit during the merged push rebases onto the merged row', async () => {
  // Remote moved to rev 9 with a league-field change; the local team-lineup
  // change merges with it and pushes. While that merged push is in flight a
  // second local edit arrives and must not overwrite the remote change.
  let remoteRev = 3;
  let remoteSnap: LeagueSnapshot = { ...makeLeague(3), cloudRev: 3 };
  let pushes = 0;
  let mergedStartedResolve!: () => void;
  const mergedStarted = new Promise<void>((resolve) => {
    mergedStartedResolve = resolve;
  });
  let releaseMerged!: () => void;
  const mergedGate = new Promise<void>((resolve) => {
    releaseMerged = resolve;
  });
  const h = createHarness({
    saveLocalSnapshot: async (snap) => {
      h.calls.save.push(snap);
      return { ok: true };
    },
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      pushes += 1;
      if (snap.cloudRev !== remoteRev) return { synced: false, conflict: true };
      if (pushes === 3) {
        mergedStartedResolve();
        await mergedGate;
      }
      remoteRev += 1;
      remoteSnap = { ...snap, cloudRev: remoteRev };
      return { synced: true, rev: remoteRev };
    },
    pullLeagueFromCloud: async (leagueId, userTeamId) => {
      h.calls.pull.push([leagueId, userTeamId]);
      return { snapshot: { ...remoteSnap, userTeamId } };
    },
  });

  await h.controller.persist(makeLeague(3));
  const remoteBase = makeLeague(9);
  remoteSnap = {
    ...remoteBase,
    league: { ...remoteBase.league, simIntervalHours: 4 },
    cloudRev: 9,
  };
  remoteRev = 9;
  const first: LeagueSnapshot = {
    ...h.controller.latest!,
    teams: h.controller.latest!.teams.map((t) =>
      t.id === 'E1' ? { ...t, startingLineupIds: ['p1'] } : t
    ),
  };
  const firstJob = h.controller.persist(first);
  await mergedStarted;
  const second: LeagueSnapshot = { ...first, watchlistIds: ['p2'] };
  const secondJob = h.controller.persist(second);
  releaseMerged();
  await Promise.all([firstJob, secondJob]);

  assert.equal(h.alerts.length, 0, 'both changes merge without a conflict prompt');
  assert.equal(remoteSnap.league.simIntervalHours, 4, 'remote league change is kept');
  assert.equal(
    remoteSnap.teams.find((t) => t.id === 'E1')?.startingLineupIds?.[0],
    'p1'
  );
  assert.deepEqual(remoteSnap.watchlistIds, ['p2']);
});

test('conflict rebase: overlapping remote change still shows the prompt', async () => {
  const remote = makeLeague(9);
  remote.league = { ...remote.league, simIntervalHours: 4 };
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return h.calls.push.length === 1
        ? { synced: true, rev: 4 }
        : { synced: false, conflict: true };
    },
    pullLeagueFromCloud: async (leagueId, userTeamId) => ({
      snapshot: { ...remote, userTeamId },
    }),
  });

  await h.controller.persist(makeLeague(3));
  const next: LeagueSnapshot = {
    ...h.controller.latest!,
    league: { ...h.controller.latest!.league, simIntervalHours: 12 },
  };
  await h.controller.persist(next);

  assert.equal(h.alerts.length, 1);
  assert.equal(h.alerts[0].title, 'Sync Conflict');
});

test('conflict rebase: no prior sync falls back to the prompt', async () => {
  // lastSynced is null (first-ever push conflicts): nothing to rebase against.
  const h = createHarness({
    pushSnapshotToCloud: async (snap) => {
      h.calls.push.push(snap);
      return { synced: false, conflict: true };
    },
    pullLeagueFromCloud: async () => ({ snapshot: makeLeague(9) }),
  });

  await h.controller.persist(makeLeague(3));
  assert.equal(h.calls.pull.length, 0, 'no pull attempted without a sync base');
  assert.equal(h.alerts.length, 1);
  assert.equal(h.alerts[0].title, 'Sync Conflict');
});
