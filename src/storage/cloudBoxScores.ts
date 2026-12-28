/**
 * Shared box scores for cloud leagues. Two tables keep every read small:
 *
 *  - league_shared_box_scores: one row per league holding `box_ids` (the
 *    ~120 most recent game ids) plus a legacy `payload` column written before
 *    per-game rows existed (read-only fallback during migration).
 *  - league_box_scores: one row per game (`league_id`, `game_id`, `payload`)
 *    so clients fetch a single ~20KB box score on demand instead of a ~2.4MB
 *    blob, and the clock only writes the games it just simulated.
 *
 * These helpers take a SupabaseClient so both the app (getSupabaseClient) and
 * the clock runners can use them — no AsyncStorage or env-var imports here.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { GameSimulationResult } from '../engine/simulateGame';

export const SHARED_BOX_SCORES_TABLE = 'league_shared_box_scores';
export const BOX_SCORES_TABLE = 'league_box_scores';

function asBoxRecord(value: unknown): Record<string, GameSimulationResult> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, GameSimulationResult>;
}

function asIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((id): id is string => typeof id === 'string' && id.length > 0);
}

/** Legacy payload fetch is cached per league per process: pre-migration games
 *  each fall back to it once instead of re-downloading ~2MB per game view. */
const legacyPayloadCache = new Map<
  string,
  Promise<Record<string, GameSimulationResult>>
>();

function fetchLegacyPayload(
  client: SupabaseClient,
  leagueId: string
): Promise<Record<string, GameSimulationResult>> {
  let cached = legacyPayloadCache.get(leagueId);
  if (!cached) {
    cached = (async () => {
      try {
        const { data, error } = await client
          .from(SHARED_BOX_SCORES_TABLE)
          .select('payload')
          .eq('league_id', leagueId)
          .maybeSingle();
        return error || !data
          ? {}
          : asBoxRecord((data as { payload?: unknown }).payload);
      } catch {
        return {};
      }
    })();
    legacyPayloadCache.set(leagueId, cached);
  }
  return cached;
}

/**
 * Full payload of shared box scores for a league: per-game rows merged over
 * the legacy payload column. Returns null when the rows query fails — an
 * error must not look like "empty", or a caller could prune rows it never
 * saw. {} means genuinely no shared box scores.
 */
export async function fetchSharedBoxScores(
  client: SupabaseClient,
  leagueId: string
): Promise<Record<string, GameSimulationResult> | null> {
  const [rowsResult, legacy] = await Promise.all([
    client
      .from(BOX_SCORES_TABLE)
      .select('game_id, payload')
      .eq('league_id', leagueId),
    fetchLegacyPayload(client, leagueId),
  ]);
  // Rows query failed: the legacy payload alone is a safe basis when it has
  // data (payload-era leagues keep working even if league_box_scores is
  // missing/unreachable — their writes fail separately and retry). With no
  // legacy data we can't prove the window is complete → null, not {}.
  if (rowsResult.error) {
    return Object.keys(legacy).length ? legacy : null;
  }
  const merged: Record<string, GameSimulationResult> = { ...legacy };
  for (const row of rowsResult.data ?? []) {
    const r = row as { game_id?: unknown; payload?: unknown };
    if (typeof r.game_id === 'string' && r.payload && typeof r.payload === 'object') {
      merged[r.game_id] = r.payload as GameSimulationResult;
    }
  }
  return merged;
}

/**
 * Game ids of the stored shared box scores (cheap — no payload).
 * Returns null when the read fails: callers MUST treat null as "unknown"
 * and skip box-score writes, because [] also means "genuinely empty" and a
 * mistaken empty would let pushSharedBoxScores prune every stored row.
 */
export async function fetchSharedBoxScoreIds(
  client: SupabaseClient,
  leagueId: string
): Promise<string[] | null> {
  try {
    const { data, error } = await client
      .from(SHARED_BOX_SCORES_TABLE)
      .select('box_ids')
      .eq('league_id', leagueId)
      .maybeSingle();
    if (error) return null;
    if (!data) return [];
    return asIdList((data as { box_ids?: unknown }).box_ids);
  } catch {
    return null;
  }
}

/**
 * One game's shared box score (~20KB), or null when the league has no row for
 * it. Falls back to the legacy league_shared_box_scores payload so games
 * written before per-game rows existed still load.
 */
export async function fetchLeagueBoxScore(
  client: SupabaseClient,
  leagueId: string,
  gameId: string
): Promise<GameSimulationResult | null> {
  const { data, error } = await client
    .from(BOX_SCORES_TABLE)
    .select('payload')
    .eq('league_id', leagueId)
    .eq('game_id', gameId)
    .maybeSingle();
  if (!error && data) {
    const payload = (data as { payload?: unknown }).payload;
    if (payload && typeof payload === 'object') {
      return payload as GameSimulationResult;
    }
  }
  const legacy = await fetchLegacyPayload(client, leagueId);
  return legacy[gameId] ?? null;
}

