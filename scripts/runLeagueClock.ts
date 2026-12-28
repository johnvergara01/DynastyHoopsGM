/**
 * Run once per minute from a scheduled Node process.
 * Pass a league id or --all. Each invocation processes at most five due days
 * per league. A later invocation resumes any remaining catch-up.
 */
import { applyClockCommand, setClockPaused } from '../src/engine/clockControl';
import { checkDraftPushReceipts, deliverLeaguePushes } from './draftPush';
import { createClient } from '@supabase/supabase-js';
import { buildCloudStateJson, snapshotFromCloudRow, type CloudLeagueRow } from '../src/storage/cloudState';
import {
  fetchSharedBoxScoreIds,
  fetchSharedBoxScores,
  hasBoxScoreRows,
  pushSharedBoxScores,
} from '../src/storage/cloudBoxScores';
import type { GameSimulationResult } from '../src/engine/simulateGame';
import { stepSharedDraft, stepSharedLeague } from '../src/engine/sharedLeagueStep';
import { getSeasonPhase } from '../src/engine/playoffs';
import { OFFSEASON_STEP_MS } from '../src/engine/offseasonClock';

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
    const injectSharedBoxes = async () => {
      const boxes = await loadSharedBoxes();
      if (boxesUnavailable) return;
      if (boxes !== snapshot.sharedBoxScores) {
        snapshot = { ...snapshot, sharedBoxScores: boxes };
      }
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
    // In-app commissioner commands ride the same compare-and-swap push: apply
    // pause/resume here and let an 'advance' command force one step below.
    let forceAdvance = advanceOnce;
    let fastForward = false;
    const applied = applyClockCommand(snapshot, now);
    if (applied.consumed) {
      snapshot = applied.snapshot;
      changed = true;
      forceAdvance = forceAdvance || applied.advance;
      fastForward = fastForward || applied.fastForward;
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
    // Commissioner fast-forward: run offseason steps back-to-back until the
    // live draft (GMs pick) or the new season starts.
    if (fastForward) {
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
    for (let i = 0; i < 5; i++) {
      const forced = forceAdvance && i === 0;
      const due = forced ? now : Date.parse(snapshot.league.nextSimTimestamp);
      if (!Number.isFinite(due) || due > now || snapshot.offseason?.phase === 'draft') break;
      // Game-day steps merge new results into the last-120 shared box
      // scores, so the payload must be loaded before stepping. Checked per
      // step because an offseason step can start a new season mid-loop.
      const phase = getSeasonPhase(snapshot);
      if (phase === 'regular' || phase === 'playoffs') {
        await injectSharedBoxes();
        if (boxesUnavailable) {
          console.error(`${row.id}: shared box scores unreadable; retry next tick`);
          return;
        }
      }
      const step = stepSharedLeague(snapshot, due);
      if (!step.simulated) break;
      if ('results' in step && step.results && Object.keys(step.results).length) {
        boxesChanged = true;
        newBoxIds.push(...Object.keys(step.results));
      }
      const interval = step.snapshot.offseason
        ? OFFSEASON_STEP_MS
        : Math.max(1, snapshot.league.simIntervalHours) * 3600000;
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
    if (error) throw new Error(error.message);
    if (!data) console.log(`${row.id}: changed during processing; retry on next tick`);
    else {
      console.log(`${row.id}: clock updated`);
      if (boxesChanged) {
        const pushed = await pushSharedBoxScores(
          client,
          row.id,
          snapshot.sharedBoxScores ?? {},
          boxMigration || payloadMigration || !newBoxIds.length ? undefined : newBoxIds
        );
        if (!pushed.ok) console.error(`${row.id}: shared box score write failed; retrying next tick.`);
      }
      if (!snapshot.league.clockPausedAt) try { await deliverLeaguePushes(snapshot); } catch { console.error('League push delivery failed; retrying next tick.'); }
    }
  }

  if (target !== '--all') {
    const { data, error } = await client.from('leagues').select('*').eq('id', target).single();
    if (error || !data) throw new Error(error?.message ?? 'League not found.');
    await processRow(data as unknown as CloudLeagueRow);
    return;
  }
  // Same filter as the edge function: unpaused leagues that are due or in
  // the live draft, plus any league with a pending commissioner command.
  const nowIso = new Date(now).toISOString();
  // Same 10-minute updated_at escape hatch as the edge function: stale clients
  // can push clock commands without setting the flag columns.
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
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as unknown as CloudLeagueRow[];
    for (const row of rows) await processRow(row);
    if (rows.length < 100) break;
  }
}
main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
