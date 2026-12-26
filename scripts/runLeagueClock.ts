/**
 * Run once per minute from a scheduled Node process.
 * Pass a league id or --all. Each invocation processes at most five due days
 * per league. A later invocation resumes any remaining catch-up.
 */
import { applyClockCommand, setClockPaused } from '../src/engine/clockControl';
import { checkDraftPushReceipts, deliverLeaguePushes } from './draftPush';
import { createClient } from '@supabase/supabase-js';
import { buildCloudStateJson, snapshotFromCloudRow, type CloudLeagueRow } from '../src/storage/cloudState';
import { stepSharedDraft, stepSharedLeague } from '../src/engine/sharedLeagueStep';

async function main() {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  const target = process.argv[2];
  const advanceOnce = process.argv.includes('--advance');
  const pause = process.argv.includes('--pause');
  const resume = process.argv.includes('--resume');
  if ([advanceOnce, pause, resume].filter(Boolean).length > 1 || ((pause || resume) && (!target || target === '--all'))) {
    throw new Error('Choose one clock action for a single league.');
  }
  if (advanceOnce && (!target || target === '--all')) throw new Error('Advance requires a single league id.');
  if (!url || !key || !target) throw new Error('Provide the existing Supabase environment variables and a league id or --all.');
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: time, error: timeError } = await client.rpc('get_server_time');
  const now = typeof time === 'string' ? Date.parse(time) : NaN;
  if (timeError || !Number.isFinite(now)) throw new Error('Could not read league clock time.');
  try { await checkDraftPushReceipts(); } catch { console.error('Draft push receipt check failed; retrying next tick.'); }

  async function processRow(row: CloudLeagueRow) {
    let snapshot = snapshotFromCloudRow(row, '', new Date(now).toISOString());
    if (!snapshot.players.length) return;
    const expectedRev = row.rev ?? 0;
    const original = snapshot;
    if (pause || resume) snapshot = setClockPaused(snapshot, pause, now);
    let changed = !snapshot.league.serverManagedClock || snapshot !== original;
    snapshot = { ...snapshot, league: { ...snapshot.league, serverManagedClock: true } };
    // In-app commissioner commands ride the same compare-and-swap push: apply
    // pause/resume here and let an 'advance' command force one step below.
    let forceAdvance = advanceOnce;
    const applied = applyClockCommand(snapshot, now);
    if (applied.consumed) {
      snapshot = applied.snapshot;
      changed = true;
      forceAdvance = forceAdvance || applied.advance;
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
    if (snapshot.league.clockPausedAt || pause || resume) {
      // Persist clock controls without advancing games or draft slots.
    } else {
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
    if (advanceOnce && snapshot.league.clockPausedAt) throw new Error('Resume the clock before advancing.');
    if (!changed) {
      if (!snapshot.league.clockPausedAt) try { await deliverLeaguePushes(snapshot); } catch { console.error('League push delivery failed; retrying next tick.'); }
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
    if (error) throw new Error(error.message);
    if (!data) console.log(`${row.id}: changed during processing; retry on next tick`);
    else {
      console.log(`${row.id}: clock updated`);
      if (!snapshot.league.clockPausedAt) try { await deliverLeaguePushes(snapshot); } catch { console.error('League push delivery failed; retrying next tick.'); }
    }
  }

  if (target !== '--all') {
    const { data, error } = await client.from('leagues').select('*').eq('id', target).single();
    if (error || !data) throw new Error(error?.message ?? 'League not found.');
    await processRow(data as unknown as CloudLeagueRow);
    return;
  }
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await client.from('leagues').select('*').order('id').range(offset, offset + 99);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as unknown as CloudLeagueRow[];
    for (const row of rows) await processRow(row);
    if (rows.length < 100) break;
  }
}
main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
