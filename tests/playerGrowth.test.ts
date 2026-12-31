/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LeagueSnapshot, SeasonHistoryEntry } from '../src/engine/types';
import {
  growthAccessibilityLabel,
  growthText,
  playerGrowth,
} from '../src/utils/playerGrowth';
import { buildGmCareerCard } from '../src/utils/shareCards';
import { makePlayer, makeRatings, makeSnapshotShell, makeTeam } from './helpers';

test('playerGrowth: computes the overall change from the season-start snapshot', () => {
  const player = {
    ...makePlayer({ id: 'p1', teamId: 'T1', ovr: 80, pot: 90 }),
    ratings: makeRatings(83, 90),
    seasonStartRatings: makeRatings(80, 90),
  };
  assert.deepEqual(playerGrowth(player), { start: 80, now: 83, delta: 3 });
  assert.equal(growthText(3), '▲ +3');
  assert.equal(growthText(-2), '▼ -2');
  assert.equal(growthText(0), '–');
  assert.equal(growthAccessibilityLabel(3), 'Up 3 from season start');
  assert.equal(growthAccessibilityLabel(-2), 'Down 2 from season start');
  assert.equal(growthAccessibilityLabel(0), 'No change from season start');
});

test('playerGrowth: returns null when no season-start snapshot exists', () => {
  const player = makePlayer({ id: 'p2', teamId: 'T1', ovr: 80 });
  assert.equal(playerGrowth(player), null);
});

test('buildGmCareerCard: summarizes record, titles, awards and top players', () => {
  const teams = [makeTeam('T1', { city: 'Metro', name: 'Dynamos' }), makeTeam('T2')];
  const star = {
    ...makePlayer({ id: 'T1-p1', teamId: 'T1', ovr: 92 }),
    firstName: 'Marcus',
    lastName: 'Reed',
    awards: { mvps: 1, finalsMvps: 1, championships: 1, roy: 1 },
  };
  const history: SeasonHistoryEntry[] = [
    {
      seasonYear: 2026,
      championTeamId: 'T2',
      championName: 'T2 Club',
      runnerUpName: 'Metro Dynamos',
      finalsScore: '4-2',
      mvpPlayerId: 'x',
      mvpName: 'Other Guy',
      mvpStatsLine: '30 PPG',
      userRecord: '50-32',
      teamRecords: { T1: '50-32', T2: '60-22' },
      teamPlayoffResults: { T1: 'Lost in the Finals', T2: 'Champions' },
    },
    {
      seasonYear: 2027,
      championTeamId: 'T1',
      championName: 'Metro Dynamos',
      runnerUpName: 'T2 Club',
      finalsScore: '4-1',
      mvpPlayerId: 'x',
      mvpName: 'Other Guy',
      mvpStatsLine: '30 PPG',
      userRecord: '62-20',
      teamRecords: { T1: '62-20', T2: '48-34' },
      teamPlayoffResults: { T1: 'Champions', T2: 'Lost in the First Round' },
    },
  ];
  const snapshot = makeSnapshotShell(teams, [star], {
    userTeamId: 'T1',
    history,
    hallOfFame: [
      {
        playerId: 'leg-1',
        name: 'Legacy Legend',
        position: 'SG',
        retiredYear: 2025,
        peakOverall: 90,
        careerGames: 900,
        careerPoints: 20000,
        careerRebounds: 5000,
        careerAssists: 4000,
        mvps: 2,
        finalsMvps: 1,
        championships: 2,
        teamId: 'T1',
      },
    ],
  });

  const card = buildGmCareerCard(snapshot);
  assert.equal(card.fileName, 'dynasty-hoops-gm-career.svg');
  assert.match(card.svg, /GM CAREER/);
  assert.match(card.svg, /112-52/);
  assert.match(card.svg, /68\.3%/);
  assert.match(card.svg, /Marcus Reed/);
  assert.match(card.svg, /Legacy Legend/);
  assert.match(card.text, /Metro Dynamos · 2 seasons/);
  assert.match(card.text, /Career record: 112-52 \(68\.3%\)/);
  assert.match(card.text, /Titles: 1 · Finals: 2 · Playoff trips: 2/);
  assert.match(card.text, /Best season: 2027 · 62-20/);
  assert.match(card.text, /Awards: 3 MVP · 2 FINALS MVP · 1 ROY/);
});

test('buildGmCareerCard: handles an empty history', () => {
  const teams = [makeTeam('T1', { city: 'Metro', name: 'Dynamos' })];
  const snapshot = makeSnapshotShell(teams, [makePlayer({ id: 'T1-p1', teamId: 'T1', ovr: 70 })], {
    userTeamId: 'T1',
  });
  const card = buildGmCareerCard(snapshot);
  assert.match(card.text, /0-0/);
  assert.match(card.text, /No completed seasons yet/);
  assert.match(card.svg, /No awards won yet/);
});

test('buildGmCareerCard: conference finals and Play-In exits are not Finals or trips', () => {
  const teams = [makeTeam('T1', { city: 'Metro', name: 'Dynamos' }), makeTeam('T2')];
  const history: SeasonHistoryEntry[] = [
    {
      seasonYear: 2026,
      championTeamId: 'T2',
      championName: 'T2 Club',
      runnerUpName: 'T2 Club',
      finalsScore: '4-0',
      mvpPlayerId: '',
      mvpName: '',
      mvpStatsLine: '',
      userRecord: '45-37',
      teamRecords: { T1: '45-37' },
      teamPlayoffResults: { T1: 'Lost in the Conference Finals' },
    },
    {
      seasonYear: 2027,
      championTeamId: 'T2',
      championName: 'T2 Club',
      runnerUpName: 'T2 Club',
      finalsScore: '4-0',
      mvpPlayerId: '',
      mvpName: '',
      mvpStatsLine: '',
      userRecord: '38-44',
      teamRecords: { T1: '38-44' },
      teamPlayoffResults: { T1: 'Lost in the Play-In' },
    },
  ];
  const snapshot = makeSnapshotShell(teams, [], { userTeamId: 'T1', history });
  const card = buildGmCareerCard(snapshot);
  assert.match(card.text, /Titles: 0 · Finals: 0 · Playoff trips: 1/);
});

test('buildGmCareerCard: includes the provisional Finals entry before history is saved', () => {
  const teams = [
    makeTeam('T1', { city: 'Metro', name: 'Dynamos', wins: 55, losses: 27 }),
    makeTeam('T2', { wins: 50, losses: 32 }),
  ];
  const snapshot = makeSnapshotShell(teams, [], {
    userTeamId: 'T1',
    history: [],
    playoffs: {
      seasonYear: 2026,
      round: 4,
      seeds: {},
      series: [
        {
          id: 'finals',
          round: 4,
          conference: 'Finals',
          slot: 0,
          highSeedId: 'T1',
          lowSeedId: 'T2',
          highWins: 4,
          lowWins: 2,
          winnerId: 'T1',
          games: [],
          playerStats: {},
        },
      ],
      championId: 'T1',
    } as unknown as NonNullable<LeagueSnapshot['playoffs']>,
  });
  const card = buildGmCareerCard(snapshot);
  assert.match(card.text, /Metro Dynamos · 1 season/);
  assert.match(card.text, /Titles: 1 · Finals: 1 · Playoff trips: 1/);
  assert.match(card.text, /Best season: 2026 · 55-27/);
});
