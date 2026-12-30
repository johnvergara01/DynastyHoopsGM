/**
 * Idle-league cleanup shared by the Supabase edge clock and the Node clock
 * runner. The league row delete cascades to members, password hashes, shared
 * box scores, per-game box scores and rev pings (schema.sql foreign keys).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { IDLE_LEAGUE_DELETE_DAYS } from '../engine/teamControl';
import type { CloudStateJson } from './cloudState';

/** Stale anonymous auth users with no league membership are deleted after this. */
export const ANONYMOUS_USER_MAX_AGE_DAYS = 30;
const ANONYMOUS_CLEANUP_STATE_KEY = 'anon-cleanup';
const ANONYMOUS_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const PUSH_STATE_KV_KEY = 'draft-push';

interface SweepRow {
  id: string;
  idle_paused_at: string | null;
  state_json?: Partial<CloudStateJson> | null;
  /** Server-managed season year; used instead of device action timestamps. */
  season_year?: number;
  rev?: number;
}

/**
 * True when a claimed GM acted after the league was paused for inactivity.
 * Compared by season year (server-managed), not by device timestamps: an
 * idle pause only happens after a full idle season, so any claimed team at
 * the current season year acted after the pause regardless of clock skew.
 * Such a league is revived by the tick and must not be deleted, even if the
 * revive write lost a compare-and-swap race with this sweep.
 */
export function leagueHasActionAfterPause(row: SweepRow): boolean {
  const pausedMs = row.idle_paused_at ? Date.parse(row.idle_paused_at) : NaN;
  if (!Number.isFinite(pausedMs)) return false;
  const teams = row.state_json?.teams;
  if (!Array.isArray(teams)) return false;
  const seasonYear = row.season_year;
  return teams.some((team) => {
    if (!team || !team.ownerUserId) return false;
    if (typeof seasonYear === 'number') {
      return (
        typeof team.lastActionSeasonYear === 'number' &&
        team.lastActionSeasonYear >= seasonYear
      );
    }
    // Fallback for legacy row shapes without a season year column.
    if (!team.lastActionAt) return false;
    const at = Date.parse(team.lastActionAt);
    return Number.isFinite(at) && at > pausedMs;
  });
}

/** Removes draft-push dedupe records that belong to a deleted league. */
async function pruneLeaguePushState(client: SupabaseClient, leagueId: string): Promise<void> {
  const { data, error } = await client
    .from('clock_kv')
    .select('value')
    .eq('key', PUSH_STATE_KV_KEY)
    .maybeSingle();
  if (error || !data) return;
  const value = data.value as { sent?: Record<string, unknown> } | null;
  if (!value || typeof value !== 'object' || !value.sent || typeof value.sent !== 'object') return;
  const entries = Object.entries(value.sent);
  const kept = entries.filter(([eventId]) => !eventId.includes(leagueId));
  if (kept.length === entries.length) return;
  await client
    .from('clock_kv')
    .update({
      value: { ...value, sent: Object.fromEntries(kept) },
      updated_at: new Date().toISOString(),
    })
    .eq('key', PUSH_STATE_KV_KEY);
}

