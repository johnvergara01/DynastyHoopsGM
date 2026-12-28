/**
 * Supabase Edge Function source for the shared league clock. Bundled with
 * esbuild into supabase/functions/league-clock/index.ts (see package.json
 * `build:clock-function`) and invoked every minute by pg_cron via pg_net.
 *
 * Ports scripts/runLeagueClock.ts --all: advances due game days for every
 * league row with optimistic-concurrency CAS pushes, applies in-app
 * commissioner clock commands, resolves shared draft slots, and delivers
 * draft pushes. Push state lives in the clock_kv table instead of a file.
 *
 * Auth: the gateway JWT check stays on (callers pass the anon key), and the
 * function additionally requires the x-clock-secret header to match the
 * CLOCK_CRON_SECRET function secret so the public endpoint can't be spammed.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { applyClockCommand, FAST_FORWARD_GAME_DAYS } from '../src/engine/clockControl';
import {
  CLOCK_TICK_BUDGET_MS,
  advanceDraftPicks,
  runClockCatchUp,
} from '../src/engine/clockCatchUp';
import {
  checkDraftPushReceipts,
  deliverLeaguePushes,
  parsePushState,
  type PushState,
  type PushStateStore,
} from '../src/engine/draftPush';
import { buildCloudStateJson, snapshotFromCloudRow, type CloudLeagueRow } from '../src/storage/cloudState';
import {
  fetchSharedBoxScoreIds,
  fetchSharedBoxScores,
  hasBoxScoreRows,
  pushSharedBoxScores,
} from '../src/storage/cloudBoxScores';
import type { GameSimulationResult } from '../src/engine/simulateGame';
import { stepSharedLeague } from '../src/engine/sharedLeagueStep';
import { getSeasonPhase } from '../src/engine/playoffs';
import { OFFSEASON_STEP_MS } from '../src/engine/offseasonClock';

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

const PUSH_STATE_KEY = 'draft-push';

/** PushStateStore backed by the clock_kv table (service-role access only). */
function kvPushStore(client: SupabaseClient): PushStateStore {
  return {
    async load(): Promise<PushState> {
      const { data, error } = await client
        .from('clock_kv')
        .select('value')
        .eq('key', PUSH_STATE_KEY)
        .maybeSingle();
      if (error) throw new Error(pgError(error));
      return parsePushState(data?.value);
    },
    async save(state: PushState): Promise<void> {
      const { error } = await client.from('clock_kv').upsert({
        key: PUSH_STATE_KEY,
        value: state,
        updated_at: new Date().toISOString(),
      });
      if (error) throw new Error(pgError(error));
    },
  };
}

interface PgError {
  message?: string;
  code?: string;
  details?: string;
  hint?: string;
}

function pgError(error: unknown): string {
  if (error && typeof error === 'object') {
    const e = error as PgError;
    return [e.message, e.code && `code=${e.code}`, e.details, e.hint].filter(Boolean).join(' | ');
  }
  return String(error);
}

