/// <reference types="node" />
/**
 * Achievements: derived from history, awards, trades and schedule streaks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { computeAchievements } from '../src/engine/achievements';
import type { ScheduledGame, SeasonHistoryEntry } from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

function hist(
  seasonYear: number,
  championTeamId: string,
  userPlayoffResult: string,
  userRecord = '45-37'
): SeasonHistoryEntry {
  return {
    seasonYear,
    championTeamId,
    championName: `${championTeamId} Champions`,
    runnerUpName: 'Loser Club',
    finalsScore: '4-2',
    mvpPlayerId: 'mvp',
    mvpName: 'Mvp Player',
    mvpStatsLine: '30.0 PPG',
    userRecord,
    userPlayoffResult,
  };
}

function game(
  id: string,
  gameDay: number,
  homeTeamId: string,
  awayTeamId: string,
  homeScore: number,
  awayScore: number
): ScheduledGame {
  return { id, gameDay, homeTeamId, awayTeamId, played: true, homeScore, awayScore };
}

const byId = (snapshot: Parameters<typeof computeAchievements>[0], id: string) => {
  const a = computeAchievements(snapshot).find((x) => x.id === id);
  assert.ok(a, `missing achievement ${id}`);
  return a;
};

test('achievements: fresh league has everything locked', () => {
  const snapshot = makeSnapshotShell([makeTeam('UT'), makeTeam('OT')], []);
  const all = computeAchievements(snapshot);
  assert.ok(all.length >= 10);
  assert.ok(all.every((a) => !a.unlocked));
});

test('achievements: title unlocks first-title and playoff-berth, not dynasty', () => {
  const snapshot = makeSnapshotShell([makeTeam('UT'), makeTeam('OT')], [], {
    history: [hist(2026, 'UT', 'Champions')],
  });
  assert.equal(byId(snapshot, 'first-title').unlocked, true);
  assert.equal(byId(snapshot, 'first-title').detail, '2026 season');
  assert.equal(byId(snapshot, 'playoff-berth').unlocked, true);
  assert.equal(byId(snapshot, 'conf-finals').unlocked, true);
  assert.equal(byId(snapshot, 'dynasty').unlocked, false);
  assert.equal(byId(snapshot, 'dynasty').progress?.current, 1);
});

test('achievements: three titles unlock dynasty with progress', () => {
  const snapshot = makeSnapshotShell([makeTeam('UT'), makeTeam('OT')], [], {
    history: [
      hist(2026, 'UT', 'Champions'),
      hist(2025, 'UT', 'Champions'),
      hist(2024, 'UT', 'Lost in the Finals'),
    ],
  });
  const dynasty = byId(snapshot, 'dynasty');
  assert.equal(dynasty.unlocked, true);
  assert.equal(dynasty.progress?.current, 3);
  // Two Finals losses + one title = 3 finals appearances → finals-regular unlocks
  assert.equal(byId(snapshot, 'finals-regular').unlocked, true);
});

test('achievements: play-in loss is not a berth; conf finals counts as one', () => {
  const snapshot = makeSnapshotShell([makeTeam('UT'), makeTeam('OT')], [], {
    history: [
      hist(2026, 'OT', 'Lost in the Play-In'),
      hist(2025, 'OT', 'Lost in the Conference Finals'),
    ],
  });
  // Only the Conference Finals season counts as a berth (1 of 2 seasons).
  assert.equal(byId(snapshot, 'playoff-berth').unlocked, true);
  assert.equal(byId(snapshot, 'playoff-berth').detail, '1 berths');
  assert.equal(byId(snapshot, 'conf-finals').unlocked, true);
});

test('achievements: win streak uses best run, not current', () => {
  const teams = [makeTeam('UT'), makeTeam('OT')];
  const schedule: ScheduledGame[] = [];
  // 10 straight UT wins, then a loss to end the current streak
  for (let i = 1; i <= 10; i++) {
    schedule.push(game(`w${i}`, i, 'UT', 'OT', 100, 90));
  }
  schedule.push(game('l1', 11, 'OT', 'UT', 100, 90)); // UT loses (away 90 < 100)
  const snapshot = makeSnapshotShell(teams, [], { schedule });
  const streak = byId(snapshot, 'win-streak');
  assert.equal(streak.unlocked, true);
  assert.equal(streak.progress?.current, 10);
  assert.equal(streak.detail, 'best: 10');
});

test('achievements: current streak below best still unlocks on best', () => {
  const teams = [makeTeam('UT'), makeTeam('OT')];
  const schedule: ScheduledGame[] = [];
  for (let i = 1; i <= 12; i++) {
    schedule.push(game(`w${i}`, i, 'UT', 'OT', 100, 90));
  }
  schedule.push(game('l1', 13, 'UT', 'OT', 90, 100));
  schedule.push(game('l2', 14, 'UT', 'OT', 90, 100));
  const snapshot = makeSnapshotShell(teams, [], { schedule });
  assert.equal(byId(snapshot, 'win-streak').unlocked, true);
  assert.equal(byId(snapshot, 'win-streak').detail, 'best: 12');
});

test('achievements: 50-win season via history record', () => {
  const snapshot = makeSnapshotShell([makeTeam('UT'), makeTeam('OT')], [], {
    history: [hist(2025, 'OT', 'Missed the playoffs', '55-27')],
  });
  const fifty = byId(snapshot, 'fifty-win');
  assert.equal(fifty.unlocked, true);
  assert.equal(fifty.progress?.current, 50);
});

test('achievements: roster ROY and trades unlock builder achievements', () => {
  const roy = {
    ...makePlayer({ id: 'p1', teamId: 'UT', ovr: 80 }),
    awards: { mvps: 0, finalsMvps: 0, championships: 0, roy: 1 },
  };
  const snapshot = makeSnapshotShell([makeTeam('UT'), makeTeam('OT')], [roy], {
    tradeHistory: [
      { id: 't1', seasonYear: 2026, gameDay: 10, summary: 'A for B', kind: 'two-team' as const },
      { id: 't2', seasonYear: 2026, gameDay: 20, summary: 'Three way', kind: 'three-team' as const },
    ],
  });
  assert.equal(byId(snapshot, 'roy').unlocked, true);
  assert.equal(byId(snapshot, 'trades-10').unlocked, false);
  assert.equal(byId(snapshot, 'trades-10').progress?.current, 2);
  assert.equal(byId(snapshot, 'three-team').unlocked, true);
});
