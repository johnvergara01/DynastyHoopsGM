/**
 * Multi-league save slots. Up to MAX_LOCAL_LEAGUES single-player leagues can
 * be stored at once (the legacy 'main' namespace plus s1/s2), plus one
 * multiplayer league in the dedicated 'mp' namespace — multiplayer stays
 * single-active because cloud sync keys off league.id and only the loaded
 * league syncs.
 *
 * The slot index (`dynastyhoopsgm:slots:v1`) is global (not namespaced) and
 * holds picker metadata plus the last-active slot id.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getSeasonPhase } from '../engine/playoffs';
import type { LeagueSnapshot, TeamLogoConfig } from '../engine/types';
import { MAIN_STORAGE_NS } from './namespace';
import { invalidateLocalCaches } from './localStore';

export const MAIN_SLOT_ID = 'main';
export const MP_SLOT_ID = 'mp';
/** Local (single-player) slot ids in allocation order; 'main' uses legacy keys. */
export const LOCAL_SLOT_IDS = [MAIN_SLOT_ID, 's1', 's2'] as const;
export const MAX_LOCAL_LEAGUES = LOCAL_SLOT_IDS.length;

const SLOT_INDEX_KEY = 'dynastyhoopsgm:slots:v1';

export type SlotKind = 'local' | 'multiplayer';

export interface LeagueSlotInfo {
  slotId: string;
  kind: SlotKind;
  /** False for an undealt shell (new league waiting on the franchise pick). */
  dealt: boolean;
  leagueId?: string;
  leagueName?: string;
  teamName?: string;
  teamAbbr?: string;
  logo?: TeamLogoConfig;
  seasonYear?: number;
  currentGameDay?: number;
  phase?: ReturnType<typeof getSeasonPhase>;
  wins?: number;
  losses?: number;
  lastSavedAt?: string;
}

export interface LeagueSlotIndex {
  version: 1;
  activeSlotId: string;
  slots: LeagueSlotInfo[];
}

export function nsForSlot(slotId: string): string {
  return slotId === MAIN_SLOT_ID ? MAIN_STORAGE_NS : `dhgslot:${slotId}:`;
}

function emptyIndex(): LeagueSlotIndex {
  return { version: 1, activeSlotId: MAIN_SLOT_ID, slots: [] };
}

function isSlotInfo(value: unknown): value is LeagueSlotInfo {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as LeagueSlotInfo).slotId === 'string'
  );
}

export async function loadSlotIndex(): Promise<LeagueSlotIndex> {
  try {
    const raw = await AsyncStorage.getItem(SLOT_INDEX_KEY);
    if (!raw) return emptyIndex();
    const parsed = JSON.parse(raw) as Partial<LeagueSlotIndex> | null;
    if (!parsed || typeof parsed !== 'object') return emptyIndex();
    const slots = Array.isArray(parsed.slots) ? parsed.slots.filter(isSlotInfo) : [];
    const activeSlotId =
      typeof parsed.activeSlotId === 'string' ? parsed.activeSlotId : MAIN_SLOT_ID;
    return { version: 1, activeSlotId, slots };
  } catch (err) {
    console.warn('[slots] failed to read slot index:', err);
    return emptyIndex();
  }
}

async function writeSlotIndex(index: LeagueSlotIndex): Promise<void> {
  try {
    await AsyncStorage.setItem(SLOT_INDEX_KEY, JSON.stringify(index));
  } catch (err) {
    console.warn('[slots] failed to write slot index:', err);
  }
}

/** Persists which slot the app should open on next launch. */
export async function setActiveSlot(slotId: string): Promise<void> {
  const index = await loadSlotIndex();
  if (index.activeSlotId === slotId) return;
  await writeSlotIndex({ ...index, activeSlotId: slotId });
}

/** First local slot with no dealt league, or null when all are occupied. */
export function nextFreeLocalSlot(index: LeagueSlotIndex): string | null {
  for (const slotId of LOCAL_SLOT_IDS) {
    const info = index.slots.find((s) => s.slotId === slotId);
    if (!info || !info.dealt) return slotId;
  }
  return null;
}

export function isSlotOccupied(index: LeagueSlotIndex, slotId: string): boolean {
  return index.slots.some((s) => s.slotId === slotId && s.dealt);
}

const lastMetaJson = new Map<string, string>();

/**
 * Upserts picker metadata for a slot from its snapshot. Deduped per slot so
 * unchanged saves do not rewrite the index; called after local saves.
 */
