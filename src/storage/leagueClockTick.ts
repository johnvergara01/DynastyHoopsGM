/**
 * Shared league-clock tick for the Supabase edge function (scripts/clockEdge.ts)
 * and the Node runner (scripts/runLeagueClock.ts): advances due leagues with
 * compare-and-swap pushes and runs the idle-league lifecycle (auto-pause,
 * revive on GM action, delete after the idle window).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { applyClockCommand, FAST_FORWARD_GAME_DAYS, setClockPaused } from '../engine/clockControl';
import { advanceDraftPicks, runClockCatchUp } from '../engine/clockCatchUp';
import { deliverLeaguePushes, type PushStateStore } from '../engine/draftPush';
import { OFFSEASON_STEP_MS } from '../engine/offseasonClock';
import { getSeasonPhase } from '../engine/playoffs';
import { stepSharedLeague } from '../engine/sharedLeagueStep';
import type { GameSimulationResult } from '../engine/simulateGame';
import {
  pauseIdleLeagueIfIdle,
  recordLeagueResumeAction,
  resumeIdleLeagueOnAction,
} from '../engine/teamControl';
import type { LeagueSnapshot } from '../engine/types';
import {
  fetchSharedBoxScoreIds,
  fetchSharedBoxScores,
  hasBoxScoreRows,
  pushSharedBoxScores,
} from './cloudBoxScores';
import { buildCloudStateJson, snapshotFromCloudRow, type CloudLeagueRow } from './cloudState';
import { deleteExpiredIdleLeagues, deleteStaleAnonymousUsers } from './idleLeagueSweep';
import { migrateSnapshot } from './migrations';

/** Operator-only clock actions for a single-league Node run. */
export interface ClockOperatorFlags {
  pause?: boolean;
  resume?: boolean;
  advanceOnce?: boolean;
}

export interface LeagueClockContext {
  client: SupabaseClient;
  /** Push dedupe state; null disables push delivery (Node runner without a state path). */
  pushStore: PushStateStore | null;
  now: number;
  /** Shared deadline so several leagues cannot overrun one invocation. */
  deadlineMs: number;
  pushRoutesJson?: string;
  operator?: ClockOperatorFlags;
  log: (line: string) => void;
  error: (line: string) => void;
}

interface PgError {
  message?: string;
  code?: string;
  details?: string;
  hint?: string;
}

export function formatPgError(error: unknown): string {
  if (error && typeof error === 'object') {
    const e = error as PgError;
    return [e.message, e.code && `code=${e.code}`, e.details, e.hint].filter(Boolean).join(' | ');
  }
  return String(error);
}

async function tryDeliverPushes(
  ctx: LeagueClockContext,
  leagueId: string,
  snapshot: LeagueSnapshot
): Promise<void> {
  if (!ctx.pushStore) return;
  try {
    await deliverLeaguePushes(snapshot, ctx.pushStore, ctx.pushRoutesJson);
  } catch {
    ctx.log(`${leagueId}: league push delivery failed; retrying next tick`);
  }
}