/**
 * True when the league has at least one per-game row, false when the table
 * is genuinely empty, null when the probe failed. Runners use this to detect
 * the payload→rows migration: ids + legacy payload but zero rows means the
 * next write must be a full one (which also clears the payload column).
 */
export async function hasBoxScoreRows(
  client: SupabaseClient,
  leagueId: string
): Promise<boolean | null> {
  try {
    const { count, error } = await client
      .from(BOX_SCORES_TABLE)
      .select('game_id', { count: 'exact', head: true })
      .eq('league_id', leagueId);
    if (error) return null;
    return (count ?? 0) > 0;
  } catch {
    return null;
  }
}

/**
 * Writes shared box scores for a league: upserts per-game rows and keeps the
 * league_shared_box_scores id list in sync, pruning rows outside `boxes`
 * (the caller passes the complete current ~120-game set). `upsertIds` limits
 * the row writes to games that actually changed — the clock passes just the
 * new sim results so a game-day tick doesn't rewrite 120 rows.
 *
 * `opts.preserveIds` lists game ids the caller knows exist but can't supply
 * payloads for (e.g. a client that only holds its own last-120). They're
 * exempted from the prune and merged into box_ids so the write can't delete
 * or hide games it never saw. Passing preserveIds also suppresses the
 * legacy-payload clear: preserved ids may live only in that payload.
 */
export async function pushSharedBoxScores(
  client: SupabaseClient,
  leagueId: string,
  boxes: Record<string, GameSimulationResult>,
  upsertIds?: string[],
  opts?: { preserveIds?: string[] }
): Promise<{ ok: boolean; error?: string }> {
  const keepIds = Object.keys(boxes);
  if (!keepIds.length) return { ok: true };
  const preserveIds = opts?.preserveIds ?? [];
  const allIds = preserveIds.length
    ? [...new Set([...keepIds, ...preserveIds])]
    : keepIds;
  const now = new Date().toISOString();
  // Prune cutoff: rows written by a concurrent writer after this point have
  // a newer updated_at and survive the delete — they get pruned by a later
  // write if they fall outside the window. Without this, two writers
  // interleaving could delete each other's just-written games.
  const pruneBefore = now;
  // An empty upsertIds means "nothing new" — treat it as a full write rather
  // than a no-op row write followed by a prune that could drop live rows.
  const fullWrite = !upsertIds?.length;
  const idsToWrite = fullWrite ? keepIds : upsertIds!;
  if (idsToWrite.length) {
    const rows = idsToWrite
      .filter((id) => boxes[id])
      .map((id) => ({ league_id: leagueId, game_id: id, payload: boxes[id], updated_at: now }));
    if (rows.length) {
      const { error } = await client.from(BOX_SCORES_TABLE).upsert(rows);
      if (error) return { ok: false, error: error.message };
    }
  }
  // Drop rows for games that fell out of the last-120 window. The updated_at
  // guard keeps concurrently-written rows alive (see pruneBefore above), and
  // allIds exempts games the caller knows about but couldn't supply.
  const { error: delError } = await client
    .from(BOX_SCORES_TABLE)
    .delete()
    .eq('league_id', leagueId)
    .lt('updated_at', pruneBefore)
    .not('game_id', 'in', `(${allIds.join(',')})`);
  if (delError) return { ok: false, error: delError.message };
  // Full writes (no upsertIds) just rewrote every kept game as a per-game
  // row, so the legacy whole-payload column can be cleared — otherwise every
  // payload fetch keeps downloading ~2MB of dead data. Partial upserts and
  // preserveIds writes leave it alone: they can't prove every legacy game
  // has a row yet.
  const { error } = await client.from(SHARED_BOX_SCORES_TABLE).upsert({
    league_id: leagueId,
    box_ids: allIds,
    ...(fullWrite && !preserveIds.length ? { payload: {} } : {}),
    updated_at: now,
  });
  if (error) return { ok: false, error: error.message };
  // The payload column was just cleared — drop any cached copy so this
  // process doesn't keep serving ghost games from the legacy fallback.
  if (fullWrite && !preserveIds.length) legacyPayloadCache.delete(leagueId);
  return { ok: true };
}

/** Current cloud rev for a league, or null when unreadable/missing. */
export async function fetchLeagueRev(
  client: SupabaseClient,
  leagueId: string
): Promise<number | null> {
  const { data, error } = await client
    .from('leagues')
    .select('rev')
    .eq('id', leagueId)
    .maybeSingle();
  if (error || !data) return null;
  const rev = (data as { rev?: unknown }).rev;
  return typeof rev === 'number' ? rev : null;
}