export async function deleteExpiredIdleLeagues(
  client: SupabaseClient,
  nowMs: number
): Promise<string[]> {
  const logs: string[] = [];
  const cutoffIso = new Date(
    nowMs - IDLE_LEAGUE_DELETE_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();
  for (;;) {
    const { data, error } = await client
      .from('leagues')
      .select('id, idle_paused_at, state_json, season_year, rev')
      .not('idle_paused_at', 'is', null)
      .lte('idle_paused_at', cutoffIso)
      // Never delete a league that is running again or has a pending command
      // (for example a resume that an aborted tick has not applied yet).
      .eq('clock_paused', true)
      .eq('clock_command_pending', false)
      .order('id')
      .limit(100);
    if (error) {
      logs.push(`idle cleanup failed: ${error.message}`);
      break;
    }
    const rows = (data ?? []) as unknown as SweepRow[];
    if (!rows.length) break;
    let deleted = 0;
    for (const row of rows) {
      // A GM acted after the pause: the tick revives the league on its next
      // pass. Leave it alone here.
      if (leagueHasActionAfterPause(row)) continue;
      // Delete only the revision that was checked for activity: a GM action
      // push that lands between the select and delete bumps rev and cancels
      // the delete.
      const { data: deletedRows, error: deleteError } = await client
        .from('leagues')
        .delete()
        .eq('id', row.id)
        .eq('rev', row.rev ?? 0)
        .select('id');
      if (deleteError || !Array.isArray(deletedRows) || deletedRows.length === 0) {
        logs.push(`${row.id}: idle league delete failed`);
        continue;
      }
      deleted += 1;
      // Rows without a foreign key to leagues need their own cleanup.
      await Promise.all([
        client.from('league_creation_keys').delete().eq('league_id', row.id),
        client.from('league_join_attempts').delete().like('key', `%${row.id}%`),
        client.from('clock_kv').delete().like('key', `%${row.id}%`),
        pruneLeaguePushState(client, row.id),
      ]);
      logs.push(`${row.id}: idle league deleted after ${IDLE_LEAGUE_DELETE_DAYS} paused days`);
    }
    // Stop when a full page made no progress (for example every delete
    // failed) so a broken delete cannot spin until the tick times out.
    if (deleted === 0 || rows.length < 100) break;
  }
  return logs;
}

/**
 * Deletes old anonymous auth users that no longer belong to any league
 * (active and removed memberships are kept: removed rows are the ban list).
 * Runs at most once per day; the last run time lives in clock_kv.
 */
export async function deleteStaleAnonymousUsers(
  client: SupabaseClient,
  nowMs: number
): Promise<string[]> {
  const logs: string[] = [];
  const { data: kv, error: kvError } = await client
    .from('clock_kv')
    .select('value')
    .eq('key', ANONYMOUS_CLEANUP_STATE_KEY)
    .maybeSingle();
  if (kvError) {
    logs.push('anonymous user cleanup skipped: clock_kv unreadable');
    return logs;
  }
  const lastRunMs = Date.parse(
    String((kv?.value as { lastRunAt?: unknown } | null)?.lastRunAt ?? '')
  );
  if (Number.isFinite(lastRunMs) && nowMs - lastRunMs < ANONYMOUS_CLEANUP_INTERVAL_MS) {
    return logs;
  }
  const cutoffMs = nowMs - ANONYMOUS_USER_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
  const candidateIds: string[] = [];
  try {
    for (let page = 1; page <= 50; page++) {
      const { data, error } = await client.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) {
        logs.push(`anonymous user cleanup skipped: ${error.message}`);
        return logs;
      }
      const users = data?.users ?? [];
      for (const user of users) {
        if (user.is_anonymous === true && Date.parse(user.created_at) < cutoffMs) {
          candidateIds.push(user.id);
        }
      }
      if (users.length < 1000) break;
    }
    if (candidateIds.length) {
      // Keep anyone referenced by a membership row (active GMs and the ban
      // list both matter), and skip deletes when that check fails.
      const { data: members, error: memberError } = await client
        .from('league_members')
        .select('user_id')
        .in('user_id', candidateIds);
      if (memberError) {
        logs.push('anonymous user cleanup skipped: league_members unreadable');
        return logs;
      }
      const protectedIds = new Set(
        ((members ?? []) as { user_id?: string }[]).map((row) => row.user_id)
      );
      let deleted = 0;
      for (const id of candidateIds) {
        if (protectedIds.has(id)) continue;
        const { error: deleteError } = await client.auth.admin.deleteUser(id);
        if (deleteError) {
          logs.push('anonymous user delete failed');
          continue;
        }
        deleted += 1;
      }
      if (deleted > 0) logs.push(`${deleted}: stale anonymous users deleted`);
    }
  } catch (err) {
    logs.push(
      `anonymous user cleanup skipped: ${err instanceof Error ? err.message : String(err)}`
    );
    return logs;
  }
  await client.from('clock_kv').upsert({
    key: ANONYMOUS_CLEANUP_STATE_KEY,
    value: { lastRunAt: new Date(nowMs).toISOString() },
    updated_at: new Date(nowMs).toISOString(),
  });
  return logs;
}