export async function processLeagueRow(
  ctx: LeagueClockContext,
  row: CloudLeagueRow
): Promise<void> {
  const { client, now, deadlineMs, operator } = ctx;
  // Migrate old cloud rows on read: shared leagues may still be on an older
  // schema (missing motivation, legacy team directions, ...) and must be
  // stepped with the same data shape as the app.
  const original = migrateSnapshot(snapshotFromCloudRow(row, '', new Date(now).toISOString()));
  let snapshot = original;
  // A running row can still carry an idle deadline (a force push clears
  // clockPausedAt in state_json but cannot write the column). Clear it so
  // Settings does not show the league paused and joins do not shift days.
  const staleIdleDeadline = Boolean(row.idle_paused_at) && !original.league.clockPausedAt;
  if (!snapshot.players.length) {
    if (staleIdleDeadline) {
      const rev = row.rev ?? 0;
      const { error } = await client
        .from('leagues')
        .update({
          idle_paused_at: null,
          rev: rev + 1,
          updated_at: new Date(now).toISOString(),
        })
        .eq('id', row.id)
        .eq('rev', rev);
      if (error) throw new Error(formatPgError(error));
      ctx.log(`${row.id}: cleared stale idle deadline`);
    }
    return;
  }
  const expectedRev = row.rev ?? 0;
  if (operator?.pause) snapshot = setClockPaused(snapshot, true, now);
  if (operator?.resume) {
    const resumed = setClockPaused(snapshot, false, now);
    // An operator resume counts as a GM action for every claimed team so the
    // idle check does not pause the league again on the next tick.
    snapshot = resumed !== snapshot ? recordLeagueResumeAction(resumed, now) : resumed;
  }
  // Flag columns that disagree with state_json must be rewritten even when the
  // league is paused (otherwise the early return below would leave the row
  // selected for work on every tick).
  const pausedFlagStale =
    row.clock_paused !== undefined &&
    row.clock_paused !== Boolean(original.league.clockPausedAt);
  let changed =
    !original.league.serverManagedClock ||
    snapshot !== original ||
    staleIdleDeadline ||
    pausedFlagStale;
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
  // payload IS the legacy blob, so the next write must be a full one — it
  // creates the per-game rows and clears the payload column.
  let payloadMigration = false;
  const newBoxIds: string[] = [];
  const sideBoxIds = () => fetchSharedBoxScoreIds(client, row.id).catch(() => null);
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
  // Any claimed GM's action after an idle pause revives the league. Runs
  // before clock commands so a fresh manual pause cannot be undone by a stale
  // idle timestamp, and before the paused early-return so non-commissioners
  // can keep the league alive.
  let revivedIdlePause = false;
  if (
    snapshot.league.clockPausedAt &&
    row.idle_paused_at &&
    !operator?.pause &&
    !operator?.resume
  ) {
    const revived = resumeIdleLeagueOnAction(snapshot, row.idle_paused_at, now);
    if (revived.revived) {
      snapshot = revived.snapshot;
      revivedIdlePause = true;
      changed = true;
      ctx.log(`${row.id}: resumed (GM action after idle pause)`);
    }
  }
  // In-app commissioner commands ride the same compare-and-swap push.
  let forceAdvance = operator?.advanceOnce ?? false;
  let fastForward = false;
  const applied = applyClockCommand(snapshot, now);
  if (applied.consumed) {
    snapshot = applied.snapshot;
    changed = true;
    forceAdvance = forceAdvance || applied.advance;
    fastForward = fastForward || applied.fastForward;
  }
  const advanceDraft = () => {
    const draft = advanceDraftPicks(snapshot, now);
    snapshot = draft.snapshot;
    if (draft.changed) changed = true;
  };
  const controlOnly = Boolean(operator?.pause || operator?.resume);
  if (snapshot.league.clockPausedAt && !changed) return;
  if (!snapshot.league.clockPausedAt && !controlOnly) {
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
      deadlineMs,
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
      ctx.log(`${row.id}: shared box scores unreadable; retry next tick`);
      return;
    }
    snapshot = catchUp.snapshot;
    if (catchUp.steps > 0) changed = true;
    if (catchUp.newBoxIds.length) {
      boxesChanged = true;
      newBoxIds.push(...catchUp.newBoxIds);
    }
    if (catchUp.timedOut) {
      ctx.log(`${row.id}: catch-up time budget reached; resumes next tick`);
    }
  }
  // Idle-league cleanup: a season that ends with no GM action pauses the
  // league; the sweep below deletes it after 10 paused days.
  let idlePaused = false;
  if (!snapshot.league.clockPausedAt && !controlOnly) {
    const idle = pauseIdleLeagueIfIdle(snapshot, now);
    if (idle.idlePaused) {
      snapshot = idle.snapshot;
      idlePaused = true;
      changed = true;
      ctx.log(`${row.id}: paused (no GM action in season ${snapshot.league.seasonYear})`);
    }
  }
  if (operator?.advanceOnce && snapshot.league.clockPausedAt) {
    throw new Error('Resume the clock before advancing.');
  }
  if (!changed) {
    if (!snapshot.league.clockPausedAt) await tryDeliverPushes(ctx, row.id, snapshot);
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
    // A manual pause never inherits an old idle deadline, and an unpaused
    // row clears it (a stale "Keep Mine" push can clear clockPausedAt).
    idle_paused_at: !snapshot.league.clockPausedAt
      ? null
      : idlePaused
        ? new Date(now).toISOString()
        : row.clock_paused === true && !revivedIdlePause
          ? (row.idle_paused_at ?? null)
          : null,
    rev: expectedRev + 1,
    updated_at: new Date(now).toISOString(),
  }).eq('id', row.id).eq('rev', expectedRev).select('rev').maybeSingle();
  if (error) throw new Error(formatPgError(error));
  if (!data) {
    ctx.log(`${row.id}: changed during processing; retry on next tick`);
    return;
  }
  ctx.log(`${row.id}: clock updated`);
  if (boxesChanged) {
    const pushed = await pushSharedBoxScores(
      client,
      row.id,
      snapshot.sharedBoxScores ?? {},
      boxMigration || payloadMigration || !newBoxIds.length ? undefined : newBoxIds
    );
    if (!pushed.ok) ctx.log(`${row.id}: shared box score write failed; retrying next tick`);
  }
  if (!snapshot.league.clockPausedAt) await tryDeliverPushes(ctx, row.id, snapshot);
}

/** Rows that can need work this tick: due sim, live draft, pending command, idle-paused (for revive), or recently updated. */
export function dueLeaguesFilter(nowIso: string, recentIso: string): string {
  return [
    `and(clock_paused.eq.false,next_sim_timestamp.lte."${nowIso}")`,
    'and(clock_paused.eq.false,draft_active.eq.true)',
    'clock_command_pending.eq.true',
    // Idle-paused leagues are scanned every tick so a GM action revives them
    // even when the push's short updated_at window has passed.
    'idle_paused_at.not.is.null',
    `updated_at.gte."${recentIso}"`,
  ].join(',');
}

/**
 * Processes every league that can need work this tick, then runs the idle
 * deletion sweep and the daily stale anonymous-user cleanup.
 */
export async function processDueLeagues(ctx: LeagueClockContext): Promise<void> {
  const nowIso = new Date(ctx.now).toISOString();
  // Escape hatch: any row written in the last 10 minutes is scanned even when
  // the flag columns say "no work". Clients on builds that predate the flag
  // columns push clock commands into state_json without setting
  // clock_command_pending — without this, a resume command on a paused league
  // would never be seen. Processing the row rewrites the flags correctly.
  const recentIso = new Date(ctx.now - 10 * 60 * 1000).toISOString();
  const filter = dueLeaguesFilter(nowIso, recentIso);
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await ctx.client
      .from('leagues')
      .select('*')
      .or(filter)
      .order('id')
      .range(offset, offset + 99);
    if (error) throw new Error(formatPgError(error));
    const rows = (data ?? []) as unknown as CloudLeagueRow[];
    for (const row of rows) await processLeagueRow(ctx, row);
    if (rows.length < 100) break;
  }
  for (const line of await deleteExpiredIdleLeagues(ctx.client, ctx.now)) ctx.log(line);
  try {
    for (const line of await deleteStaleAnonymousUsers(ctx.client, ctx.now)) ctx.log(line);
  } catch (err) {
    ctx.error(`anonymous user cleanup failed: ${formatPgError(err)}`);
  }
}
