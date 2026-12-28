/// <reference types="node" />
/**
 * Multi-league slot storage tests with an in-memory AsyncStorage fake:
 *  - per-namespace snapshot isolation (main vs s1 vs mp)
 *  - slot index record/load, active slot, free-slot allocation
 *  - deleteLeagueSlotData sweeps only that namespace + index entry
 *  - moveLeagueNamespace relocates league keys (legacy cloud -> mp migration)
 *  - box scores are namespaced per league
 */
import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  deleteLeagueSlotData,
  isSlotOccupied,
  loadSlotIndex,
  MAIN_SLOT_ID,
  MP_SLOT_ID,
  moveLeagueNamespace,
  nextFreeLocalSlot,
  nsForSlot,
  recordLeagueSlotMeta,
  setActiveSlot,
} from '../src/storage/leagueSlots';
import {
  clearLocalBoxScores,
  listStoredBoxScoreIds,
  loadLocalSnapshot,
  MAIN_STORAGE_NS,
  saveLocalBoxScores,
  saveLocalSnapshot,
  setActiveStorageNamespace,
} from '../src/storage/hybridStore';
import { CURRENT_SCHEMA_VERSION } from '../src/storage/migrations';
import type { LeagueSnapshot } from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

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

const SLOT_INDEX_KEY = 'dynastyhoopsgm:slots:v1';

function makeLeague(name: string, multiplayer = false): LeagueSnapshot {
  const teams = [makeTeam('T1'), makeTeam('T2')];
  const players = [
    makePlayer({ id: 'p1', teamId: 'T1', ovr: 80, salaryM: 20 }),
    makePlayer({ id: 'p2', teamId: 'T2', ovr: 76, salaryM: 12 }),
  ];
  const base = makeSnapshotShell(teams, players, {
    schemaVersion: CURRENT_SCHEMA_VERSION,
  });
  return { ...base, league: { ...base.league, name, multiplayer } };
}

beforeEach(() => {
  memory.clear();
  setActiveStorageNamespace(MAIN_STORAGE_NS);
});

afterEach(() => {
  memory.clear();
  setActiveStorageNamespace(MAIN_STORAGE_NS);
});

test('snapshots in different namespaces stay isolated', async () => {
  const mainSnap = makeLeague('Main League');
  const slotSnap = makeLeague('Slot League');
  const mpSnap = makeLeague('MP League', true);

  await saveLocalSnapshot(mainSnap, nsForSlot(MAIN_SLOT_ID));
  await saveLocalSnapshot(slotSnap, nsForSlot('s1'));
  await saveLocalSnapshot(mpSnap, nsForSlot(MP_SLOT_ID));

  assert.equal((await loadLocalSnapshot(nsForSlot(MAIN_SLOT_ID))).snapshot?.league.name, 'Main League');
  assert.equal((await loadLocalSnapshot(nsForSlot('s1'))).snapshot?.league.name, 'Slot League');
  assert.equal((await loadLocalSnapshot(nsForSlot(MP_SLOT_ID))).snapshot?.league.name, 'MP League');
  // Legacy keys are untouched by the slot namespaces.
  assert.ok(memory.get('dynastyhoopsgm:snapshot:v1'));
  assert.ok(memory.get('dhgslot:s1:snapshot:v1'));
  assert.ok(memory.get('dhgslot:mp:snapshot:v1'));
});

test('active namespace drives default load/save', async () => {
  await saveLocalSnapshot(makeLeague('Default NS'), nsForSlot('s2'));
  setActiveStorageNamespace(nsForSlot('s2'));
  assert.equal((await loadLocalSnapshot()).snapshot?.league.name, 'Default NS');
});