async function tick(client: SupabaseClient, now: number): Promise<string[]> {
  // Shared deadline so several idle leagues cannot overrun one invocation.
  const tickDeadlineMs = Date.now() + CLOCK_TICK_BUDGET_MS;
  const logs: string[] = [];
  const pushStore = kvPushStore(client);
  try {
    await checkDraftPushReceipts(pushStore);
  } catch {
    logs.push('draft push receipt check failed; retrying next tick');
  }

  async function processRow(row: CloudLeagueRow) {
    let snapshot = snapshotFromCloudRow(row, '', new Date(now).toISOString());
    if (!snapshot.players.length) return;
    const expectedRev = row.rev ?? 0;
    let changed = !snapshot.league.serverManagedClock;
    snapshot = { ...snapshot, league: { ...snapshot.league, serverManagedClock: true } };
    // Shared box scores live in league_shared_box_scores, not state_json.
    // The ~2MB payload loads lazily: only when a game day may sim (it feeds
    // stepSharedLeague's last-120 merge). Writes that didn't sim only need
    // the tiny box_ids probe to detect a legacy migration.
    let sharedBoxes: Record<string, GameSimulationResult> | null = null;
    let boxesChanged = false;
    let boxesUnavailable = false;
    // Legacy inline payload migrating to per-game rows needs a full write;
    // steady-state ticks only upsert the games they just simulated.
    let boxMigration = false;
    // ids + legacy payload column but zero league_box_scores rows: the merged
    // payload IS the legacy blob, so the next write must be a full one —
    // it creates the per-game rows and clears the payload column.
    let payloadMigration = false;
    const newBoxIds: string[] = [];
    const sideBoxIds = () =>
      fetchSharedBoxScoreIds(client, row.id).catch(() => null);
    const loadSharedBoxes = async () => {
      if (sharedBoxes) return sharedBoxes;
      const ids = await sideBoxIds();
      if (ids === null) {
        boxesUnavailable = true;
        return {};
      }
      if (!ids.length) {
        // Side table empty: keep any legacy inline payload (state_json rows
        // written before the split) so it can migrate on the next write.
        sharedBoxes = snapshot.sharedBoxScores ?? {};
        if (Object.keys(sharedBoxes).length) {
          boxesChanged = true;
          boxMigration = true;
        }
        return sharedBoxes;
      }
      const [payload, rowsExist] = await Promise.all([
        fetchSharedBoxScores(client, row.id).catch(() => null),
        hasBoxScoreRows(client, row.id).catch(() => null),
      ]);
      if (!payload || !Object.keys(payload).length) {
        // Ids exist but the payload didn't load — simming now would truncate
        // the last-120 window, so skip this league until next tick.
        boxesUnavailable = true;
        return {};
      }
      sharedBoxes = payload;
      if (rowsExist === false) payloadMigration = true;
      return sharedBoxes;
    };
    // Writes strip box scores from state_json; if the side table is empty but
    // a legacy inline payload exists, flag it for migration (the payload is
    // already on the snapshot — no extra read needed).
    const checkBoxMigration = async () => {
      if (sharedBoxes) return;
      const ids = await sideBoxIds();
      if (ids === null || ids.length > 0) return;
      const legacy = snapshot.sharedBoxScores ?? {};
      if (Object.keys(legacy).length) {
        sharedBoxes = legacy;
        boxesChanged = true;
      }
    };
    // In-app commissioner commands ride the same compare-and-swap push.
    let forceAdvance = false;
    let fastForward = false;
    const applied = applyClockCommand(snapshot, now);
    if (applied.consumed) {
      snapshot = applied.snapshot;
      changed = true;
      forceAdvance = applied.advance;
      fastForward = applied.fastForward;
    }
    const advanceDraft = () => {
      const draft = advanceDraftPicks(snapshot, now);
      snapshot = draft.snapshot;
      if (draft.changed) changed = true;
    };
    if (snapshot.league.clockPausedAt && !changed) return;
    if (!snapshot.league.clockPausedAt) {
      advanceDraft();
      // Commissioner fast-forward: in the offseason, run offseason steps
      // back-to-back until the live draft (GMs pick) or the new season starts.
      // In the regular season and playoffs, simulate FAST_FORWARD_GAME_DAYS
      // game days in one tick below.
      const ffPhase = getSeasonPhase(snapshot);
      const ffOffseason = ffPhase === 'offseason' || ffPhase === 'finished';
      if (fastForward && ffOffseason) {
        for (let i = 0; i < 40; i++) {
          const phase = getSeasonPhase(snapshot);
          if (phase !== 'offseason' && phase !== 'finished') break;
          if (snapshot.offseason?.phase === 'draft') break;
          const step = stepSharedLeague(snapshot, now + i);
          if (!step.simulated) break;
          snapshot = step.snapshot;
          changed = true;
        }
        const interval = snapshot.offseason
          ? OFFSEASON_STEP_MS
          : Math.max(1, snapshot.league.simIntervalHours) * 3600000;
        snapshot = {
          ...snapshot,
          league: { ...snapshot.league, nextSimTimestamp: new Date(now + interval).toISOString() },
        };
      }
      const forcedSteps = fastForward && !ffOffseason
        ? FAST_FORWARD_GAME_DAYS
        : forceAdvance ? 1 : 0;
      const catchUp = await runClockCatchUp(snapshot, {
        nowMs: now,
        forcedSteps,
        deadlineMs: tickDeadlineMs,
        loadBoxes: async () => {
          const boxes = await loadSharedBoxes();
          return boxesUnavailable ? null : boxes;
        },
        afterStep: (next) => {
          const draft = advanceDraftPicks(next, now);
          if (draft.changed) changed = true;
          return draft.snapshot;
        },
      });
      if (catchUp.aborted) {
        logs.push(`${row.id}: shared box scores unreadable; retry next tick`);
        return;
      }
      snapshot = catchUp.snapshot;
      if (catchUp.steps > 0) changed = true;
      if (catchUp.newBoxIds.length) {
        boxesChanged = true;
        newBoxIds.push(...catchUp.newBoxIds);
      }
      if (catchUp.timedOut) {
        logs.push(`${row.id}: catch-up time budget reached; resumes next tick`);
      }
    }
    if (!changed) {
      if (!snapshot.league.clockPausedAt) {
        try { await deliverLeaguePushes(snapshot, pushStore, Deno.env.get('DRAFT_PUSH_ROUTES')); }
        catch { logs.push(`${row.id}: draft push delivery failed; retrying next tick`); }
      }
      return;
    }
    // Writes strip box scores from state_json; check the tiny box_ids probe
    // for a legacy inline payload that needs migrating to the side table.
    await checkBoxMigration();
    const { data, error } = await client.from('leagues').update({
      season_year: snapshot.league.seasonYear,
      current_game_day: snapshot.league.currentGameDay,
      next_sim_timestamp: snapshot.league.nextSimTimestamp,
      salary_cap: snapshot.league.salaryCap,
      state_json: buildCloudStateJson(snapshot),
      draft_active: snapshot.offseason?.phase === 'draft',
      clock_command_pending: snapshot.league.clockCommand != null,
      clock_paused: snapshot.league.clockPausedAt != null,
      rev: expectedRev + 1,
      updated_at: new Date(now).toISOString(),
    }).eq('id', row.id).eq('rev', expectedRev).select('rev').maybeSingle();
    if (error) throw new Error(pgError(error));
    if (!data) {
      logs.push(`${row.id}: changed during processing; retry on next tick`);
    } else {
      logs.push(`${row.id}: clock updated`);
      if (boxesChanged) {
        const pushed = await pushSharedBoxScores(
          client,
          row.id,
          snapshot.sharedBoxScores ?? {},
          boxMigration || payloadMigration || !newBoxIds.length ? undefined : newBoxIds
        );
        if (!pushed.ok) logs.push(`${row.id}: shared box score write failed; retrying next tick`);
      }
      if (!snapshot.league.clockPausedAt) {
        try { await deliverLeaguePushes(snapshot, pushStore, Deno.env.get('DRAFT_PUSH_ROUTES')); }
        catch { logs.push(`${row.id}: draft push delivery failed; retrying next tick`); }
      }
    }
  }

  // Only fetch leagues that can need work this tick: a due sim step, the
  // live draft (pick deadlines live inside state_json), or a pending
  // commissioner clock command. Reading every league's state_json every
  // minute was the main driver of database memory/IO load.
  const nowIso = new Date(now).toISOString();
  // Escape hatch: any row written in the last 10 minutes is scanned even when
  // the flag columns say "no work". Clients on builds that predate the flag
  // columns push clock commands into state_json without setting
  // clock_command_pending — without this, a resume command on a paused league
  // would never be seen. Processing the row rewrites the flags correctly.
  const recentIso = new Date(now - 10 * 60 * 1000).toISOString();
  const dueFilter = [
    `and(clock_paused.eq.false,next_sim_timestamp.lte."${nowIso}")`,
    'and(clock_paused.eq.false,draft_active.eq.true)',
    'clock_command_pending.eq.true',
    `updated_at.gte."${recentIso}"`,
  ].join(',');
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await client
      .from('leagues')
      .select('*')
      .or(dueFilter)
      .order('id')
      .range(offset, offset + 99);
    if (error) throw new Error(pgError(error));
    const rows = (data ?? []) as unknown as CloudLeagueRow[];
    for (const row of rows) await processRow(row);
    if (rows.length < 100) break;
  }
  return logs;
}

