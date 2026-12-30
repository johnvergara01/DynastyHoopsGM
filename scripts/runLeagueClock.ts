/**
 * Run once per minute from a scheduled Node process.
 * Pass a league id or --all. Each invocation processes up to 30 due days per
 * league (with a 15 s per-league budget and a 20 s tick budget). A later
 * invocation resumes remaining catch-up. Shares the row/tick logic with the
 * Supabase edge clock through src/storage/leagueClockTick.ts.
 */
import { createClient } from '@supabase/supabase-js';
import { CLOCK_TICK_BUDGET_MS } from '../src/engine/clockCatchUp';
import type { CloudLeagueRow } from '../src/storage/cloudState';
import {
  formatPgError,
  processDueLeagues,
  processLeagueRow,
  type LeagueClockContext,
} from '../src/storage/leagueClockTick';
import { checkDraftPushReceipts } from '../src/engine/draftPush';
import { nodePushStore } from './draftPush';

async function main() {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  // Locked RLS blocks the anon key from league tables, so the runner needs
  // the service role key (the Edge Function uses the same key).
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const target = process.argv[2];
  const advanceOnce = process.argv.includes('--advance');
  const pause = process.argv.includes('--pause');
  const resume = process.argv.includes('--resume');
  if ([advanceOnce, pause, resume].filter(Boolean).length > 1 || ((pause || resume) && (!target || target === '--all'))) {
    throw new Error('Choose one clock action for a single league.');
  }
  if (advanceOnce && (!target || target === '--all')) throw new Error('Advance requires a single league id.');
  if (!url || !serviceKey || !target) {
    throw new Error('Provide EXPO_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and a league id or --all.');
  }
  const client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: time, error: timeError } = await client.rpc('get_server_time');
  const now = typeof time === 'string' ? Date.parse(time) : NaN;
  if (timeError || !Number.isFinite(now)) throw new Error('Could not read league clock time.');
  const pushStore = nodePushStore();
  const ctx: LeagueClockContext = {
    client,
    pushStore,
    now,
    // Shared deadline so several idle leagues cannot overrun one invocation.
    deadlineMs: Date.now() + CLOCK_TICK_BUDGET_MS,
    pushRoutesJson: process.env.DRAFT_PUSH_ROUTES,
    operator: { pause, resume, advanceOnce },
    log: (line) => console.log(line),
    error: (line) => console.error(line),
  };
  if (pushStore) {
    try {
      await checkDraftPushReceipts(pushStore);
    } catch {
      console.error('Draft push receipt check failed; retrying next tick.');
    }
  }
  if (target !== '--all') {
    const { data, error } = await client.from('leagues').select('*').eq('id', target).single();
    if (error || !data) throw new Error(error?.message ?? 'League not found.');
    await processLeagueRow(ctx, data as unknown as CloudLeagueRow);
    return;
  }
  await processDueLeagues(ctx);
}
main().catch((error: unknown) => {
  console.error(formatPgError(error));
  process.exitCode = 1;
});
