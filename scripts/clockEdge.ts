/**
 * Supabase Edge Function source for the shared league clock. Bundled with
 * esbuild into supabase/functions/league-clock/index.ts (see package.json
 * `build:clock-function`) and invoked every minute by pg_cron via pg_net.
 *
 * Thin Deno wrapper around src/storage/leagueClockTick.ts (shared with
 * scripts/runLeagueClock.ts): applies in-app commissioner clock commands,
 * advances due leagues with optimistic-concurrency CAS pushes, handles the
 * idle-league pause/revive/delete lifecycle, and delivers draft pushes. Push
 * state lives in the clock_kv table instead of a file.
 *
 * Auth: the gateway JWT check stays on (callers pass the anon key), and the
 * function additionally requires the x-clock-secret header to match the
 * CLOCK_CRON_SECRET function secret so the public endpoint can't be spammed.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { CLOCK_TICK_BUDGET_MS } from '../src/engine/clockCatchUp';
import {
  checkDraftPushReceipts,
  parsePushState,
  type PushState,
  type PushStateStore,
} from '../src/engine/draftPush';
import {
  formatPgError,
  processDueLeagues,
  type LeagueClockContext,
} from '../src/storage/leagueClockTick';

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
      if (error) throw new Error(formatPgError(error));
      return parsePushState(data?.value);
    },
    async save(state: PushState): Promise<void> {
      const { error } = await client.from('clock_kv').upsert({
        key: PUSH_STATE_KEY,
        value: state,
        updated_at: new Date().toISOString(),
      });
      if (error) throw new Error(formatPgError(error));
    },
  };
}

async function tick(client: SupabaseClient, now: number): Promise<string[]> {
  const logs: string[] = [];
  const pushStore = kvPushStore(client);
  try {
    await checkDraftPushReceipts(pushStore);
  } catch {
    logs.push('draft push receipt check failed; retrying next tick');
  }
  const ctx: LeagueClockContext = {
    client,
    pushStore,
    now,
    deadlineMs: Date.now() + CLOCK_TICK_BUDGET_MS,
    pushRoutesJson: Deno.env.get('DRAFT_PUSH_ROUTES'),
    log: (line) => logs.push(line),
    error: (line) => {
      console.error(line);
      logs.push(line);
    },
  };
  await processDueLeagues(ctx);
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
      (diag.tables as Record<string, string>)[table] = error ? formatPgError(error) : 'ok';
    }
    return Response.json(diag);
  }
  try {
    const logs = await tick(client, Date.now());
    return Response.json({ ok: true, logs });
  } catch (error) {
    const message = formatPgError(error);
    console.error('league-clock tick failed:', message);
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
});
