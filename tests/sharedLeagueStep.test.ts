/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import { stepSharedLeague, withLeagueRandom } from '../src/engine/sharedLeagueStep';
import { runClockCatchUp } from '../src/engine/clockCatchUp';
import type { GameSimulationResult } from '../src/engine/simulateGame';
import { createFreshLeagueSnapshot } from '../src/storage/leagueFactory';
import { withSeededRandom } from './helpers';

/** Tick time `dueDays` whole days after the league's first due step. */
function dueNowMs(snapshot: ReturnType<typeof createFreshLeagueSnapshot>, dueDays: number): number {
  const firstDue = Date.parse(snapshot.league.nextSimTimestamp);
  const intervalMs = Math.max(1, snapshot.league.simIntervalHours) * 3600 * 1000;
  return firstDue + dueDays * intervalMs - 1;
}

test('shared league ticks agree across devices', () => {
  const league = withSeededRandom(1234, () => createFreshLeagueSnapshot());
  const teams = league.teams.map((t, i) => i < 2 ? { ...t, ownerUserId: 'gm-' + i } : t);
  const due = Date.parse(league.league.nextSimTimestamp);
  const a = stepSharedLeague({ ...league, teams, userTeamId: teams[0].id }, due);
  const b = stepSharedLeague({ ...league, teams, userTeamId: teams[1].id }, due);
  assert.equal(a.simulated, true);
  assert.deepEqual({ ...a.snapshot, userTeamId: '' }, { ...b.snapshot, userTeamId: '' });
  assert.ok(Object.keys(a.snapshot.sharedBoxScores ?? {}).length > 0);
});

test('server clock catches up more than five due days in one tick', async () => {
  const league = withSeededRandom(1234, () => createFreshLeagueSnapshot());
  const dueDays = 12;
  const nowMs = dueNowMs(league, dueDays);
  const result = await runClockCatchUp(league, { nowMs, wallNowMs: () => 0 });
  assert.equal(result.steps, dueDays, 'all 12 due days advance in one tick');
  assert.equal(result.snapshot.league.currentGameDay, 1 + dueDays);
  assert.equal(result.timedOut, false);
  assert.ok(result.newBoxIds.length > 0);
  assert.ok(Date.parse(result.snapshot.league.nextSimTimestamp) > nowMs);
});

test('catch-up stops at the 30-step cap and leaves leftover due days for the next tick', async () => {
  const league = withSeededRandom(1234, () => createFreshLeagueSnapshot());
  const dueDays = 35;
  const nowMs = dueNowMs(league, dueDays);
  const first = await runClockCatchUp(league, { nowMs, wallNowMs: () => 0 });
  assert.equal(first.steps, 30, 'hard cap is 30 steps per league per tick');
  assert.equal(first.timedOut, false, 'hitting the step cap is not a timeout');
  assert.ok(
    Date.parse(first.snapshot.league.nextSimTimestamp) <= nowMs,
    'leftover due step keeps a past timestamp so the next tick resumes'
  );
  const second = await runClockCatchUp(first.snapshot, { nowMs, wallNowMs: () => 0 });
  assert.equal(second.steps, 5, 'the next tick finishes the remaining 5 due days');
  assert.equal(second.snapshot.league.currentGameDay, 1 + dueDays);
  assert.equal(second.timedOut, false);
  assert.ok(Date.parse(second.snapshot.league.nextSimTimestamp) > nowMs);
});

test('catch-up time budget stops slow normal steps but not forced steps or current leagues', async () => {
  const league = withSeededRandom(1234, () => createFreshLeagueSnapshot());
  const dueDays = 10;
  const nowMs = dueNowMs(league, dueDays);
  let calls = 0;
  const slowAfterFirstStep = () => (calls++ === 0 ? 0 : 20_000);
  const slow = await runClockCatchUp(league, { nowMs, wallNowMs: slowAfterFirstStep });
  assert.equal(slow.steps, 1, 'first step runs, then the budget stops the loop');
  assert.equal(slow.timedOut, true);
  assert.ok(Date.parse(slow.snapshot.league.nextSimTimestamp) <= nowMs, 'leftover stays due');

  // A league that is already current is not marked timed out by a late wall clock.
  calls = 0;
  const current = await runClockCatchUp(league, { nowMs: dueNowMs(league, 1), wallNowMs: slowAfterFirstStep });
  assert.equal(current.steps, 1);
  assert.equal(current.timedOut, false);

  // The tick-wide deadline stops normal steps, but a forced commissioner step still runs.
  const late = await runClockCatchUp(league, { nowMs, wallNowMs: () => 10_000, deadlineMs: 5_000 });
  assert.equal(late.steps, 0);
  assert.equal(late.timedOut, true);
  const forced = await runClockCatchUp(late.snapshot, {
    nowMs,
    forcedSteps: 1,
    wallNowMs: () => 10_000,
    deadlineMs: 5_000,
  });
  assert.equal(forced.steps, 1);
  assert.equal(forced.timedOut, false);
  assert.equal(forced.snapshot.league.currentGameDay, 2);
});

test('catch-up aborts without changes when shared box scores are unreadable', async () => {
  const league = withSeededRandom(1234, () => createFreshLeagueSnapshot());
  const nowMs = dueNowMs(league, 5);
  const result = await runClockCatchUp(league, {
    nowMs,
    wallNowMs: () => 0,
    loadBoxes: () => null,
  });
  assert.equal(result.aborted, true);
  assert.equal(result.steps, 0);
  assert.equal(result.snapshot, league);
});

test('catch-up loads stored box scores once and keeps earlier games across steps', async () => {
  const league = withSeededRandom(1234, () => createFreshLeagueSnapshot());
  const dueDays = 2;
  const nowMs = dueNowMs(league, dueDays);
  let loads = 0;
  const result = await runClockCatchUp(league, {
    nowMs,
    wallNowMs: () => 0,
    loadBoxes: () => {
      loads++;
      return { 'earlier-game': {} as GameSimulationResult };
    },
  });
  assert.equal(result.steps, dueDays);
  assert.equal(loads, 1, 'stored box scores load once per tick, not once per step');
  const kept = Object.keys(result.snapshot.sharedBoxScores ?? {});
  assert.ok(kept.includes('earlier-game'), 'earlier stored box scores survive multi-step catch-up');
  assert.ok(result.newBoxIds.length > 0);
  assert.ok(kept.includes(result.newBoxIds[0]), 'new games are merged into the stored window');
  assert.equal(kept.length, 1 + result.newBoxIds.length, 'stored games plus every new game');
});

test('league random stream is repeatable and restored after errors', () => {
  const original = Math.random;
  assert.equal(withLeagueRandom('tick', () => Math.random()), withLeagueRandom('tick', () => Math.random()));
  assert.throws(() => withLeagueRandom('tick', () => { throw new Error('stop'); }));
  assert.equal(Math.random, original);
});
