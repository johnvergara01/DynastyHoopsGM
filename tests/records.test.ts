/// <reference types="node" />
/**
 * Records book tests: all-time records derived from season history.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { computeHistoryRecords } from '../src/engine/records';
import type { SeasonHistoryEntry } from '../src/engine/types';

function entry(
  overrides: Partial<SeasonHistoryEntry> &
    Pick<
      SeasonHistoryEntry,
      'seasonYear' | 'championName' | 'runnerUpName' | 'mvpName' | 'userRecord'
    >
): SeasonHistoryEntry {
  return {
    // Derive stable ids from the display names unless a test overrides them.
    championTeamId: `T-${overrides.championName}`,
    finalsScore: '4-0',
    mvpPlayerId: `p-${overrides.mvpName}`,
    mvpStatsLine: '30.0 PPG',
    ...overrides,
  };
}

test('computeHistoryRecords: empty history returns empty lists', () => {
  assert.deepEqual(computeHistoryRecords([]), {
    teamTitles: [],
    finalsAppearances: [],
    mvpAwards: [],
    bestUserSeasons: [],
  });
});

test('computeHistoryRecords: counts titles, finals appearances and MVPs with tie ordering', () => {
  const history: SeasonHistoryEntry[] = [
    entry({ seasonYear: 2026, championName: 'Alpha', runnerUpName: 'Beta', mvpName: 'Star A', userRecord: '50-32' }),
    entry({ seasonYear: 2027, championName: 'Beta', runnerUpName: 'Alpha', mvpName: 'Star B', userRecord: '58-24' }),
    entry({ seasonYear: 2028, championName: 'Alpha', runnerUpName: 'Gamma', mvpName: 'Star A', userRecord: '45-37' }),
    entry({ seasonYear: 2029, championName: 'Delta', runnerUpName: 'Alpha', mvpName: 'Star A', userRecord: '60-22' }),
    entry({ seasonYear: 2030, championName: 'Gamma', runnerUpName: 'Delta', mvpName: 'Star B', userRecord: '41-41' }),
  ];
  const records = computeHistoryRecords(history);

  assert.deepEqual(records.teamTitles, [
    { name: 'Alpha', count: 2 },
    { name: 'Beta', count: 1 },
    { name: 'Delta', count: 1 },
    { name: 'Gamma', count: 1 },
  ]);
  assert.deepEqual(records.finalsAppearances, [
    { name: 'Alpha', count: 4 },
    { name: 'Beta', count: 2 },
    { name: 'Delta', count: 2 },
    { name: 'Gamma', count: 2 },
  ]);
  assert.deepEqual(records.mvpAwards, [
    { name: 'Star A', count: 3 },
    { name: 'Star B', count: 2 },
  ]);
});

test('computeHistoryRecords: ignores placeholder names (N/A, -)', () => {
  const history: SeasonHistoryEntry[] = [
    entry({ seasonYear: 2026, championName: 'Alpha', runnerUpName: 'N/A', mvpName: '-', userRecord: '50-32' }),
    entry({ seasonYear: 2027, championName: 'Beta', runnerUpName: 'N/A', mvpName: 'N/A', userRecord: '40-42' }),
  ];
  const records = computeHistoryRecords(history);

  assert.deepEqual(records.teamTitles, [
    { name: 'Alpha', count: 1 },
    { name: 'Beta', count: 1 },
  ]);
  assert.deepEqual(records.finalsAppearances, [
    { name: 'Alpha', count: 1 },
    { name: 'Beta', count: 1 },
  ]);
  assert.deepEqual(records.mvpAwards, []);
});

test('computeHistoryRecords: skips blank names and counts a team once per Finals', () => {
  const history: SeasonHistoryEntry[] = [
    entry({ seasonYear: 2026, championName: 'Alpha', runnerUpName: 'Alpha', mvpName: '  ', userRecord: '10-72' }),
    entry({ seasonYear: 2027, championName: '   ', runnerUpName: 'Beta', mvpName: '', userRecord: '20-62' }),
  ];
  const records = computeHistoryRecords(history);

  assert.deepEqual(records.teamTitles, [{ name: 'Alpha', count: 1 }]);
  assert.deepEqual(records.finalsAppearances, [
    { name: 'Alpha', count: 1 },
    { name: 'Beta', count: 1 },
  ]);
  assert.deepEqual(records.mvpAwards, []);
});

test('computeHistoryRecords: groups by team/player id, not display name, and shows the latest name', () => {
  const history: SeasonHistoryEntry[] = [
    // Same id renamed across seasons: one team, newest name shown.
    entry({
      seasonYear: 2026,
      championName: 'Old City',
      championTeamId: 'T1',
      runnerUpName: 'Rival',
      mvpName: 'Old Star',
      mvpPlayerId: 'P1',
      userRecord: '50-32',
    }),
    entry({
      seasonYear: 2027,
      championName: 'New City',
      championTeamId: 'T1',
      runnerUpName: 'Rival',
      mvpName: 'New Star',
      mvpPlayerId: 'P1',
      userRecord: '51-31',
    }),
    // Same display name, different ids: separate entries.
    entry({
      seasonYear: 2028,
      championName: 'Twin City',
      championTeamId: 'T2',
      runnerUpName: 'Other',
      mvpName: 'Same Name',
      mvpPlayerId: 'P2',
      userRecord: '40-42',
    }),
    entry({
      seasonYear: 2029,
      championName: 'Twin City',
      championTeamId: 'T3',
      runnerUpName: 'Other',
      mvpName: 'Same Name',
      mvpPlayerId: 'P3',
      userRecord: '41-41',
    }),
  ];
  const records = computeHistoryRecords(history);

  assert.deepEqual(records.teamTitles, [
    { name: 'New City', count: 2 },
    { name: 'Twin City', count: 1 },
    { name: 'Twin City', count: 1 },
  ]);
  assert.deepEqual(records.mvpAwards, [
    { name: 'New Star', count: 2 },
    { name: 'Same Name', count: 1 },
    { name: 'Same Name', count: 1 },
  ]);
  // Finals stay name-based: the two "Twin City" titles add up there, and the
  // renamed team's old and new names each keep their own Finals appearances.
  assert.deepEqual(records.finalsAppearances, [
    { name: 'Other', count: 2 },
    { name: 'Rival', count: 2 },
    { name: 'Twin City', count: 2 },
    { name: 'New City', count: 1 },
    { name: 'Old City', count: 1 },
  ]);
});

test('computeHistoryRecords: falls back to names when ids are blank and sorts ties by code unit', () => {
  const history: SeasonHistoryEntry[] = [
    entry({
      seasonYear: 2026,
      championName: 'Beta',
      championTeamId: '  ',
      runnerUpName: 'Zed',
      mvpName: 'Player One',
      mvpPlayerId: '',
      userRecord: '50-32',
    }),
    entry({
      seasonYear: 2027,
      championName: 'alpha',
      championTeamId: '',
      runnerUpName: 'Zed',
      mvpName: 'Player Two',
      mvpPlayerId: '   ',
      userRecord: '50-32',
    }),
  ];
  const records = computeHistoryRecords(history);

  // Code-unit order puts uppercase 'Beta' before lowercase 'alpha' on every device.
  assert.deepEqual(records.teamTitles, [
    { name: 'Beta', count: 1 },
    { name: 'alpha', count: 1 },
  ]);
  assert.deepEqual(records.mvpAwards, [
    { name: 'Player One', count: 1 },
    { name: 'Player Two', count: 1 },
  ]);
});

test('computeHistoryRecords: orders best user seasons, skips malformed records and caps at five', () => {
  const history: SeasonHistoryEntry[] = [
    entry({ seasonYear: 2026, championName: 'A', runnerUpName: 'B', mvpName: 'M', userRecord: '50-32' }),
    entry({ seasonYear: 2027, championName: 'A', runnerUpName: 'B', mvpName: 'M', userRecord: '58-24' }),
    entry({ seasonYear: 2028, championName: 'A', runnerUpName: 'B', mvpName: 'M', userRecord: '58-24' }),
    entry({ seasonYear: 2029, championName: 'A', runnerUpName: 'B', mvpName: 'M', userRecord: '41-41' }),
    entry({ seasonYear: 2030, championName: 'A', runnerUpName: 'B', mvpName: 'M', userRecord: '60-22' }),
    entry({ seasonYear: 2031, championName: 'A', runnerUpName: 'B', mvpName: 'M', userRecord: '10-72' }),
    entry({ seasonYear: 2032, championName: 'A', runnerUpName: 'B', mvpName: 'M', userRecord: 'not-a-record' }),
    entry({ seasonYear: 2033, championName: 'A', runnerUpName: 'B', mvpName: 'M', userRecord: '' }),
    entry({ seasonYear: 2034, championName: 'A', runnerUpName: 'B', mvpName: 'M', userRecord: '30-20-1' }),
    entry({ seasonYear: 2035, championName: 'A', runnerUpName: 'B', mvpName: 'M', userRecord: '   ' }),
  ];
  const before = JSON.stringify(history);
  const records = computeHistoryRecords(history);

  assert.deepEqual(records.bestUserSeasons, [
    { seasonYear: 2030, record: '60-22', wins: 60, losses: 22 },
    { seasonYear: 2028, record: '58-24', wins: 58, losses: 24 },
    { seasonYear: 2027, record: '58-24', wins: 58, losses: 24 },
    { seasonYear: 2026, record: '50-32', wins: 50, losses: 32 },
    { seasonYear: 2029, record: '41-41', wins: 41, losses: 41 },
  ]);
  // Input history is not mutated.
  assert.equal(JSON.stringify(history), before);
});