export async function recordLeagueSlotMeta(
  slotId: string,
  snapshot: LeagueSnapshot
): Promise<void> {
  try {
    const dealt = snapshot.players.length > 0;
    // Undealt shells (no franchise picked yet) are never saved leagues. Keep
    // them out of the picker index entirely, and drop any stale entry left by
    // older builds, so no phantom "Dynasty Hoops GM" row shows up.
    if (!dealt) {
      lastMetaJson.delete(slotId);
      const index = await loadSlotIndex();
      if (index.slots.some((s) => s.slotId === slotId)) {
        await writeSlotIndex({
          ...index,
          slots: index.slots.filter((s) => s.slotId !== slotId),
        });
      }
      return;
    }
    const team = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
    const info: LeagueSlotInfo = {
      slotId,
      kind: snapshot.league.multiplayer === false ? 'local' : 'multiplayer',
      dealt: true,
      leagueId: snapshot.league.id,
      leagueName: snapshot.league.name,
      ...(team
        ? {
            teamName: `${team.city} ${team.name}`,
            teamAbbr: team.abbreviation,
            logo: team.logo,
            wins: team.wins,
            losses: team.losses,
          }
        : {}),
      seasonYear: snapshot.league.seasonYear,
      currentGameDay: snapshot.league.currentGameDay,
      phase: getSeasonPhase(snapshot),
      lastSavedAt: new Date().toISOString(),
    };
    const json = JSON.stringify(info);
    if (lastMetaJson.get(slotId) === json) return;
    const index = await loadSlotIndex();
    const rest = index.slots.filter((s) => s.slotId !== slotId);
    await writeSlotIndex({ ...index, slots: [...rest, info] });
    lastMetaJson.set(slotId, json);
  } catch (err) {
    console.warn('[slots] failed to record slot meta:', err);
  }
}

// ---- Namespace sweeps (delete / migrate) ---------------------------------

/** Key fragments (after the 'dynastyhoopsgm:' prefix) that hold league data. */
const MAIN_SCOPED_MARKERS = [
  'snapshot',
  'history:',
  'schedule',
  'draftpreview',
  'prefs',
  'cloudrev',
  'box:',
  'boxscores',
  'sharedbox',
  'cloud:',
];

/** True when `key` holds league-scoped data inside namespace `ns`. */
export function isLeagueScopedKey(key: string, ns: string): boolean {
  if (ns !== MAIN_STORAGE_NS) return key.startsWith(ns);
  if (!key.startsWith(MAIN_STORAGE_NS)) return false;
  const rest = key.slice(MAIN_STORAGE_NS.length);
  return MAIN_SCOPED_MARKERS.some((m) => rest.startsWith(m));
}

async function scopedKeys(ns: string): Promise<string[]> {
  const keys = await AsyncStorage.getAllKeys();
  return keys.filter((k) => isLeagueScopedKey(k, ns));
}

/** Removes every league-scoped key in a namespace and its index entry. */
export async function deleteLeagueSlotData(slotId: string): Promise<void> {
  const ns = nsForSlot(slotId);
  try {
    const keys = await scopedKeys(ns);
    if (keys.length > 0) await AsyncStorage.multiRemove(keys);
  } catch (err) {
    console.warn('[slots] failed to clear slot data:', err);
  }
  lastMetaJson.delete(slotId);
  invalidateLocalCaches(ns);
  const index = await loadSlotIndex();
  if (index.slots.some((s) => s.slotId === slotId)) {
    await writeSlotIndex({
      ...index,
      slots: index.slots.filter((s) => s.slotId !== slotId),
    });
  }
}

const COPY_CHUNK = 200;

/**
 * Moves every league-scoped key from one namespace to another (used once to
 * migrate a pre-slots cloud league out of the legacy 'main' keys into 'mp').
 */
export async function moveLeagueNamespace(
  srcNs: string,
  dstNs: string
): Promise<number> {
  const keys = await scopedKeys(srcNs);
  let moved = 0;
  for (let i = 0; i < keys.length; i += COPY_CHUNK) {
    const chunk = keys.slice(i, i + COPY_CHUNK);
    const rows = await AsyncStorage.multiGet(chunk);
    const pairs: [string, string][] = [];
    for (const [key, value] of rows) {
      if (value === null) continue;
      pairs.push([dstNs + key.slice(srcNs.length), value]);
    }
    if (pairs.length > 0) await AsyncStorage.multiSet(pairs);
    await AsyncStorage.multiRemove(chunk);
    moved += pairs.length;
  }
  return moved;
}