test('slot index records meta, tracks active slot and allocates free local slots', async () => {
  const snap = makeLeague('First');
  await recordLeagueSlotMeta(MAIN_SLOT_ID, snap);
  let index = await loadSlotIndex();
  assert.equal(index.slots.length, 1);
  assert.equal(index.slots[0].kind, 'local');
  assert.equal(index.slots[0].dealt, true);
  assert.equal(nextFreeLocalSlot(index), 's1');

  await recordLeagueSlotMeta('s1', makeLeague('Second'));
  index = await loadSlotIndex();
  assert.equal(nextFreeLocalSlot(index), 's2');
  assert.equal(isSlotOccupied(index, 's1'), true);
  assert.equal(isSlotOccupied(index, 's2'), false);

  await recordLeagueSlotMeta('s2', makeLeague('Third'));
  index = await loadSlotIndex();
  assert.equal(nextFreeLocalSlot(index), null);

  await setActiveSlot('s1');
  index = await loadSlotIndex();
  assert.equal(index.activeSlotId, 's1');
});

test('undealt shells stay out of the slot index and clear stale entries', async () => {
  const shell = makeSnapshotShell([makeTeam('T1')], [], {
    schemaVersion: CURRENT_SCHEMA_VERSION,
  });
  await recordLeagueSlotMeta(MAIN_SLOT_ID, shell);
  let index = await loadSlotIndex();
  // Undealt shells are not saved leagues: no phantom row in the picker.
  assert.equal(index.slots.length, 0);
  assert.equal(nextFreeLocalSlot(index), MAIN_SLOT_ID);

  // A previously saved league keeps its slot, and an undealt shell clears a
  // stale entry that older builds wrote for the same slot.
  await recordLeagueSlotMeta(MAIN_SLOT_ID, makeLeague('Keep'));
  assert.equal((await loadSlotIndex()).slots.length, 1);
  await recordLeagueSlotMeta(MAIN_SLOT_ID, shell);
  index = await loadSlotIndex();
  assert.equal(index.slots.length, 0);
});

test('deleteLeagueSlotData removes only that namespace and its index entry', async () => {
  await saveLocalSnapshot(makeLeague('Keep'), nsForSlot(MAIN_SLOT_ID));
  await saveLocalSnapshot(makeLeague('Drop'), nsForSlot('s1'));
  await recordLeagueSlotMeta(MAIN_SLOT_ID, makeLeague('Keep'));
  await recordLeagueSlotMeta('s1', makeLeague('Drop'));
  await saveLocalBoxScores({ 'g-1': { dummy: true } as never }, nsForSlot('s1'));

  await deleteLeagueSlotData('s1');

  assert.equal(memory.get('dynastyhoopsgm:snapshot:v1') !== undefined, true);
  assert.equal(memory.get('dhgslot:s1:snapshot:v1'), undefined);
  assert.equal((await listStoredBoxScoreIds(nsForSlot('s1'))).length, 0);
  const index = await loadSlotIndex();
  assert.deepEqual(index.slots.map((s) => s.slotId), [MAIN_SLOT_ID]);
});

test('moveLeagueNamespace relocates league keys and leaves globals behind', async () => {
  await saveLocalSnapshot(makeLeague('Cloud', true), nsForSlot(MAIN_SLOT_ID));
  await AsyncStorage.setItem('dynastyhoopsgm:slots:v1', '{"version":1}');
  await AsyncStorage.setItem('dynastyhoopsgm:player-id', 'mp-test');

  const moved = await moveLeagueNamespace(MAIN_STORAGE_NS, nsForSlot(MP_SLOT_ID));
  assert.ok(moved > 0);

  assert.equal((await loadLocalSnapshot(nsForSlot(MAIN_SLOT_ID))).snapshot, null);
  assert.equal(
    (await loadLocalSnapshot(nsForSlot(MP_SLOT_ID))).snapshot?.league.name,
    'Cloud'
  );
  // Global keys are not league-scoped and must not move.
  assert.equal(memory.get('dynastyhoopsgm:slots:v1'), '{"version":1}');
  assert.equal(memory.get('dynastyhoopsgm:player-id'), 'mp-test');
});
