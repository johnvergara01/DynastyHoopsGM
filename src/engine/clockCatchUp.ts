import { OFFSEASON_STEP_MS } from './offseasonClock';
import { getSeasonPhase } from './playoffs';
import { stepSharedDraft, stepSharedLeague } from './sharedLeagueStep';
import type { GameSimulationResult } from './simulateGame';
import type { LeagueSnapshot } from './types';

/**
 * Most due clock steps a scheduled runner advances for one league in one tick.
 * An idle league catches up much faster than one step per minute; any leftover
 * due steps stay due and resume on the next tick.
 */
export const CLOCK_CATCH_UP_MAX_STEPS = 30;

/** Soft catch-up time budget for one league in one tick. */
export const CLOCK_CATCH_UP_BUDGET_MS = 15_000;

/** Total catch-up time one scheduled tick may spend across all leagues. */
export const CLOCK_TICK_BUDGET_MS = 20_000;

export interface ClockCatchUpOptions {
  /** Tick time (ms); forced steps and due checks compare against it. */
  nowMs: number;
  /** Leading forced commissioner steps (fastForward 5 in season, advance 1). */
  forcedSteps?: number;
  maxSteps?: number;
  budgetMs?: number;
  /** Wall-clock deadline shared by every league in one scheduled tick. */
  deadlineMs?: number;
  /** Wall clock, injectable for tests. Defaults to Date.now. */
  wallNowMs?: () => number;
  /**
   * Loads shared box scores before the first game-day step and merges them into
   * the working snapshot (once per tick). Return null to abort the league tick.
   */
  loadBoxes?: () =>
    | Promise<Record<string, GameSimulationResult> | null>
    | Record<string, GameSimulationResult>
    | null;
  /** Called after every simulated step (e.g. auto-resolve CPU draft picks). */
  afterStep?: (snapshot: LeagueSnapshot, wallNowMs: number) => LeagueSnapshot;
}

export interface ClockCatchUpResult {
  snapshot: LeagueSnapshot;
  steps: number;
  newBoxIds: string[];
  /** Normal catch-up stopped on the per-league or tick-wide time budget. */
  timedOut: boolean;
  /** loadBoxes returned null; the caller must leave the row unchanged. */
  aborted: boolean;
}

/** Auto-resolve any draft slots that are ready (CPU picks) without a game step. */
export function advanceDraftPicks(
  snapshot: LeagueSnapshot,
  nowMs: number
): { snapshot: LeagueSnapshot; changed: boolean } {
  let current = snapshot;
  let changed = false;
  for (let i = 0; i < 100; i++) {
    const step = stepSharedDraft(current, nowMs);
    if (!step.changed) break;
    current = step.snapshot;
    changed = true;
  }
  return { snapshot: current, changed };
}

/**
 * Run the shared league's due clock steps for one tick (shared by the Edge
 * runner, the Node runner and tests). Forced commissioner steps run first and
 * ignore time budgets. Normal catch-up steps stop after CLOCK_CATCH_UP_MAX_STEPS,
 * the per-league budget, or the tick-wide deadline; leftover due steps keep
 * their past nextSimTimestamp so the next tick resumes them. Time checks run
 * only after confirming that another step is actually due.
 */
export async function runClockCatchUp(
  initial: LeagueSnapshot,
  opts: ClockCatchUpOptions
): Promise<ClockCatchUpResult> {
  let snapshot = initial;
  const forcedSteps = Math.max(0, opts.forcedSteps ?? 0);
  const loopLimit = Math.max(opts.maxSteps ?? CLOCK_CATCH_UP_MAX_STEPS, forcedSteps);
  const budgetMs = opts.budgetMs ?? CLOCK_CATCH_UP_BUDGET_MS;
  const wallNow = opts.wallNowMs ?? Date.now;
  const startedAt = wallNow();
  const newBoxIds: string[] = [];
  let steps = 0;
  let timedOut = false;
  let aborted = false;
  let boxesLoaded = false;

  for (let i = 0; i < loopLimit; i++) {
    const forced = i < forcedSteps;
    const due = forced ? opts.nowMs : Date.parse(snapshot.league.nextSimTimestamp);
    if (!Number.isFinite(due) || due > opts.nowMs || snapshot.offseason?.phase === 'draft') break;
    if (!forced) {
      const wall = wallNow();
      const outOfTime = i > 0 && wall - startedAt > budgetMs;
      const pastTickDeadline = opts.deadlineMs !== undefined && wall > opts.deadlineMs;
      if (outOfTime || pastTickDeadline) {
        timedOut = true;
        break;
      }
    }
    // Game-day steps merge new results into the last-120 shared box scores,
    // so the stored payload must load into THIS snapshot before the first such
    // step. Checked per step because an offseason step can start a new season
    // mid-loop; boxes load at most once per tick so later steps keep earlier
    // days' results.
    const phase = getSeasonPhase(snapshot);
    if ((phase === 'regular' || phase === 'playoffs') && opts.loadBoxes && !boxesLoaded) {
      const loaded = await opts.loadBoxes();
      if (loaded === null) {
        aborted = true;
        break;
      }
      boxesLoaded = true;
      if (Object.keys(loaded).length) {
        snapshot = {
          ...snapshot,
          sharedBoxScores: { ...(snapshot.sharedBoxScores ?? {}), ...loaded },
        };
      }
    }
    const step = stepSharedLeague(snapshot, due);
    if (!step.simulated) break;
    if ('results' in step && step.results && Object.keys(step.results).length) {
      newBoxIds.push(...Object.keys(step.results));
    }
    const interval = step.snapshot.offseason
      ? OFFSEASON_STEP_MS
      : Math.max(1, snapshot.league.simIntervalHours) * 3600000;
    snapshot = {
      ...step.snapshot,
      league: { ...step.snapshot.league, nextSimTimestamp: new Date(due + interval).toISOString() },
    };
    steps++;
    if (opts.afterStep) snapshot = opts.afterStep(snapshot, wallNow());
  }
  return { snapshot, steps, newBoxIds, timedOut, aborted };
}