/** Timing-safe string compare for the clock secret (no early exit on mismatch). */
function secretsMatch(provided: string, expected: string): boolean {
  const a = new TextEncoder().encode(provided);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

Deno.serve(async (req) => {
  const secret = Deno.env.get('CLOCK_CRON_SECRET');
  if (!secret) {
    return Response.json({ error: 'CLOCK_CRON_SECRET is not configured.' }, { status: 500 });
  }
  const providedSecret = req.headers.get('x-clock-secret') ?? '';
  if (!secretsMatch(providedSecret, secret)) {
    return Response.json({ error: 'Forbidden.' }, { status: 401 });
  }
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) {
    return Response.json({ error: 'Supabase service credentials are not configured.' }, { status: 500 });
  }
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  // Diagnostic probe: GET-like check via header, returns env presence and
  // per-table access results without running a tick.
  if (req.headers.get('x-clock-diag') === '1') {
    const diag: Record<string, unknown> = {
      hasUrl: Boolean(url),
      tables: {} as Record<string, string>,
    };
    for (const table of ['leagues', 'clock_kv', 'clock_config']) {
      const { error } = await client.from(table).select('*').limit(1);
      (diag.tables as Record<string, string>)[table] = error ? pgError(error) : 'ok';
    }
    return Response.json(diag);
  }
  try {
    const logs = await tick(client, Date.now());
    return Response.json({ ok: true, logs });
  } catch (error) {
    const message = pgError(error);
    console.error('league-clock tick failed:', message);
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
});
