/// <reference types="node" />
/**
 * Engine tests for two-way contracts and contract buyouts:
 *  - twoWay helpers: salary, eligibility, slot counting
 *  - signTwoWayContract validation (free agent, eligibility, slots, buyout block)
 *  - two-way players do not count toward the 15-man roster limit
 *  - two-way players are not eligible for playoff games (forfeit rule included)
 *  - buyoutPlayer: dead money at BUYOUT_RATE, release, lineup cleanup, buyout block
 *  - buyout block: same-team re-signing is blocked that season (FA offer, resign)
 *  - clearBuyoutBlocks at the start of a new league year
 *  - CPU teams fill open two-way slots with young free agents in offseason FA
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BUYOUT_RATE,
  buyoutDeadMoneyFor,
  buyoutDeadMoneyTerms,
  buyoutPlayer,
  clearBuyoutBlocks,
} from '../src/engine/buyouts';
import { simulateFreeAgencyDay, submitFreeAgentOffer } from '../src/engine/freeAgency';
import {
  getTeamPayroll,
  isBlockedFromTeam,
  MAX_ROSTER_SIZE,
  MIN_ROSTER_SIZE,
  MIN_SALARY,
  minimumSalaryFor,
  signFreeAgent,
  waivePlayer,
} from '../src/engine/gmActions';
import { resignPlayer } from '../src/engine/offseason';
import { createPlayoffState, simulatePlayoffDay } from '../src/engine/playoffs';
import {
  countTwoWayPlayers,
  isPlayoffEligible,
  isTwoWayEligible,
  isTwoWayPlayer,
  MAX_TWO_WAY_PLAYERS,
  signTwoWayContract,
  twoWaySalaryFor,
} from '../src/engine/twoWay';
import { standardRosterCount } from '../src/engine/twoWayRules';
import type {
  LeagueState,
  OffseasonState,
  Player,
  PlayoffState,
  Position,
  Team,
} from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam, withSeededRandom } from './helpers';

const CAP = 140_000_000;
const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];

function makeRoster(
  teamId: string,
  count: number,
  opts: { ovr?: number; age?: number; salaryM?: number; years?: number; prefix?: string } = {}
): Player[] {
  const prefix = opts.prefix ?? teamId.toLowerCase();
  const out: Player[] = [];
  for (let i = 0; i < count; i++) {
    out.push(
      makePlayer({
        id: `${prefix}-${i}`,
        teamId,
        pos: POSITIONS[i % POSITIONS.length],
        ovr: opts.ovr ?? 70,
        age: opts.age ?? 27,
        salaryM: opts.salaryM ?? 3,
        years: opts.years ?? 2,
        jersey: i + 1,
      })
    );
  }
  return out;
}

function youngFreeAgent(id: string, opts: { age?: number; yearsPro?: number; ovr?: number; pot?: number } = {}) {
  return makePlayer({
    id,
    teamId: null,
    pos: 'SG',
    ovr: opts.ovr ?? 70,
    age: opts.age ?? 21,
    yearsPro: opts.yearsPro ?? 0,
    pot: opts.pot,
    salaryM: 0,
    years: 0,
  });
}

function makeOffseason(phase: OffseasonState['phase'], extra: Partial<OffseasonState> = {}): OffseasonState {
  return {
    seasonYear: 2026,
    phase,
    report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
    expiringPlayerIds: [],
    prospects: [],
    draftOrder: [],
    lottery: [],
    freeAgencyDay: 0,
    freeAgencyDays: 14,
    news: [],
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// Two-way helpers and signing
// ---------------------------------------------------------------------------

test('two-way helpers: salary is half the cap-scaled minimum; eligibility is young and early-career', () => {
  assert.equal(twoWaySalaryFor(CAP), MIN_SALARY * 0.5);
  assert.ok(twoWaySalaryFor(Math.round(CAP * 1.03)) > twoWaySalaryFor(CAP));

  assert.equal(isTwoWayEligible(makePlayer({ id: 'a', teamId: null, age: 22, yearsPro: 0, ovr: 70 })), true);
  assert.equal(isTwoWayEligible(makePlayer({ id: 'b', teamId: null, age: 24, yearsPro: 2, ovr: 70 })), true);
  assert.equal(isTwoWayEligible(makePlayer({ id: 'c', teamId: null, age: 25, yearsPro: 2, ovr: 70 })), false);
  assert.equal(isTwoWayEligible(makePlayer({ id: 'd', teamId: null, age: 23, yearsPro: 3, ovr: 70 })), false);
  // Legacy saves without yearsPro use the age-based fallback (league entry at 21).
  assert.equal(isTwoWayEligible(makePlayer({ id: 'e', teamId: null, age: 23, ovr: 70 })), true);
  assert.equal(isTwoWayEligible(makePlayer({ id: 'f', teamId: null, age: 24, ovr: 70 })), false);

  const twoWay = makePlayer({ id: 'tw', teamId: 'AA', age: 21, yearsPro: 1, ovr: 70 });
  assert.equal(isTwoWayPlayer(twoWay), false);
  assert.equal(isPlayoffEligible(twoWay), true);
  assert.equal(isPlayoffEligible({ ...twoWay, contract: { ...twoWay.contract, twoWay: true } }), false);
  assert.equal(
    countTwoWayPlayers('AA', [
      twoWay,
      { ...twoWay, id: 'tw2', contract: { ...twoWay.contract, twoWay: true } },
      { ...twoWay, id: 'tw3', teamId: 'BB', contract: { ...twoWay.contract, twoWay: true } },
    ]),
    1
  );
});

test('signTwoWayContract: validation, contract terms, slot limits, no input mutation', () => {
  const teams: Team[] = [makeTeam('AA'), makeTeam('BB')];
  const players: Player[] = [
    ...makeRoster('AA', 10).map((p) => ({ ...p, rotationMinutes: 0 })),
    ...makeRoster('BB', 10).map((p) => ({ ...p, rotationMinutes: 0 })),
    youngFreeAgent('fa1'),
    youngFreeAgent('fa2', { age: 23, yearsPro: 2 }),
    youngFreeAgent('fa3'),
    makePlayer({ id: 'old-fa', teamId: null, age: 27, yearsPro: 1, ovr: 70, salaryM: 0, years: 0 }),
    makePlayer({ id: 'pro-fa', teamId: null, age: 23, yearsPro: 3, ovr: 70, salaryM: 0, years: 0 }),
    { ...youngFreeAgent('wired'), onWaivers: true },
    { ...youngFreeAgent('blocked'), buyoutBlock: { teamId: 'AA', seasonYear: 2026 } },
    {
      ...youngFreeAgent('hurt'),
      injury: { description: 'Hamstring strain', daysRemaining: 5, seasonEnding: false },
    },
  ];
  const before = JSON.stringify({ teams, players });

  assert.match(signTwoWayContract(teams, players, 'ZZ', 'fa1', 2026, CAP).error ?? '', /Team not found/);
  assert.match(signTwoWayContract(teams, players, 'AA', 'ghost', 2026, CAP).error ?? '', /not found/i);
  assert.match(signTwoWayContract(teams, players, 'AA', 'aa-0', 2026, CAP).error ?? '', /already on a roster/i);
  assert.match(signTwoWayContract(teams, players, 'AA', 'wired', 2026, CAP).error ?? '', /waivers/i);
  assert.match(signTwoWayContract(teams, players, 'AA', 'old-fa', 2026, CAP).error ?? '', /Two-way deals/);
  assert.match(signTwoWayContract(teams, players, 'AA', 'pro-fa', 2026, CAP).error ?? '', /Two-way deals/);
  assert.match(signTwoWayContract(teams, players, 'AA', 'blocked', 2026, CAP).error ?? '', /bought out/);
  assert.match(signTwoWayContract(teams, players, 'AA', 'hurt', 2026, CAP).error ?? '', /Injured/);

  // Success: one-year two-way deal at the two-way salary.
  const res = signTwoWayContract(teams, players, 'AA', 'fa1', 2026, CAP);
  assert.ok(res.ok && res.data, res.error);
  const signed = res.data.players.find((p) => p.id === 'fa1') as Player;
  assert.equal(signed.teamId, 'AA');
  assert.equal(signed.rotationMinutes, 8);
  assert.equal(signed.contract.annualSalary, twoWaySalaryFor(CAP));
  assert.equal(signed.contract.yearsRemaining, 1);
  assert.equal(signed.contract.playerOption, false);
  assert.equal(signed.contract.twoWay, true);
  assert.equal(signed.contract.signedThisOffseason, true);
  assert.equal(isTwoWayPlayer(signed), true);
  assert.equal(countTwoWayPlayers('AA', res.data.players), 1);
  assert.equal(res.data.teams, teams);

  // A block from another team does not stop a signing.
  const otherTeam = signTwoWayContract(teams, players, 'BB', 'blocked', 2026, CAP);
  assert.ok(otherTeam.ok && otherTeam.data, otherTeam.error);

  // Second slot works; the third is blocked.
  const second = signTwoWayContract(teams, res.data.players, 'AA', 'fa2', 2026, CAP);
  assert.ok(second.ok && second.data, second.error);
  assert.equal(countTwoWayPlayers('AA', second.data.players), MAX_TWO_WAY_PLAYERS);
  const third = signTwoWayContract(teams, second.data.players, 'AA', 'fa3', 2026, CAP);
  assert.equal(third.ok, false);
  assert.match(third.error ?? '', /Two-way slots full/);

  // Two-way deals live outside the 15-man roster limit: a team at 15 standard
  // players plus one two-way player can still add a second two-way player.
  const fullPlayers: Player[] = [
    ...makeRoster('CC', MAX_ROSTER_SIZE),
    {
      ...youngFreeAgent('cc-tw'),
      teamId: 'CC',
      contract: { annualSalary: twoWaySalaryFor(CAP), yearsRemaining: 1, playerOption: false, twoWay: true },
    },
    youngFreeAgent('fa3'),
    youngFreeAgent('fa4'),
  ];
  const fullTeams: Team[] = [makeTeam('CC')];
  assert.equal(standardRosterCount(fullPlayers, 'CC'), MAX_ROSTER_SIZE);
  const secondOnFull = signTwoWayContract(fullTeams, fullPlayers, 'CC', 'fa3', 2026, CAP);
  assert.ok(secondOnFull.ok && secondOnFull.data, secondOnFull.error);
  assert.equal(countTwoWayPlayers('CC', secondOnFull.data.players), MAX_TWO_WAY_PLAYERS);
  assert.equal(standardRosterCount(secondOnFull.data.players, 'CC'), MAX_ROSTER_SIZE);
  // A third two-way deal is still blocked by the two-way slot limit.
  const thirdOnFull = signTwoWayContract(fullTeams, secondOnFull.data.players, 'CC', 'fa4', 2026, CAP);
  assert.equal(thirdOnFull.ok, false);
  assert.match(thirdOnFull.error ?? '', /Two-way slots full/);

  // Inputs untouched.
  assert.equal(JSON.stringify({ teams, players }), before);
});

test('two-way players do not count toward the 15-man roster limit for signings', () => {
  const teams: Team[] = [makeTeam('AA'), makeTeam('BB')];
  const twoWayContract = {
    annualSalary: twoWaySalaryFor(CAP),
    yearsRemaining: 1,
    playerOption: false,
    twoWay: true,
  };
  const twoWayPlayer = (id: string, teamId: string): Player => ({
    ...makePlayer({ id, teamId, pos: 'SG', ovr: 68, age: 21, yearsPro: 1, salaryM: 0.5, years: 1 }),
    contract: twoWayContract,
  });

  // AA: 15 standard players + 2 two-way players (17 total).
  const aaPlayers: Player[] = [
    ...makeRoster('AA', MAX_ROSTER_SIZE),
    twoWayPlayer('aa-tw1', 'AA'),
    twoWayPlayer('aa-tw2', 'AA'),
    makePlayer({ id: 'fa-std', teamId: null, pos: 'SG', ovr: 72, age: 27, salaryM: 0, years: 0 }),
  ];
  assert.equal(aaPlayers.filter((p) => p.teamId === 'AA').length, MAX_ROSTER_SIZE + 2);
  assert.equal(standardRosterCount(aaPlayers, 'AA'), MAX_ROSTER_SIZE);

  // A standard signing is blocked: the 15-man limit counts standard players only.
  const blocked = signFreeAgent('fa-std', 'AA', aaPlayers, teams, CAP, 2);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error ?? '', /Roster full/);

  // BB: 14 standard + 2 two-way -> one more standard signing fits.
  const bbPlayers: Player[] = [
    ...makeRoster('BB', MAX_ROSTER_SIZE - 1),
    twoWayPlayer('bb-tw1', 'BB'),
    twoWayPlayer('bb-tw2', 'BB'),
    makePlayer({ id: 'fa-std', teamId: null, pos: 'SG', ovr: 72, age: 27, salaryM: 0, years: 0 }),
  ];
  assert.equal(standardRosterCount(bbPlayers, 'BB'), MAX_ROSTER_SIZE - 1);
  const ok = signFreeAgent('fa-std', 'BB', bbPlayers, teams, CAP, 2);
  assert.ok(ok.ok && ok.data, ok.error);
  assert.equal(standardRosterCount(ok.data.players, 'BB'), MAX_ROSTER_SIZE);
  assert.equal(ok.data.players.filter((p) => p.teamId === 'BB').length, MAX_ROSTER_SIZE + 2);
});

test('waivePlayer and buyoutPlayer keep the 8-man minimum on standard players only', () => {
  const teams: Team[] = [makeTeam('AA')];
  const twoWayContract = {
    annualSalary: twoWaySalaryFor(CAP),
    yearsRemaining: 1,
    playerOption: false,
    twoWay: true,
  };
  const twoWayPlayer: Player = {
    ...makePlayer({ id: 'aa-tw', teamId: 'AA', pos: 'SG', ovr: 68, age: 21, yearsPro: 1, salaryM: 0.5, years: 1 }),
    contract: twoWayContract,
  };
  // 8 standard + 1 two-way = 9 total, but only 8 standard players.
  const players: Player[] = [...makeRoster('AA', MIN_ROSTER_SIZE), twoWayPlayer];

  // Waiving or buying out a standard player would leave 7 standard players.
  const waivedStd = waivePlayer('aa-0', 'AA', players, teams);
  assert.equal(waivedStd.ok, false);
  assert.match(waivedStd.error ?? '', /at least 8 players/i);
  const boughtStd = buyoutPlayer(teams, players, 'AA', 'aa-0', 2026);
  assert.equal(boughtStd.ok, false);
  assert.match(boughtStd.error ?? '', /at least 8 players/i);

  // Releasing the two-way player does not change the standard count, so it is allowed.
  const waivedTwoWay = waivePlayer('aa-tw', 'AA', players, teams);
  assert.ok(waivedTwoWay.ok && waivedTwoWay.data, waivedTwoWay.error);
  assert.equal(standardRosterCount(waivedTwoWay.data.players, 'AA'), MIN_ROSTER_SIZE);
  const boughtTwoWay = buyoutPlayer(teams, players, 'AA', 'aa-tw', 2026);
  assert.ok(boughtTwoWay.ok && boughtTwoWay.data, boughtTwoWay.error);
  assert.equal(standardRosterCount(boughtTwoWay.data.players, 'AA'), MIN_ROSTER_SIZE);
});

// ---------------------------------------------------------------------------
// Playoff ineligibility
// ---------------------------------------------------------------------------

function playoffLeague(): { teams: Team[]; players: Player[]; playoffs: PlayoffState; league: LeagueState } {
  const teams: Team[] = [];
  for (let i = 0; i < 8; i++) {
    const wins = 65 - i * 6;
    teams.push(makeTeam(`E${i + 1}`, { conference: 'East', wins, losses: 82 - wins, city: `East${i + 1}` }));
    teams.push(makeTeam(`W${i + 1}`, { conference: 'West', wins, losses: 82 - wins, city: `West${i + 1}` }));
  }
  const players: Player[] = [];
  for (const t of teams) {
    const roster: Player[] = [];
    for (let i = 0; i < 8; i++) {
      const p = makePlayer({
        id: `${t.id}-p${i + 1}`,
        teamId: t.id,
        pos: POSITIONS[i % POSITIONS.length],
        ovr: 75,
        age: 26,
        salaryM: 5,
        years: 2,
        jersey: i + 1,
      });
      players.push(p);
      roster.push(p);
    }
    t.startingLineupIds = roster.slice(0, 5).map((p) => p.id);
  }
  const playoffs = createPlayoffState(teams, 2026);
  const league: LeagueState = {
    id: 'two-way-playoffs',
    name: 'Two-Way Playoffs',
    seasonYear: 2026,
    currentGameDay: 100,
    nextSimTimestamp: new Date(0).toISOString(),
    simIntervalHours: 24,
    salaryCap: CAP,
  };
  return { teams, players, playoffs, league };
}

test('two-way players cannot play in the playoffs: a team left under 5 eligible players forfeits', () => {
  const { teams, players, playoffs, league } = playoffLeague();
  // E1 (high seed in E-R1-1) has 5 two-way players, leaving only 3 eligible.
  const twoWayIds = new Set(['E1-p4', 'E1-p5', 'E1-p6', 'E1-p7', 'E1-p8']);
  const marked = players.map((p) =>
    twoWayIds.has(p.id) ? { ...p, contract: { ...p.contract, twoWay: true } } : p
  );

  const out = withSeededRandom(11, () => simulatePlayoffDay(league, teams, marked, playoffs));
  const series = out.playoffs.series.find((s) => s.id === 'E-R1-1');
  assert.ok(series, 'E-R1-1 exists');
  assert.equal(series.games.length, 1);
  const game = series.games[0];
  assert.equal(game.forfeit, true);
  assert.equal(game.winnerId, 'E8');
  assert.equal(game.homeScore, 0);
  assert.ok(game.awayScore > 0);
  assert.equal(out.results[game.gameId], undefined);
});

test('two-way players stay out of playoff box scores when the team still fields 5+ eligible players', () => {
  const { teams, players, playoffs, league } = playoffLeague();
  // Give E1 four two-way players on top of an 8-man eligible core (12 total).
  const extra: Player[] = [];
  for (let i = 8; i < 12; i++) {
    extra.push(
      makePlayer({
        id: `E1-tw${i}`,
        teamId: 'E1',
        pos: POSITIONS[i % POSITIONS.length],
        ovr: 72,
        age: 21,
        yearsPro: 1,
        salaryM: 0.5,
        years: 1,
        jersey: i + 1,
      })
    );
  }
  const twoWayIds = extra.map((p) => p.id);
  const roster = [
    ...players,
    ...extra.map((p) => ({ ...p, contract: { ...p.contract, twoWay: true } })),
  ];

  const out = withSeededRandom(12, () => simulatePlayoffDay(league, teams, roster, playoffs));
  const series = out.playoffs.series.find((s) => s.id === 'E-R1-1');
  assert.ok(series && series.games.length === 1);
  const game = series.games[0];
  assert.equal(game.forfeit, undefined);
  const sim = out.results[game.gameId];
  assert.ok(sim, 'playoff game was simulated');
  for (const id of twoWayIds) {
    assert.equal(sim.boxScores[id], undefined, `${id} (two-way) must not appear in the box score`);
  }
  // A normal E1 player did play.
  assert.ok(sim.boxScores['E1-p1'] && sim.boxScores['E1-p1'].minutes > 0);
});

// ---------------------------------------------------------------------------
// Buyouts
// ---------------------------------------------------------------------------

test('buyoutDeadMoneyFor: applies BUYOUT_RATE to the remaining salary', () => {
  assert.equal(BUYOUT_RATE, 0.75);
  assert.equal(
    buyoutDeadMoneyFor({ annualSalary: 8_000_000, yearsRemaining: 3, playerOption: false }),
    6_000_000
  );
});

test('buyoutDeadMoneyTerms: matches scheduled and over-36 dead-money terms', () => {
  assert.deepEqual(
    buyoutDeadMoneyTerms({
      annualSalary: 5_000_000,
      yearsRemaining: 5,
      playerOption: false,
      salaryByYear: [5_000_000, 5_000_000, 20_000_000, 20_000_000, 20_000_000],
    }),
    {
      annualSalary: 3_750_000,
      yearsRemaining: 5,
      salaryByYear: [3_750_000, 3_750_000, 15_000_000, 15_000_000, 15_000_000],
    }
  );
  assert.deepEqual(
    buyoutDeadMoneyTerms({
      annualSalary: 20_000_000,
      yearsRemaining: 3,
      playerOption: false,
      over36: { capHit: 20_000_000, zeroYears: 1 },
    }),
    { annualSalary: 15_000_000, yearsRemaining: 2 }
  );
  assert.equal(
    buyoutDeadMoneyTerms({ annualSalary: 0, yearsRemaining: 0, playerOption: false }),
    null
  );
});

test('buyoutPlayer: releases the player, leaves discounted dead money, fixes the lineup, sets the block', () => {
  const teams: Team[] = [
    { ...makeTeam('AA'), startingLineupIds: ['aa-0', 'aa-1', 'aa-2', 'aa-3', 'aa-4'] },
    makeTeam('BB'),
  ];
  const players: Player[] = makeRoster('AA', 10, { salaryM: 10, years: 2 });
  const before = JSON.stringify({ teams, players });

  const res = buyoutPlayer(teams, players, 'AA', 'aa-1', 2026);
  assert.ok(res.ok && res.data, res.error);

  const released = res.data.players.find((p) => p.id === 'aa-1') as Player;
  assert.equal(released.teamId, null);
  assert.equal(released.rotationMinutes, 0);
  assert.equal(released.fatigue, 0);
  assert.equal(released.onWaivers, false);
  assert.deepEqual(released.contract, { annualSalary: 0, yearsRemaining: 0, playerOption: false });
  assert.deepEqual(released.buyoutBlock, { teamId: 'AA', seasonYear: 2026 });

  const team = res.data.teams.find((t) => t.id === 'AA') as Team;
  const dead = (team.deadMoney ?? []).find((d) => d.playerId === 'aa-1');
  assert.deepEqual(dead, {
    playerId: 'aa-1',
    annualSalary: Math.round(10_000_000 * BUYOUT_RATE),
    yearsRemaining: 2,
  });
  assert.equal(team.startingLineupIds.length, 5);
  assert.ok(!team.startingLineupIds.includes('aa-1'));
  // The best remaining bench player fills the open starter spot.
  assert.ok(team.startingLineupIds.includes('aa-5'));

  // Dead money counts against the payroll.
  const payrollAfter = getTeamPayroll('AA', res.data.players, res.data.teams);
  const activeBefore = getTeamPayroll('AA', players, teams);
  assert.ok(payrollAfter < activeBefore);
  assert.ok(payrollAfter >= 9 * 10_000_000 + 7_500_000);

  // Inputs untouched.
  assert.equal(JSON.stringify({ teams, players }), before);
});

test('buyoutPlayer: validation and over-36 dead money', () => {
  const teams: Team[] = [
    { ...makeTeam('AA'), startingLineupIds: ['aa-0', 'aa-1', 'aa-2', 'aa-3', 'aa-4'] },
    makeTeam('CC'),
  ];
  const players: Player[] = [
    ...makeRoster('AA', 10, { salaryM: 10, years: 2 }),
    ...makeRoster('CC', MIN_ROSTER_SIZE, { salaryM: 2, years: 1 }),
    { ...makePlayer({ id: 'wired', teamId: 'AA', ovr: 70, salaryM: 5, years: 2 }), onWaivers: true },
    {
      ...makePlayer({ id: 'aa-over36', teamId: 'AA', ovr: 70, age: 38, salaryM: 10, years: 3 }),
      contract: {
        annualSalary: 10_000_000,
        yearsRemaining: 3,
        playerOption: false,
        over36: { capHit: 20_000_000, zeroYears: 1 },
      },
    },
  ];

  assert.match(buyoutPlayer(teams, players, 'ZZ', 'aa-0', 2026).error ?? '', /Team not found/);
  assert.match(buyoutPlayer(teams, players, 'AA', 'cc-0', 2026).error ?? '', /not on that roster/i);
  assert.match(buyoutPlayer(teams, players, 'AA', 'wired', 2026).error ?? '', /waivers/i);
  assert.match(buyoutPlayer(teams, players, 'AA', 'ghost', 2026).error ?? '', /not on that roster/i);

  // Roster at the minimum cannot be trimmed by a buyout.
  const min = buyoutPlayer(teams, players, 'CC', 'cc-0', 2026);
  assert.equal(min.ok, false);
  assert.match(min.error ?? '', /at least 8 players/);

  // Over-36 deal: dead money uses the cap hit and only the charged years.
  const res = buyoutPlayer(teams, players, 'AA', 'aa-over36', 2026);
  assert.ok(res.ok && res.data, res.error);
  const team = res.data.teams.find((t) => t.id === 'AA') as Team;
  const dead = (team.deadMoney ?? []).find((d) => d.playerId === 'aa-over36');
  assert.deepEqual(dead, {
    playerId: 'aa-over36',
    annualSalary: Math.round(20_000_000 * BUYOUT_RATE),
    yearsRemaining: 2,
  });
  // An old dead-money entry for the same player is replaced.
  assert.equal((team.deadMoney ?? []).filter((d) => d.playerId === 'aa-over36').length, 1);
});

test('buyout block: same-team re-signing is blocked that season; other teams and seasons are allowed', () => {
  const teams: Team[] = [
    { ...makeTeam('AA'), startingLineupIds: ['aa-0', 'aa-1', 'aa-2', 'aa-3', 'aa-4'] },
    makeTeam('BB'),
  ];
  const players: Player[] = [
    ...makeRoster('AA', 10, { salaryM: 10, years: 2 }),
    ...makeRoster('BB', 10, { salaryM: 5, years: 2 }),
  ];
  const bought = buyoutPlayer(teams, players, 'AA', 'aa-1', 2026);
  assert.ok(bought.ok && bought.data, bought.error);
  const freed = bought.data.players.find((p) => p.id === 'aa-1') as Player;
  assert.equal(isBlockedFromTeam(freed, 'AA'), true);
  assert.equal(isBlockedFromTeam(freed, 'AA', 2026), true);
  assert.equal(isBlockedFromTeam(freed, 'AA', 2027), false);
  assert.equal(isBlockedFromTeam(freed, 'BB', 2026), false);

  // Same team, same season: blocked.
  const blocked = signFreeAgent(
    'aa-1',
    'AA',
    bought.data.players,
    bought.data.teams,
    CAP,
    2,
    false,
    10_000_000,
    2026
  );
  assert.equal(blocked.ok, false);
  assert.match(blocked.error ?? '', /bought out/);

  // Another team can sign him.
  const other = signFreeAgent(
    'aa-1',
    'BB',
    bought.data.players,
    bought.data.teams,
    CAP,
    2,
    false,
    10_000_000,
    2026
  );
  assert.ok(other.ok && other.data, other.error);
  assert.equal(other.data.players.find((p) => p.id === 'aa-1')?.teamId, 'BB');

  // The same team can sign him once the block's season has passed.
  const nextSeason = signFreeAgent(
    'aa-1',
    'AA',
    bought.data.players,
    bought.data.teams,
    CAP,
    2,
    false,
    10_000_000,
    2027
  );
  assert.ok(nextSeason.ok && nextSeason.data, nextSeason.error);
});

test('buyout block: rejected in user FA offers and re-signs; cleared for the next league year', () => {
  const teams: Team[] = [
    { ...makeTeam('AA'), startingLineupIds: ['aa-0', 'aa-1', 'aa-2', 'aa-3', 'aa-4'] },
    makeTeam('BB'),
  ];
  const base = [
    ...makeRoster('AA', 10, { salaryM: 5, years: 2 }),
    ...makeRoster('BB', 10, { salaryM: 5, years: 2 }),
  ];
  const bought = buyoutPlayer(teams, base, 'AA', 'aa-1', 2026);
  assert.ok(bought.ok && bought.data, bought.error);
  const freed = bought.data.players.find((p) => p.id === 'aa-1') as Player;
  assert.equal(freed.contract.yearsRemaining, 0);

  // Offseason free agency: the buying-out team cannot submit an offer.
  const faSnap = makeSnapshotShell(bought.data.teams, bought.data.players, {
    offseason: makeOffseason('freeAgency'),
  });
  const offer = submitFreeAgentOffer(faSnap, 'aa-1', minimumSalaryFor(freed), 2);
  assert.equal(offer.ok, false);
  assert.match(offer.error ?? '', /bought out/);

  // Re-sign phase: a blocked player on the user's expiring list is rejected.
  const blockedPlayers = bought.data.players.map((p) =>
    p.id === 'aa-1' ? { ...p, teamId: 'AA', buyoutBlock: { teamId: 'AA', seasonYear: 2026 } } : p
  );
  const resignSnap = makeSnapshotShell(bought.data.teams, blockedPlayers, {
    offseason: makeOffseason('resign', { expiringPlayerIds: ['aa-1'] }),
  });
  const resign = resignPlayer(resignSnap, 'aa-1', 2);
  assert.equal(resign.ok, false);
  assert.match(resign.error ?? '', /bought out/);

  // A new league year clears every buyout block (input array untouched).
  const cleared = clearBuyoutBlocks(bought.data.players);
  const restored = cleared.find((p) => p.id === 'aa-1') as Player;
  assert.equal(restored.buyoutBlock, undefined);
  assert.equal('buyoutBlock' in restored, false);
  assert.ok(bought.data.players.find((p) => p.id === 'aa-1')?.buyoutBlock);
});

// ---------------------------------------------------------------------------
// CPU two-way slot filling
// ---------------------------------------------------------------------------

test('CPU teams fill open two-way slots with young free agents during offseason FA', () => {
  const teams: Team[] = [makeTeam('AA'), makeTeam('C1'), makeTeam('C2')];
  const players: Player[] = [
    ...makeRoster('AA', 10, { salaryM: 1 }),
    // Legal rotation room so the two-way signings get the 8-minute default.
    ...makeRoster('C1', 13, { salaryM: 12 }).map((p) => ({ ...p, rotationMinutes: 0 })),
    ...makeRoster('C2', 13, { salaryM: 12 }).map((p) => ({ ...p, rotationMinutes: 0 })),
    youngFreeAgent('y1', { ovr: 74, pot: 84 }),
    youngFreeAgent('y2', { ovr: 74, pot: 84 }),
    youngFreeAgent('y3', { ovr: 73, pot: 83 }),
    youngFreeAgent('y4', { ovr: 73, pot: 83 }),
    youngFreeAgent('y5', { ovr: 72, pot: 82 }),
  ];
  const snap = makeSnapshotShell(teams, players, { offseason: makeOffseason('freeAgency') });
  const userTeamId = snap.userTeamId;

  const result = withSeededRandom(77, () => {
    let current = snap;
    for (let i = 0; i < 10 && current.offseason; i++) {
      current = simulateFreeAgencyDay(current);
    }
    return current;
  });

  const twoWay = result.players.filter((p) => p.contract.twoWay);
  assert.ok(twoWay.length > 0, 'CPU signed at least one two-way player');
  for (const p of twoWay) {
    assert.ok(p.teamId && p.teamId !== userTeamId, 'user team gets no CPU two-way signings');
    assert.ok(isTwoWayEligible(p), `${p.id} is two-way eligible`);
    assert.equal(p.contract.annualSalary, twoWaySalaryFor(CAP));
    assert.equal(p.contract.yearsRemaining, 1);
    assert.equal(p.contract.signedThisOffseason, true);
    assert.equal(p.rotationMinutes, 8);
  }
  for (const t of result.teams) {
    assert.ok(
      countTwoWayPlayers(t.id, result.players) <= MAX_TWO_WAY_PLAYERS,
      `${t.id} stays within the two-way limit`
    );
    assert.ok(
      standardRosterCount(result.players, t.id) <= MAX_ROSTER_SIZE,
      `${t.id} stays within the standard roster limit`
    );
    assert.ok(
      result.players.filter((p) => p.teamId === t.id).length <= MAX_ROSTER_SIZE + MAX_TWO_WAY_PLAYERS,
      `${t.id} carries at most 15 standard + 2 two-way players`
    );
  }
  assert.ok(
    !(result.offseason?.news ?? []).some((line) => line.includes('two-way contract')),
    'low-OVR two-way signings stay off the news'
  );
});
