/// <reference types="node" />
/**
 * Engine/helper tests for small pure modules:
 *  - getPlayerArchetype: guard / wing / big skill labels and honest fallbacks
 *  - computeMilestones: seasonal entries, dynasty, berths, awards, HoF, best record
 *  - utils/grades ratingGrade boundaries and colors
 *  - utils/news newsItemKey and unreadNewsCount watermark rules
 *  - playoff presentation helpers: seriesStatusText, homeTeamForGame,
 *    getPlayoffSlate, roundName
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { getPlayerArchetype } from '../src/engine/archetype';
import { computeMilestones } from '../src/engine/milestones';
import {
  getPlayoffSlate,
  homeTeamForGame,
  roundName,
  seriesStatusText,
} from '../src/engine/playoffs';
import {
  RatingGrade,
  overallTierLabel,
  ratingGrade,
  ratingGradeColor,
  ratingValueColor,
} from '../src/utils/grades';
import { newsItemKey, unreadNewsCount } from '../src/utils/news';
import type {
  LeagueNewsItem,
  PlayoffSeries,
  PlayoffState,
  Player,
  PlayerRatings,
  Position,
  SeasonHistoryEntry,
} from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

// ---------------------------------------------------------------------------
// Archetypes
// ---------------------------------------------------------------------------

interface ArchOpts {
  overall?: number;
  age?: number;
  potential?: number;
  height?: number;
  secondary?: Position | null;
}

function archetypePlayer(
  pos: Position,
  skills: Partial<PlayerRatings> = {},
  opts: ArchOpts = {}
): Player {
  const p = makePlayer({
    id: 'arch',
    teamId: 'T',
    pos,
    ovr: 70,
    age: opts.age ?? 27,
    pot: opts.potential ?? 70,
  });
  return {
    ...p,
    heightInches: opts.height ?? 78,
    secondaryPosition: opts.secondary ?? null,
    ratings: { ...p.ratings, overall: opts.overall ?? 70, ...skills },
  };
}

interface ArchCase {
  skills?: Partial<PlayerRatings>;
  opts?: ArchOpts;
  expected: string;
}

function checkCases(pos: Position, cases: ArchCase[]) {
  for (const c of cases) {
    const p = archetypePlayer(pos, c.skills ?? {}, c.opts ?? {});
    assert.equal(
      getPlayerArchetype(p),
      c.expected,
      `${pos} ${JSON.stringify(c.skills ?? {})} ${JSON.stringify(c.opts ?? {})}`
    );
  }
}

test('getPlayerArchetype: guard labels combine skill style with overall tier', () => {
  checkCases('PG', [
    {
      expected: '2-Way MVP',
      skills: { finishing: 98, perimeterDefense: 96, steals: 96 },
      opts: { overall: 98 },
    },
    {
      expected: '2-Way Superstar',
      skills: { finishing: 88, perimeterDefense: 88, steals: 88 },
      opts: { overall: 90 },
    },
    {
      expected: '2-Way Rotation',
      skills: { passing: 88, ballHandling: 88, perimeterDefense: 84, steals: 84 },
    },
    { expected: '3&D Rotation', skills: { threePoint: 84, perimeterDefense: 84 } },
    {
      expected: 'Playmaking Rotation',
      skills: { passing: 83, ballHandling: 88, threePoint: 88 },
    },
    { expected: 'Floor General Rotation', skills: { passing: 88, ballHandling: 83 } },
    { expected: 'Lockdown Rotation', skills: { perimeterDefense: 88 } },
    { expected: 'Slasher Rotation', skills: { finishing: 88, speed: 83 } },
    { expected: 'Sharpshooting Rotation', skills: { threePoint: 88 } },
    { expected: 'Shot Creator Rotation', skills: { ballHandling: 88, midRange: 83 } },
    { expected: 'Spot-Up Rotation', skills: { threePoint: 83 } },
  ]);
});

test('getPlayerArchetype: wing labels combine skill style with overall tier', () => {
  checkCases('SF', [
    { expected: '3&D Rotation', skills: { threePoint: 84, perimeterDefense: 84 } },
    {
      expected: '2-Way Starter',
      skills: { finishing: 88, perimeterDefense: 88, steals: 88 },
      opts: { overall: 80 },
    },
    { expected: '2-Way Rotation', skills: { finishing: 88, perimeterDefense: 83 } },
    { expected: 'Lockdown Rotation', skills: { perimeterDefense: 88 } },
    { expected: 'Sharpshooting Rotation', skills: { threePoint: 88 } },
    { expected: 'Slasher Rotation', skills: { finishing: 88, speed: 83 } },
    { expected: 'Shot Creator Rotation', skills: { midRange: 88, ballHandling: 83 } },
    { expected: 'Spot-Up Rotation', skills: { threePoint: 83 } },
  ]);
});

test('getPlayerArchetype: big labels combine skill style with overall tier', () => {
  checkCases('C', [
    { expected: 'Stretch Defender Rotation', skills: { threePoint: 84, blocks: 88 } },
    {
      expected: '2-Way Starter',
      skills: { closeRange: 88, interiorDefense: 88 },
      opts: { overall: 80 },
    },
    { expected: 'Stretch Big Rotation', skills: { threePoint: 88 } },
    { expected: 'Rim Protector Rotation', skills: { blocks: 88 } },
    { expected: 'Glass Cleaner Rotation', skills: { defensiveRebounding: 88 } },
    { expected: 'Post Scorer Rotation', skills: { closeRange: 88, finishing: 83 } },
    { expected: 'Rim Runner Rotation', skills: { finishing: 88, vertical: 83 } },
    { expected: 'Defensive Anchor Rotation', skills: { interiorDefense: 83, defensiveRebounding: 83 } },
    {
      expected: '2-Way All-Star',
      skills: { closeRange: 88, interiorDefense: 88, blocks: 88 },
      opts: { overall: 87 },
    },
    {
      expected: '2-Way Superstar',
      skills: { closeRange: 88, interiorDefense: 88, blocks: 88 },
      opts: { overall: 90 },
    },
  ]);
});

test('getPlayerArchetype: overall tier follows the overall color bands', () => {
  const tierCases: [number, string][] = [
    [99, 'MVP'],
    [97, 'MVP'],
    [96, 'Superstar'],
    [90, 'Superstar'],
    [89, 'All-Star'],
    [83, 'All-Star'],
    [82, 'Starter'],
    [73, 'Starter'],
    [72, 'Rotation'],
    [66, 'Rotation'],
    [65, 'Reserve'],
    [54, 'Reserve'],
  ];
  for (const [ovr, tier] of tierCases) {
    assert.equal(overallTierLabel(ovr), tier, `overall ${ovr}`);
    // A pure scorer shows the tier word at every band.
    const p = archetypePlayer('SG', { threePoint: 88 }, { overall: ovr });
    assert.equal(getPlayerArchetype(p), `Sharpshooting ${tier}`, `overall ${ovr}`);
  }
});

test('getPlayerArchetype: honest fallbacks include the overall tier', () => {
  // Fallback ladder: upside -> energy -> balanced -> tier + position role.
  checkCases('PG', [
    { expected: 'Upside Rotation', opts: { age: 20, potential: 88 } },
    { expected: 'Energy Rotation', skills: { hustle: 82 } },
    { expected: 'Starter Guard', opts: { overall: 76 } },
    { expected: 'Rotation Guard' },
    { expected: 'Balanced Superstar', skills: { perimeterDefense: 60 }, opts: { overall: 92 } },
  ]);
  checkCases('SF', [
    { expected: 'Upside Rotation', opts: { age: 21, potential: 88 } },
    { expected: 'Energy Rotation', skills: { hustle: 82 } },
    { expected: 'Starter Wing', opts: { overall: 76 } },
    { expected: 'Rotation Wing' },
  ]);
  checkCases('PF', [
    { expected: 'Upside Rotation', opts: { age: 22, potential: 87 } },
    { expected: 'Rotation Big' },
  ]);
  assert.equal(getPlayerArchetype(archetypePlayer('C')), 'Rotation Big');

  // SG role depends on height and secondary position.
  assert.equal(getPlayerArchetype(archetypePlayer('SG', {}, { height: 76 })), 'Rotation Guard');
  assert.equal(getPlayerArchetype(archetypePlayer('SG', {}, { height: 78 })), 'Rotation Wing');
  assert.equal(
    getPlayerArchetype(archetypePlayer('SG', {}, { height: 74, secondary: 'SF' })),
    'Rotation Wing'
  );
  assert.equal(getPlayerArchetype(archetypePlayer('PG', {}, { height: 80 })), 'Rotation Guard');
});

// ---------------------------------------------------------------------------
// Milestones
// ---------------------------------------------------------------------------

function hist(
  seasonYear: number,
  championTeamId: string,
  userPlayoffResult: string,
  extra: Partial<SeasonHistoryEntry> = {}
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
    ...extra,
  };
}

test('computeMilestones: seasonal entries, dynasty, berths, awards, HoF and best record', () => {
  const teams = [
    makeTeam('UT', { wins: 60, losses: 22, city: 'User', name: 'Town' }),
    makeTeam('OT', { wins: 40, losses: 42, city: 'Other', name: 'Town' }),
  ];
  const awardPlayer: Player = {
    ...makePlayer({ id: 'star', teamId: 'UT', ovr: 90, jersey: 3 }),
    awards: { mvps: 1, finalsMvps: 1, championships: 2, roy: 1, dpoy: 1, allStar: 3, allNba: 1 },
  };
  const rival: Player = {
    ...makePlayer({ id: 'rival', teamId: 'OT', ovr: 90 }),
    awards: { mvps: 5, finalsMvps: 0, championships: 0 },
  };
  const history: SeasonHistoryEntry[] = [
    hist(2026, 'UT', 'Champions', { runnerUpName: 'Beta Bears' }),
    hist(2025, 'OT', 'Lost in the Finals', { finalsScore: '2-4', championName: 'Omega' }),
    hist(2024, 'OT', 'Lost in the Conference Finals', { championName: 'Omega' }),
    hist(2023, 'OT', 'Lost in the First Round', { championName: 'Omega' }),
    hist(2022, 'UT', 'Champions', { runnerUpName: 'Gamma' }),
    hist(2021, 'UT', 'Champions', { runnerUpName: 'Delta' }),
    hist(2020, 'OT', 'Missed the playoffs', { championName: 'Omega' }),
  ];
  const snapshot = makeSnapshotShell(teams, [awardPlayer, rival], {
    history,
    hallOfFame: [
      {
        playerId: 'old1',
        name: 'Old One',
        position: 'SG',
        retiredYear: 2018,
        peakOverall: 90,
        careerGames: 900,
        careerPoints: 20000,
        careerRebounds: 5000,
        careerAssists: 4000,
        mvps: 1,
        finalsMvps: 0,
        championships: 2,
        teamId: 'UT',
      },
      {
        playerId: 'old2',
        name: 'Old Two',
        position: 'C',
        retiredYear: 2019,
        peakOverall: 88,
        careerGames: 800,
        careerPoints: 16000,
        careerRebounds: 7000,
        careerAssists: 2000,
        mvps: 0,
        finalsMvps: 0,
        championships: 1,
        teamId: 'OT',
      },
    ],
  });

  const ms = computeMilestones(snapshot);
  const find = (title: string) => ms.find((m) => m.title === title);

  // Seasonal entries, newest first; first-round exits and missed playoffs add none.
  const seasonal = ms.filter((m) => m.seasonYear !== undefined);
  assert.deepEqual(
    seasonal.map((m) => m.title),
    [
      '2026 — League Champions',
      '2025 — Finals Appearance',
      '2024 — Conference Finals',
      '2022 — League Champions',
      '2021 — League Champions',
    ]
  );
  assert.equal(find('2026 — League Champions')?.detail, 'Finals: 4-2 vs Beta Bears');
  assert.equal(find('2025 — Finals Appearance')?.detail, 'Lost 2-4 to Omega');

  // Three titles -> dynasty; berths count every non-missed result.
  assert.ok(ms.some((m) => m.title.includes('3 championships') && m.title.includes('dynasty')));
  const berths = find('6 playoff berths');
  assert.ok(berths);
  assert.equal(berths.detail, 'Out of 7 completed seasons');

  // Roster award case only counts players on the user's team.
  const awards = find('Roster award case');
  assert.ok(awards?.detail);
  for (const part of ['1 MVP', '1 Finals MVP', '1 ROY', '1 DPOY', '3 All-Star', '1 All-NBA', '2 titles won']) {
    assert.ok(awards.detail.includes(part), `missing ${part} in ${awards.detail}`);
  }
  assert.ok(!awards.detail.includes('5 MVP'), 'rival awards must not count');

  assert.ok(ms.some((m) => m.title === '1 Hall of Famer developed'));
  assert.ok(ms.some((m) => m.title === 'Best record in the league'));

  // No duplicate milestone entries.
  const keys = ms.map((m) => `${m.icon}|${m.title}|${m.detail ?? ''}`);
  assert.equal(new Set(keys).size, keys.length);
});

test('computeMilestones: no dynasty below 3 titles, no best record under 20 games, blank is empty', () => {
  const twoTitles: SeasonHistoryEntry[] = [
    hist(2026, 'UT', 'Champions'),
    hist(2025, 'UT', 'Champions'),
    hist(2024, 'OT', 'Missed the playoffs', { championName: 'Omega' }),
  ];
  const shortSeasonTeams = [
    makeTeam('UT', { wins: 12, losses: 2 }),
    makeTeam('OT', { wins: 5, losses: 10 }),
  ];
  const ms = computeMilestones(makeSnapshotShell(shortSeasonTeams, [], { history: twoTitles }));
  assert.ok(!ms.some((m) => m.title.includes('dynasty')), 'two titles is not a dynasty');
  assert.ok(
    !ms.some((m) => m.title === 'Best record in the league'),
    '14 games is under the 20-game threshold'
  );
  assert.equal(ms.filter((m) => m.seasonYear !== undefined).length, 2);
  assert.ok(ms.some((m) => m.title === '2 playoff berths' && m.detail === 'Out of 3 completed seasons'));

  // Best record shown with enough games; a non-best team does not get it.
  const best = computeMilestones(
    makeSnapshotShell(
      [makeTeam('UT', { wins: 60, losses: 22 }), makeTeam('OT', { wins: 50, losses: 32 })],
      [],
      { history: [] }
    )
  );
  assert.ok(best.some((m) => m.title === 'Best record in the league'));
  const notBest = computeMilestones(
    makeSnapshotShell(
      [makeTeam('UT', { wins: 40, losses: 42 }), makeTeam('OT', { wins: 50, losses: 32 })],
      [],
      { history: [] }
    )
  );
  assert.ok(!notBest.some((m) => m.title === 'Best record in the league'));

  // Blank snapshot: nothing to celebrate.
  const blank = computeMilestones(makeSnapshotShell([makeTeam('UT')], []));
  assert.deepEqual(blank, []);
});

// ---------------------------------------------------------------------------
// Rating grades
// ---------------------------------------------------------------------------

test('ratingGrade boundaries and colors', () => {
  const cases: [number, string][] = [
    [99, 'S'],
    [97, 'S'],
    [96, 'A+'],
    [93, 'A+'],
    [92, 'A'],
    [90, 'A'],
    [89, 'A-'],
    [87, 'A-'],
    [86, 'B+'],
    [84, 'B+'],
    [83, 'B'],
    [81, 'B'],
    [80, 'B-'],
    [78, 'B-'],
    [77, 'C+'],
    [75, 'C+'],
    [74, 'C'],
    [72, 'C'],
    [71, 'C-'],
    [69, 'C-'],
    [68, 'D+'],
    [66, 'D+'],
    [65, 'D'],
    [63, 'D'],
    [62, 'D-'],
    [55, 'D-'],
    [54, 'F'],
    [35, 'F'],
  ];
  for (const [value, grade] of cases) {
    assert.equal(ratingGrade(value), grade, `rating ${value}`);
    assert.match(ratingGradeColor(ratingGrade(value)), /^#[0-9A-F]{6}$/i);
  }
  const all = Array.from({ length: 65 }, (_, i) => ratingGrade(35 + i));
  assert.equal(new Set(all).size, 14, 'every grade S through F is reachable');
  assert.notEqual(ratingGradeColor('S'), ratingGradeColor('F'));
  assert.equal(ratingGradeColor('A-'), ratingGradeColor('A+'));
  assert.equal(ratingGradeColor('C'), ratingGradeColor('C+'));

  // Overall color windows: 97+ gold, 90–96 green, 83–89 blue,
  // 73–82 slate, 66–72 purple, 65 and under red.
  const valueCases: [number, RatingGrade][] = [
    [99, 'S'],
    [97, 'S'],
    [96, 'A'],
    [90, 'A'],
    [89, 'B'],
    [83, 'B'],
    [82, 'C'],
    [73, 'C'],
    [72, 'D'],
    [66, 'D'],
    [65, 'F'],
    [54, 'F'],
  ];
  for (const [value, representative] of valueCases) {
    assert.equal(ratingValueColor(value), ratingGradeColor(representative), `overall ${value}`);
  }
});

// ---------------------------------------------------------------------------
// News watermark
// ---------------------------------------------------------------------------

test('newsItemKey and unreadNewsCount follow the seen watermark', () => {
  const news: LeagueNewsItem[] = [
    { text: 'A', seasonYear: 2026, gameDay: 3 },
    { text: 'B', seasonYear: 2026, gameDay: 2 },
    { text: 'C', seasonYear: 2026 },
    { text: 'D', seasonYear: 2025, gameDay: 1 },
  ];
  const key = newsItemKey(news[0]);
  assert.equal(key, '2026|3|A');
  assert.equal(newsItemKey(news[2]), '2026||C');

  assert.equal(unreadNewsCount(news, key), 0);
  assert.equal(unreadNewsCount(news, newsItemKey(news[1])), 1);
  assert.equal(unreadNewsCount(news, newsItemKey(news[2])), 2);
  assert.equal(unreadNewsCount(news, newsItemKey(news[3])), 3);

  // Watermark fell off the list: count the visible window, capped at 30.
  assert.equal(unreadNewsCount(news, 'gone'), 4);
  const many: LeagueNewsItem[] = Array.from({ length: 40 }, (_, i) => ({
    text: `n${i}`,
    seasonYear: 2026,
    gameDay: 40 - i,
  }));
  assert.equal(unreadNewsCount(many, 'gone'), 30);
  assert.equal(unreadNewsCount(many, newsItemKey(many[5])), 5);

  // Empty or missing inputs.
  assert.equal(unreadNewsCount([], 'x'), 0);
  assert.equal(unreadNewsCount(undefined, 'x'), 0);
  // No watermark yet (new league): every visible item counts as unread.
  assert.equal(unreadNewsCount(news, undefined), 4);
});

// ---------------------------------------------------------------------------
// Playoff presentation helpers
// ---------------------------------------------------------------------------

function makeSeries(overrides: Partial<PlayoffSeries> = {}): PlayoffSeries {
  return {
    id: 'E-R1-1',
    round: 1,
    conference: 'East',
    slot: 0,
    highSeedId: 'BOS',
    lowSeedId: 'NYK',
    highSeedNum: 1,
    lowSeedNum: 8,
    highWins: 0,
    lowWins: 0,
    games: [],
    playerStats: {},
    winnerId: null,
    ...overrides,
  };
}

test('seriesStatusText, homeTeamForGame, getPlayoffSlate and roundName', () => {
  const teams = [makeTeam('BOS', { conference: 'East' }), makeTeam('NYK', { conference: 'East' })];

  assert.equal(seriesStatusText(makeSeries(), teams), 'Series starts');
  assert.equal(seriesStatusText(makeSeries({ highWins: 1, lowWins: 1 }), teams), 'Series tied 1-1');
  assert.equal(seriesStatusText(makeSeries({ highWins: 2, lowWins: 1 }), teams), 'BOS leads 2-1');
  assert.equal(seriesStatusText(makeSeries({ highWins: 1, lowWins: 2 }), teams), 'NYK leads 2-1');
  assert.equal(
    seriesStatusText(makeSeries({ highWins: 4, lowWins: 2, winnerId: 'BOS' }), teams),
    'BOS wins 4-2'
  );
  assert.equal(
    seriesStatusText(makeSeries({ highWins: 2, lowWins: 4, winnerId: 'NYK' }), teams),
    'NYK wins 4-2'
  );

  // 2-2-1-1-1 home-court pattern for the higher seed.
  const series = makeSeries();
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7].map((g) => homeTeamForGame(series, g)),
    ['BOS', 'BOS', 'NYK', 'NYK', 'BOS', 'NYK', 'BOS']
  );
  assert.equal(homeTeamForGame(series, 8), 'BOS', 'pattern repeats for a hypothetical game 8');

  // Slate: only the live series in the current round.
  const live = makeSeries({
    highWins: 1,
    games: [
      {
        gameId: 'po-2026-E-R1-1-g1',
        gameNumber: 1,
        gameDay: 95,
        homeTeamId: 'BOS',
        awayTeamId: 'NYK',
        homeScore: 100,
        awayScore: 90,
        winnerId: 'BOS',
      },
    ],
  });
  const done = makeSeries({
    id: 'W-R1-1',
    conference: 'West',
    highSeedId: 'LAL',
    lowSeedId: 'GSW',
    highWins: 4,
    lowWins: 0,
    winnerId: 'LAL',
  });
  const nextRound = makeSeries({ id: 'E-R2-1', round: 2 });
  const playoffs: PlayoffState = {
    seasonYear: 2026,
    round: 1,
    seeds: {},
    series: [live, done, nextRound],
    championId: null,
  };
  const slate = getPlayoffSlate(playoffs, teams);
  assert.equal(slate.length, 1);
  assert.equal(slate[0].seriesId, 'E-R1-1');
  assert.equal(slate[0].round, 1);
  assert.equal(slate[0].gameNumber, 2);
  assert.equal(slate[0].homeTeamId, 'BOS');
  assert.equal(slate[0].awayTeamId, 'NYK');
  assert.equal(slate[0].seriesText, 'BOS leads 1-0');

  assert.deepEqual(getPlayoffSlate({ ...playoffs, championId: 'BOS' }, teams), []);

  assert.equal(roundName(0), 'Play-In');
  assert.equal(roundName(1), 'First Round');
  assert.equal(roundName(2), 'Conference Semifinals');
  assert.equal(roundName(3), 'Conference Finals');
  assert.equal(roundName(4), 'Finals');
  assert.equal(roundName(7), 'Round 7');
});
