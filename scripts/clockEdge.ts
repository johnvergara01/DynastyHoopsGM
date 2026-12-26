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
import { applyClockCommand } from '../src/engine/clockControl';
import {
  checkDraftPushReceipts,
  deliverLeaguePushes,
  parsePushState,
  type PushState,
  type PushStateStore,
} from '../src/engine/draftPush';
import { buildCloudStateJson, snapshotFromCloudRow, type CloudLeagueRow } from '../src/storage/cloudState';
import { stepSharedDraft, stepSharedLeague } from '../src/engine/sharedLeagueStep';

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
    // In-app commissioner commands ride the same compare-and-swap push.
    let forceAdvance = false;
    const applied = applyClockCommand(snapshot, now);
    if (applied.consumed) {
      snapshot = applied.snapshot;
      changed = true;
      forceAdvance = applied.advance;
    }
    const advanceDraft = () => {
      for (let i = 0; i < 100; i++) {
        const step = stepSharedDraft(snapshot, now);
        if (!step.changed) break;
        snapshot = step.snapshot;
        changed = true;
      }
    };
    if (snapshot.league.clockPausedAt && !changed) return;
    if (!snapshot.league.clockPausedAt) {
      advanceDraft();
      for (let i = 0; i < 5; i++) {
        const forced = forceAdvance && i === 0;
        const due = forced ? now : Date.parse(snapshot.league.nextSimTimestamp);
        if (!Number.isFinite(due) || due > now || snapshot.offseason?.phase === 'draft') break;
        const step = stepSharedLeague(snapshot, due);
        if (!step.simulated) break;
        const interval = Math.max(1, snapshot.league.simIntervalHours) * 3600000;
        snapshot = { ...step.snapshot, league: { ...step.snapshot.league, nextSimTimestamp: new Date(due + interval).toISOString() } };
        changed = true;
        advanceDraft();
      }
    }
    if (!changed) {
      if (!snapshot.league.clockPausedAt) {
        try { await deliverLeaguePushes(snapshot, pushStore, Deno.env.get('DRAFT_PUSH_ROUTES')); }
        catch { logs.push(`${row.id}: draft push delivery failed; retrying next tick`); }
      }
      return;
    }
    const { data, error } = await client.from('leagues').update({
      season_year: snapshot.league.seasonYear,
      current_game_day: snapshot.league.currentGameDay,
      next_sim_timestamp: snapshot.league.nextSimTimestamp,
      salary_cap: snapshot.league.salaryCap,
      state_json: buildCloudStateJson(snapshot),
      rev: expectedRev + 1,
      updated_at: new Date(now).toISOString(),
    }).eq('id', row.id).eq('rev', expectedRev).select('rev').maybeSingle();
    if (error) throw new Error(pgError(error));
    if (!data) {
      logs.push(`${row.id}: changed during processing; retry on next tick`);
    } else {
      logs.push(`${row.id}: clock updated`);
      if (!snapshot.league.clockPausedAt) {
        try { await deliverLeaguePushes(snapshot, pushStore, Deno.env.get('DRAFT_PUSH_ROUTES')); }
        catch { logs.push(`${row.id}: draft push delivery failed; retrying next tick`); }
      }
    }
  }

  for (let offset = 0; ; offset += 100) {
    const { data, error } = await client.from('leagues').select('*').order('id').range(offset, offset + 99);
    if (error) throw new Error(pgError(error));
    const rows = (data ?? []) as unknown as CloudLeagueRow[];
    for (const row of rows) await processRow(row);
    if (rows.length < 100) break;
  }
  return logs;
}

Deno.serve(async (req) => {
  const secret = Deno.env.get('CLOCK_CRON_SECRET');
  if (!secret) {
    return Response.json({ error: 'CLOCK_CRON_SECRET is not configured.' }, { status: 500 });
  }
  if (req.headers.get('x-clock-secret') !== secret) {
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
      serviceKeyPrefix: key.slice(0, 12),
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
