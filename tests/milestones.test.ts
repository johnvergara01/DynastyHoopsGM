/// <reference types="node" />
/**
 * Milestones: a Play-In loss is not a playoff berth.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { computeMilestones } from '../src/engine/milestones';
import type { SeasonHistoryEntry } from '../src/engine/types';
import { makeSnapshotShell, makeTeam } from './helpers';

function hist(
  seasonYear: number,
  championTeamId: string,
  userPlayoffResult: string
): SeasonHistoryEntry {
  return {
    seasonYear,
    championTeamId,
    championName: `${championTeamId} Champions`,
    runnerUpName: 'Loser Club',
    finalsScore: '4-2',
    mvpPlayerId: 'mvp',
    mvpName: 'Mvp Player',
    mvpStatsLine: '30.0 PPG / 8.0 RPG / 7.0 APG',
    userRecord: '50-32',
    userPlayoffResult,
  };
}

test('computeMilestones: Play-In losses do not count as playoff berths', () => {
  const teams = [makeTeam('UT', { wins: 38, losses: 44 }), makeTeam('OT', { wins: 50, losses: 32 })];
  const snapshot = makeSnapshotShell(teams, [], {
    history: [
      hist(2026, 'OT', 'Lost in the Play-In'),
      hist(2025, 'OT', 'Lost in the First Round'),
      hist(2024, 'OT', 'Lost in the Finals'),
      hist(2023, 'OT', 'Missed the playoffs'),
    ],
  });
  const milestones = computeMilestones(snapshot);
  const berths = milestones.find((m) => m.title.endsWith('playoff berths') || m.title.endsWith('playoff berth'));
  assert.ok(berths);
  assert.equal(berths.title, '2 playoff berths');
  assert.equal(berths.detail, 'Out of 4 completed seasons');
});

test('computeMilestones: only a Play-In loss gives no playoff berth milestone', () => {
  const teams = [makeTeam('UT'), makeTeam('OT')];
  const snapshot = makeSnapshotShell(teams, [], {
    history: [hist(2026, 'OT', 'Lost in the Play-In')],
  });
  const milestones = computeMilestones(snapshot);
  assert.ok(!milestones.some((m) => m.title.includes('playoff berth')));
});

test('computeMilestones: titles still count as berths alongside a Play-In loss', () => {
  const teams = [makeTeam('UT'), makeTeam('OT')];
  const snapshot = makeSnapshotShell(teams, [], {
    history: [
      hist(2026, 'UT', 'Champions'),
      hist(2025, 'OT', 'Lost in the Play-In'),
    ],
  });
  const milestones = computeMilestones(snapshot);
  const berths = milestones.find((m) => m.title.includes('playoff berth'));
  assert.ok(berths);
  assert.equal(berths.title, '1 playoff berth');
  assert.equal(berths.detail, 'Out of 2 completed seasons');
});
