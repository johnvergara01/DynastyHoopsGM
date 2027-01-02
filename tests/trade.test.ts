/// <reference types="node" />
/**
 * Engine tests for the shared trade model:
 *  - validateTrade / executeTrade hard rules (assets, roster limits, salary
 *    matching, absorption via cap room / TPE, Stepien rule)
 *  - evaluateTradeAcceptance (direction, star/core premiums, future assets)
 *  - player / pick valuation (contracts, age, injury, pick projection)
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildContract,
  buildTradeContext,
  buildTradeCounterOffer,
  draftPickTradeValueForTeam,
  evaluateDraftPickTradeValue,
  evaluatePickSwapValue,
  evaluateTradeAcceptance,
  executeTrade,
  findTradePackages,
  findTradePackagesForAssets,
  getTeamDirection,
  playerTradeValue,
  playerTradeValueForTeam,
  signFreeAgent,
  validateProtectionRules,
  validateSwapRules,
  validateTrade,
} from '../src/engine/gmActions';
import {
  executeThreeTeamTrade,
  findThreeTeamPackages,
  validateThreeTeamTrade,
  type ThreeTeamTradeInput,
} from '../src/engine/threeTeamTrades';
import { runCpuRosterManagement } from '../src/engine/cpuAI';
import { generateFutureDraftPicks } from '../src/engine/draft';
import { standardRosterCount } from '../src/engine/twoWayRules';
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import type { DraftPick, FutureDraftPick, PickProtection, Player, Team } from '../src/engine/types';
import { makePick, makePlayer, makeTeam, picksFor, withSeededRandom } from './helpers';

const CAP = 140_000_000;

// ---------------------------------------------------------------------------
// Synthetic scenario world (mirrors scripts/analyzeTrades.ts)
// ---------------------------------------------------------------------------

function buildScenarioWorld() {
  const teams: Team[] = [
    makeTeam('MIN', { wins: 20, losses: 10 }), // contender
    makeTeam('ING', { wins: 14, losses: 16 }), // bubble
    makeTeam('REB', { wins: 5, losses: 25 }), // rebuilding
    makeTeam('BOT', { wins: 22, losses: 8 }), // contender / title
  ];

  const players: Player[] = [
    // MIN: 90 OVR core center on a below-market deal + core rotation
    makePlayer({ id: 'stevens', teamId: 'MIN', pos: 'C', ovr: 90, age: 28, salaryM: 23.7, years: 3 }),
    makePlayer({ id: 'min2', teamId: 'MIN', pos: 'PG', ovr: 82, age: 28, salaryM: 30, years: 3 }),
    makePlayer({ id: 'min3', teamId: 'MIN', pos: 'SG', ovr: 80, age: 27, salaryM: 26, years: 3 }),
    makePlayer({ id: 'min4', teamId: 'MIN', pos: 'SF', ovr: 79, age: 29, salaryM: 22, years: 2 }),
    makePlayer({ id: 'min5', teamId: 'MIN', pos: 'PF', ovr: 78, age: 26, salaryM: 20, years: 3 }),
    makePlayer({ id: 'min6', teamId: 'MIN', pos: 'SG', ovr: 77, age: 30, salaryM: 15, years: 2 }),
    makePlayer({ id: 'min7', teamId: 'MIN', pos: 'C', ovr: 76, age: 25, salaryM: 8, years: 2 }),
    makePlayer({ id: 'min8', teamId: 'MIN', pos: 'PF', ovr: 74, age: 24, salaryM: 5, years: 2 }),
    makePlayer({ id: 'min9', teamId: 'MIN', pos: 'PG', ovr: 72, age: 23, salaryM: 3, years: 2 }),
    makePlayer({ id: 'min10', teamId: 'MIN', pos: 'SF', ovr: 70, age: 31, salaryM: 2.5, years: 1 }),
    makePlayer({ id: 'min11', teamId: 'MIN', pos: 'SG', ovr: 68, age: 20, salaryM: 2.1, years: 2 }),

    // ING (user team in the screenshot case)
    makePlayer({ id: 'kendrick', teamId: 'ING', pos: 'C', ovr: 76, age: 30, salaryM: 14.1, years: 1 }),
    makePlayer({ id: 'kovac', teamId: 'ING', pos: 'SF', ovr: 74, age: 27, salaryM: 10.1, years: 2 }),
    makePlayer({ id: 'ing3', teamId: 'ING', pos: 'PG', ovr: 82, age: 27, salaryM: 20, years: 3 }),
    makePlayer({ id: 'ing4', teamId: 'ING', pos: 'SG', ovr: 80, age: 26, salaryM: 16, years: 3 }),
    makePlayer({ id: 'ing5', teamId: 'ING', pos: 'PF', ovr: 78, age: 28, salaryM: 12, years: 2 }),
    makePlayer({ id: 'ing6', teamId: 'ING', pos: 'SG', ovr: 76, age: 25, salaryM: 8, years: 2 }),
    makePlayer({ id: 'ing7', teamId: 'ING', pos: 'PG', ovr: 72, age: 24, salaryM: 5, years: 2 }),
    makePlayer({ id: 'ing8', teamId: 'ING', pos: 'PF', ovr: 70, age: 23, salaryM: 3, years: 2 }),
    makePlayer({ id: 'ing9', teamId: 'ING', pos: 'C', ovr: 68, age: 21, salaryM: 2.1, years: 2 }),
    makePlayer({ id: 'ing10', teamId: 'ING', pos: 'SF', ovr: 66, age: 20, salaryM: 2.1, years: 2 }),
    makePlayer({ id: 'ing11', teamId: 'ING', pos: 'SG', ovr: 64, age: 32, salaryM: 2.1, years: 1 }),

    // REB: rebuilding, star wing (27) + vet PG + thin front court
    makePlayer({ id: 'rebstar', teamId: 'REB', pos: 'SF', ovr: 89, age: 27, salaryM: 30, years: 3 }),
    makePlayer({ id: 'rebvet', teamId: 'REB', pos: 'PG', ovr: 80, age: 31, salaryM: 20, years: 2 }),
    makePlayer({ id: 'reb3', teamId: 'REB', pos: 'SG', ovr: 72, age: 25, salaryM: 6, years: 2 }),
    makePlayer({ id: 'reb4', teamId: 'REB', pos: 'PF', ovr: 70, age: 24, salaryM: 4, years: 3 }),
    makePlayer({ id: 'reb5', teamId: 'REB', pos: 'C', ovr: 68, age: 23, salaryM: 3, years: 3 }),
    makePlayer({ id: 'reb6', teamId: 'REB', pos: 'SG', ovr: 65, age: 21, salaryM: 2.1, years: 3 }),
    makePlayer({ id: 'reb7', teamId: 'REB', pos: 'PG', ovr: 62, age: 20, salaryM: 2.1, years: 3 }),
    makePlayer({ id: 'reb8', teamId: 'REB', pos: 'C', ovr: 60, age: 19, salaryM: 2.1, years: 3 }),

    // BOT: title team; blue-chip young PF is 6th (not a starter)
    makePlayer({ id: 'bot1', teamId: 'BOT', pos: 'PG', ovr: 86, age: 28, salaryM: 10, years: 3 }),
    makePlayer({ id: 'bot2', teamId: 'BOT', pos: 'SG', ovr: 85, age: 27, salaryM: 9, years: 3 }),
    makePlayer({ id: 'bot3', teamId: 'BOT', pos: 'SF', ovr: 84, age: 28, salaryM: 8, years: 3 }),
    makePlayer({ id: 'bot4', teamId: 'BOT', pos: 'PF', ovr: 83, age: 29, salaryM: 7, years: 2 }),
    makePlayer({ id: 'bot5', teamId: 'BOT', pos: 'C', ovr: 82, age: 26, salaryM: 6, years: 3 }),
    makePlayer({ id: 'bluechip', teamId: 'BOT', pos: 'PF', ovr: 78, age: 22, pot: 88, salaryM: 9, years: 4 }),
    makePlayer({ id: 'bot7', teamId: 'BOT', pos: 'SF', ovr: 76, age: 25, salaryM: 4, years: 2 }),
    makePlayer({ id: 'bot8', teamId: 'BOT', pos: 'SG', ovr: 74, age: 24, salaryM: 3, years: 2 }),
    makePlayer({ id: 'bot9', teamId: 'BOT', pos: 'PG', ovr: 72, age: 23, salaryM: 2.5, years: 2 }),
    makePlayer({ id: 'bot10', teamId: 'BOT', pos: 'C', ovr: 70, age: 22, salaryM: 2.1, years: 2 }),
    makePlayer({ id: 'bot11', teamId: 'BOT', pos: 'PF', ovr: 68, age: 21, salaryM: 2.1, years: 2 }),
  ];

  for (const t of teams) {
    t.startingLineupIds = players
      .filter((p) => p.teamId === t.id)
      .sort((a, b) => b.ratings.overall - a.ratings.overall)
      .slice(0, 5)
      .map((p) => p.id);
  }

  const picks = picksFor(
    teams.map((t) => t.id),
    [2027, 2028, 2029, 2030, 2031]
  );

  return { teams, players, picks, seasonYear: 2026, salaryCap: CAP };
}

// ---------------------------------------------------------------------------
// validateTrade: asset checks
// ---------------------------------------------------------------------------

test('validateTrade: rejects missing, duplicate or unowned assets', () => {
  const teams = [
    makeTeam('AA', { city: 'Alpha', name: 'Apples', losses: 10 }),
    makeTeam('BB', { city: 'Beta', name: 'Bears', losses: 10 }),
  ];
  const players: Player[] = [];
  for (const t of ['AA', 'BB']) {
    for (let i = 0; i < 10; i++) {
      players.push(makePlayer({ id: `${t}-${i}`, teamId: t, ovr: 70, salaryM: 5, years: 2 }));
    }
  }
  const picks = picksFor(['AA', 'BB'], [2027, 2028]);

  const check = (
    a: string,
    b: string,
    outA: string[],
    outB: string[],
    picksA: string[] = [],
    picksB: string[] = []
  ) => validateTrade(a, b, outA, outB, players, teams, picks, picksA, picksB, CAP);

  assert.equal(check('AA', 'AA', ['AA-0'], ['AA-1']), 'You cannot trade with your own team.');
  assert.equal(
    check('AA', 'BB', [], ['BB-0']),
    'Select at least one player or draft pick from each team.'
  );
  assert.equal(
    check('AA', 'BB', ['AA-0'], [], ['aa-2027-1']),
    'Select at least one player or draft pick from each team.'
  );
  assert.equal(
    check('AA', 'BB', ['AA-0', 'AA-0'], ['BB-0']),
    'Duplicate assets in trade.'
  );
  assert.equal(
    check('AA', 'BB', ['AA-0'], ['BB-0'], ['aa-2027-1', 'aa-2027-1']),
    'Duplicate assets in trade.'
  );
  assert.equal(
    check('AA', 'BB', ['BB-0'], ['BB-1']),
    'One or more players are not on the expected roster.'
  );
  assert.equal(
    check('AA', 'BB', ['AA-0'], ['BB-0'], ['bb-2027-1']),
    'One or more draft picks are not owned by the sending team.'
  );
  // A legal swap passes and names no error.
  assert.equal(check('AA', 'BB', ['AA-0'], ['BB-0']), null);
});

// ---------------------------------------------------------------------------
// validateTrade: roster limits
// ---------------------------------------------------------------------------

test('validateTrade: roster min/max checks name the team and allow moves toward the limit', () => {
  const teams = [
    makeTeam('FULL', { city: 'Full', name: 'Squad' }),
    makeTeam('OTH', { city: 'Other', name: 'Club' }),
    makeTeam('SML', { city: 'Small', name: 'Club' }),
    makeTeam('OVER', { city: 'Over', name: 'Club' }),
  ];
  const players: Player[] = [];
  for (let i = 0; i < 15; i++) {
    players.push(makePlayer({ id: `full-${i}`, teamId: 'FULL', ovr: 70, salaryM: 1, years: 2 }));
  }
  for (let i = 0; i < 10; i++) {
    players.push(makePlayer({ id: `oth-${i}`, teamId: 'OTH', ovr: 70, salaryM: 1, years: 2 }));
  }
  for (let i = 0; i < 8; i++) {
    players.push(makePlayer({ id: `sml-${i}`, teamId: 'SML', ovr: 70, salaryM: 1, years: 2 }));
  }
  // OVER starts the offseason at 16 players (over the 15-man limit).
  for (let i = 0; i < 16; i++) {
    players.push(makePlayer({ id: `over-${i}`, teamId: 'OVER', ovr: 70, salaryM: 1, years: 2 }));
  }

  // FULL sends 1 and receives 2 -> 16 (grows past 15).
  const overMax = validateTrade(
    'FULL',
    'OTH',
    ['full-0'],
    ['oth-0', 'oth-1'],
    players,
    teams
  );
  assert.equal(
    overMax,
    'Trade exceeds max roster size (15) for Full Squad. Two-way players do not count toward the limit.'
  );

  // SML sends 2 and receives 1 -> 7 (below 8).
  const underMin = validateTrade('SML', 'OTH', ['sml-0', 'sml-1'], ['oth-2'], players, teams);
  assert.equal(underMin, 'Trade leaves Small Club below 8 players.');

  // Offseason: teams may trade below the 8-man minimum and fill out later.
  const offseason = validateTrade(
    'SML',
    'OTH',
    ['sml-0', 'sml-1'],
    ['oth-2'],
    players,
    teams,
    [],
    [],
    [],
    CAP,
    {},
    {},
    undefined,
    true
  );
  assert.equal(offseason, null);
  const gmTeams = teams.map((t) => ({ ...t, ownerUserId: 'gm-test' }));
  const executed = executeTrade(
    'SML',
    'OTH',
    ['sml-0', 'sml-1'],
    ['oth-2'],
    players,
    gmTeams,
    [],
    [],
    [],
    2026,
    CAP,
    {},
    {},
    null,
    undefined,
    true
  );
  assert.equal(executed.ok, true, executed.error);
  if (executed.ok && executed.data) {
    assert.equal(standardRosterCount(executed.data.players, 'SML'), 7);
  }

  // OVER is at 16 and sends 2 for 1 -> lands at 15: allowed even though it changed.
  const backToward = validateTrade(
    'OVER',
    'OTH',
    ['over-0', 'over-1'],
    ['oth-3'],
    players,
    teams
  );
  assert.equal(backToward, null);

  // A full team with two-way players (15 standard + 2 two-way) can still make
  // a true 2-for-2 standard trade, but sending one standard + one two-way for
  // two standard players would reach 16 standard players.
  const fullWithTwoWay: Player[] = [
    ...players,
    {
      ...makePlayer({ id: 'full-tw1', teamId: 'FULL', ovr: 68, age: 21, salaryM: 0.5, years: 1 }),
      contract: { annualSalary: 500_000, yearsRemaining: 1, playerOption: false, twoWay: true },
    },
    {
      ...makePlayer({ id: 'full-tw2', teamId: 'FULL', ovr: 68, age: 21, salaryM: 0.5, years: 1 }),
      contract: { annualSalary: 500_000, yearsRemaining: 1, playerOption: false, twoWay: true },
    },
  ];
  assert.equal(standardRosterCount(fullWithTwoWay, 'FULL'), 15);
  assert.equal(
    validateTrade('FULL', 'OTH', ['full-0', 'full-1'], ['oth-0', 'oth-1'], fullWithTwoWay, teams),
    null,
    'a 2-for-2 standard trade works with two-way players on the roster'
  );
  const mixed = validateTrade(
    'FULL',
    'OTH',
    ['full-0', 'full-tw1'],
    ['oth-0', 'oth-1'],
    fullWithTwoWay,
    teams
  );
  assert.equal(
    mixed,
    'Trade exceeds max roster size (15) for Full Squad. Two-way players do not count toward the limit.'
  );
});

// ---------------------------------------------------------------------------
// validateTrade: salary matching
// ---------------------------------------------------------------------------

function overCapWorld() {
  // Both teams are buyers: the test checks salary matching and TPE mechanics.
  const teams = [
    {
      ...makeTeam('AA', { city: 'Alpha', name: 'Apples', wins: 20, losses: 10 }),
      franchisePlan: { direction: 'buying' as const },
    },
    {
      ...makeTeam('BB', { city: 'Beta', name: 'Bears', wins: 18, losses: 12 }),
      franchisePlan: { direction: 'buying' as const },
    },
  ];
  const players: Player[] = [];
  for (let i = 0; i < 13; i++) {
    players.push(makePlayer({ id: `aa${i}`, teamId: 'AA', ovr: 72, age: 26, salaryM: 11, years: 2 }));
  }
  players.push(makePlayer({ id: 'a-star', teamId: 'AA', pos: 'C', ovr: 90, age: 28, salaryM: 14.3, years: 3 }));
  for (let i = 0; i < 12; i++) {
    players.push(makePlayer({ id: `bb${i}`, teamId: 'BB', ovr: 72, age: 26, salaryM: 12, years: 2 }));
  }
  players.push(makePlayer({ id: 'b-star', teamId: 'BB', pos: 'C', ovr: 88, age: 28, salaryM: 14.0, years: 3 }));
  players.push(makePlayer({ id: 'b-low', teamId: 'BB', pos: 'SG', ovr: 74, age: 27, salaryM: 10.0, years: 2 }));
  // AA payroll: 13*11 + 14.3 = 157.3M (over cap). BB payroll: 12*12 + 14 + 10 = 168M (over cap).
  return { teams, players };
}

test('validateTrade: over-cap teams can make salary-matched trades (125% + $100K)', () => {
  const { teams, players } = overCapWorld();

  // AA sends $14.3M, BB sends $14.0M: both sides match within 125% + $100K.
  assert.equal(validateTrade('AA', 'BB', ['a-star'], ['b-star'], players, teams, [], [], [], CAP), null);

  // AA sends $14.3M for BB's $10.0M: BB would take back 14.3 > 10*1.25+0.1 and stay over the cap.
  const mismatch = validateTrade('AA', 'BB', ['a-star'], ['b-low'], players, teams, [], [], [], CAP);
  assert.equal(
    mismatch,
    'Salaries do not match within the 125% + $100K trade rule — Beta Bears would be over the cap.'
  );
});

test('validateTrade: under-cap teams can take back mismatched salary', () => {
  const teams = [
    makeTeam('AA', { city: 'Alpha', name: 'Apples' }),
    makeTeam('BB', { city: 'Beta', name: 'Bears' }),
  ];
  const players: Player[] = [
    makePlayer({ id: 'a0', teamId: 'AA', ovr: 70, salaryM: 1, years: 2 }),
    makePlayer({ id: 'b0', teamId: 'BB', ovr: 70, salaryM: 10, years: 2 }),
  ];
  // Both teams stay far under the $140M cap after the swap: no matching rule binds.
  assert.equal(validateTrade('AA', 'BB', ['a0'], ['b0'], players, teams, [], [], [], CAP), null);
});

// ---------------------------------------------------------------------------
// validateTrade / executeTrade: salary absorption via cap room + TPE
// ---------------------------------------------------------------------------

function absorbWorld() {
  const teams: Team[] = [
    makeTeam('GG', { city: 'Gamma', name: 'Gophers' }), // 13 x $10M = $130M (room $10M)
    makeTeam('CC', { city: 'Cash', name: 'Cats' }), // 5 x $10M = $50M (room $90M)
    makeTeam('DD', { city: 'Delta', name: 'Ducks' }), // sending team (over cap)
    makeTeam('EE', { city: 'Epsilon', name: 'Eagles' }), // 14 x $11M = $154M (no room)
    makeTeam('FF', { city: 'Foxtrot', name: 'Foxes' }), // 14 x $11M = $154M (no room)
  ];
  const players: Player[] = [];
  for (let i = 0; i < 13; i++) {
    players.push(makePlayer({ id: `gg${i}`, teamId: 'GG', ovr: 70, salaryM: 10, years: 2 }));
  }
  for (let i = 0; i < 5; i++) {
    players.push(makePlayer({ id: `cc${i}`, teamId: 'CC', ovr: 70, salaryM: 10, years: 2 }));
  }
  players.push(makePlayer({ id: 'd-big', teamId: 'DD', pos: 'C', ovr: 82, age: 27, salaryM: 14.3, years: 2 }));
  for (let i = 0; i < 9; i++) {
    players.push(makePlayer({ id: `dd${i}`, teamId: 'DD', ovr: 70, salaryM: 15, years: 2 }));
  }
  for (let i = 0; i < 14; i++) {
    players.push(makePlayer({ id: `ee${i}`, teamId: 'EE', ovr: 70, salaryM: 11, years: 2 }));
    players.push(makePlayer({ id: `ff${i}`, teamId: 'FF', ovr: 70, salaryM: 11, years: 2 }));
  }
  const picks = picksFor(['GG', 'CC', 'DD', 'EE', 'FF'], [2027]);
  return { teams, players, picks };
}

test('validateTrade/executeTrade: pick-only return uses cap room and/or TPE', () => {
  const { teams, players, picks } = absorbWorld();
  const withTpe = (teamId: string, amount: number): Team[] =>
    teams.map((t) => (t.id === teamId ? { ...t, tradeExceptionAmount: amount } : t));
  // DD is another GM (not a CPU team), so executeTrade does not apply the CPU
  // acceptance check — these checks isolate the cap/TPE hard rules.
  const withPartnerOwner = (list: Team[]): Team[] =>
    list.map((t) => (t.id === 'DD' ? { ...t, ownerUserId: 'other-gm' } : t));

  // --- GG: $10M cap room, no TPE; incoming $14.3M does not fit.
  const blocked = validateTrade('GG', 'DD', [], ['d-big'], players, teams, picks, ['gg-2027-2'], [], CAP);
  assert.equal(
    blocked,
    'Gamma Gophers cannot absorb the incoming salary — no cap room or trade exception covers it.'
  );

  // --- GG with $3M TPE: room + TPE = $13M < $14.3M -> still blocked.
  const tooSmall = validateTrade(
    'GG', 'DD', [], ['d-big'], players, withTpe('GG', 3_000_000), picks, ['gg-2027-2'], [], CAP
  );
  assert.equal(
    tooSmall,
    'Gamma Gophers cannot absorb the incoming salary — no cap room or trade exception covers it.'
  );

  // --- GG with $5M TPE: room $10M + TPE $5M covers $14.3M; $4.3M of the TPE is spent.
  const ggTeams = withTpe('GG', 5_000_000);
  assert.equal(
    validateTrade('GG', 'DD', [], ['d-big'], players, ggTeams, picks, ['gg-2027-2'], [], CAP),
    null
  );
  const ggExec = executeTrade(
    'GG', 'DD', [], ['d-big'], players, withPartnerOwner(ggTeams), picks, ['gg-2027-2'], [], 2026, CAP
  );
  assert.ok(ggExec.ok && ggExec.data);
  assert.equal(ggExec.data.teams.find((t) => t.id === 'GG')?.tradeExceptionAmount, 700_000);
  assert.equal(ggExec.data.players.find((p) => p.id === 'd-big')?.teamId, 'GG');
  assert.equal(ggExec.data.futurePicks.find((fp) => fp.id === 'gg-2027-2')?.ownerTeamId, 'DD');

  // --- CC: $90M cap room, $5M TPE; the room covers the salary, so the TPE is untouched.
  const ccTeams = withTpe('CC', 5_000_000);
  assert.equal(
    validateTrade('CC', 'DD', [], ['d-big'], players, ccTeams, picks, ['cc-2027-2'], [], CAP),
    null
  );
  const ccExec = executeTrade(
    'CC', 'DD', [], ['d-big'], players, withPartnerOwner(ccTeams), picks, ['cc-2027-2'], [], 2026, CAP
  );
  assert.ok(ccExec.ok && ccExec.data);
  assert.equal(ccExec.data.teams.find((t) => t.id === 'CC')?.tradeExceptionAmount, 5_000_000);

  // --- EE: over the cap ($154M), no TPE, 14 players -> blocked by absorption (roster 14 -> 15 is fine).
  const eeBlocked = validateTrade('EE', 'DD', [], ['d-big'], players, teams, picks, ['ee-2027-2'], [], CAP);
  assert.equal(
    eeBlocked,
    'Epsilon Eagles cannot absorb the incoming salary — no cap room or trade exception covers it.'
  );

  // --- FF: over the cap ($154M) with a $20M TPE -> absorbs the full $14.3M (no cap room).
  const ffTeams = withTpe('FF', 20_000_000);
  assert.equal(
    validateTrade('FF', 'DD', [], ['d-big'], players, ffTeams, picks, ['ff-2027-2'], [], CAP),
    null
  );
  const ffExec = executeTrade(
    'FF', 'DD', [], ['d-big'], players, withPartnerOwner(ffTeams), picks, ['ff-2027-2'], [], 2026, CAP
  );
  assert.ok(ffExec.ok && ffExec.data);
  assert.equal(ffExec.data.teams.find((t) => t.id === 'FF')?.tradeExceptionAmount, 5_700_000);

  // Inputs were not mutated by executeTrade.
  assert.equal(players.find((p) => p.id === 'd-big')?.teamId, 'DD');
  assert.equal(ffTeams.find((t) => t.id === 'FF')?.tradeExceptionAmount, 20_000_000);
});

// ---------------------------------------------------------------------------
// validateTrade: Stepien rule
// ---------------------------------------------------------------------------

test('validateTrade: Stepien rule blocks consecutive future firsts, with acquired picks as cover', () => {
  const teams = [
    makeTeam('AA', { city: 'Alpha', name: 'Apples' }),
    makeTeam('BB', { city: 'Beta', name: 'Bears' }),
  ];
  const players: Player[] = [];
  for (let i = 0; i < 10; i++) {
    players.push(makePlayer({ id: `aa-p${i}`, teamId: 'AA', ovr: 70, salaryM: 2, years: 2 }));
    players.push(makePlayer({ id: `bb-p${i}`, teamId: 'BB', ovr: 70, salaryM: 2, years: 2 }));
  }
  const years = [2027, 2028, 2029, 2030, 2031];

  // AA sends picks only for BB's player + second-round pick; both rosters stay legal.
  const check = (picks: FutureDraftPick[], picksA: string[], picksB: string[] = ['bb-2027-2']) =>
    validateTrade('AA', 'BB', [], ['bb-p0'], players, teams, picks, picksA, picksB, CAP);

  const base = picksFor(['AA', 'BB'], years);
  assert.equal(
    check(base, ['aa-2027-1', 'aa-2028-1']),
    'Stepien Rule: Alpha Apples cannot trade consecutive future 1st-round picks.'
  );
  // 2027 + 2029: AA still owns its 2028 first, which covers both gaps.
  assert.equal(check(base, ['aa-2027-1', 'aa-2029-1']), null);

  // 2027 first already traded to BB: now sending 2028 leaves 2027 and 2028 uncovered.
  const traded2027 = base.map((p) =>
    p.id === 'aa-2027-1' ? { ...p, ownerTeamId: 'BB' } : p
  );
  assert.equal(
    check(traded2027, ['aa-2028-1']),
    'Stepien Rule: Alpha Apples cannot trade consecutive future 1st-round picks.'
  );

  // AA owns BB's 2028 first (acquired pick): it covers 2028 when AA sends 2027 + 2028.
  const withAcquired = base.map((p) =>
    p.id === 'bb-2028-1' ? { ...p, ownerTeamId: 'AA' } : p
  );
  assert.equal(check(withAcquired, ['aa-2027-1', 'aa-2028-1']), null);

  // A protected pick from another team is not cover: it can roll to a later year.
  const withProtected = withAcquired.map((p) =>
    p.id === 'bb-2028-1'
      ? {
          ...p,
          protection: { topN: 10, throughYear: 2028, fallback: 'second' as const },
        }
      : p
  );
  assert.equal(
    check(withProtected, ['aa-2027-1', 'aa-2028-1']),
    'Stepien Rule: Alpha Apples cannot trade consecutive future 1st-round picks.'
  );

  // A gap that already existed (no 2028 or 2029 first) does not block trading an
  // extra 2027 first, because AA still owns its own 2027 first.
  const preGap = base.map((p) =>
    p.id === 'bb-2027-1'
      ? { ...p, ownerTeamId: 'AA' }
      : p.id === 'aa-2028-1' || p.id === 'aa-2029-1'
        ? { ...p, ownerTeamId: 'BB' }
        : p
  );
  assert.equal(check(preGap, ['bb-2027-1']), null);

  // AA's 2027 first is owned by BB with protection through 2028: that
  // encumbers AA's 2028 first and 2029 second, so the 2028 first is not cover.
  // Sending the 2029 first would leave AA with no first in 2028 or 2029 if
  // the protections hold.
  const withRollover = base.map((p) =>
    p.id === 'aa-2027-1'
      ? {
          ...p,
          ownerTeamId: 'BB',
          protection: { topN: 4, throughYear: 2028, fallback: 'second' as const },
        }
      : p
  );
  assert.equal(
    check(withRollover, ['aa-2029-1'], ['bb-2031-2']),
    'Stepien Rule: Alpha Apples cannot trade consecutive future 1st-round picks.'
  );

  // A protection created in this trade encumbers its rollover targets too:
  // sending the protected 2027 first plus the 2029 first leaves no cover for
  // 2027-2029 if the protections hold.
  assert.equal(
    validateTrade(
      'AA',
      'BB',
      [],
      ['bb-p0'],
      players,
      teams,
      base,
      ['aa-2027-1', 'aa-2029-1'],
      ['bb-2027-2'],
      CAP,
      { 'aa-2027-1': { topN: 4, throughYear: 2028, fallback: 'second' } }
    ),
    'Stepien Rule: Alpha Apples cannot trade consecutive future 1st-round picks.'
  );
});

test('validateTrade: Stepien rule ignores the draft in progress and the draft just finished', () => {
  const teams = [
    makeTeam('AA', { city: 'Alpha', name: 'Apples' }),
    makeTeam('BB', { city: 'Beta', name: 'Bears' }),
  ];
  const players: Player[] = [];
  for (let i = 0; i < 10; i++) {
    players.push(makePlayer({ id: `aa-p${i}`, teamId: 'AA', ovr: 70, salaryM: 2, years: 2 }));
    players.push(makePlayer({ id: `bb-p${i}`, teamId: 'BB', ovr: 70, salaryM: 2, years: 2 }));
  }
  const years = [2027, 2028, 2029, 2030, 2031];
  const base = picksFor(['AA', 'BB'], years);
  const check = (
    picks: FutureDraftPick[],
    picksA: string[],
    stepienFromYear?: number
  ) =>
    validateTrade(
      'AA',
      'BB',
      [],
      ['bb-p0'],
      players,
      teams,
      picks,
      picksA,
      ['bb-2027-2'],
      CAP,
      {},
      {},
      undefined,
      true,
      stepienFromYear
    );

  // Free agency after the 2027 draft: AA already traded its 2027 first, and
  // the draft is over. Trading the 2028 first is legal (AA keeps 2029).
  const afterDraft = base.map((p) =>
    p.id === 'aa-2027-1' ? { ...p, ownerTeamId: 'BB' } : p
  );
  assert.equal(check(afterDraft, ['aa-2028-1']), 'Stepien Rule: Alpha Apples cannot trade consecutive future 1st-round picks.');
  assert.equal(check(afterDraft, ['aa-2028-1'], 2028), null);
  // Two future firsts in a row are still blocked when the draft year is ignored.
  assert.equal(check(afterDraft, ['aa-2028-1', 'aa-2029-1'], 2028), 'Stepien Rule: Alpha Apples cannot trade consecutive future 1st-round picks.');

  // During the 2027 draft: AA already traded its 2028 first. Trading the 2027
  // pick on the clock is legal (the 2027 draft is not a future draft).
  const draftDay = base.map((p) =>
    p.id === 'aa-2028-1' ? { ...p, ownerTeamId: 'BB' } : p
  );
  assert.equal(check(draftDay, ['aa-2027-1']), 'Stepien Rule: Alpha Apples cannot trade consecutive future 1st-round picks.');
  assert.equal(check(draftDay, ['aa-2027-1'], 2028), null);

  // AA already traded its 2027 first, then protects its 2028 first through
  // 2028: if the 2028 pick lands outside the top 4 it conveys to BB, the 2029
  // rollover never triggers, and AA has no first in 2027 or 2028.
  assert.equal(
    validateTrade(
      'AA',
      'BB',
      [],
      ['bb-p0'],
      players,
      teams,
      afterDraft,
      ['aa-2028-1'],
      ['bb-2027-2'],
      CAP,
      { 'aa-2028-1': { topN: 4, throughYear: 2028, fallback: 'unprotected' } },
      {},
      undefined,
      true,
      2027
    ),
    'Stepien Rule: Alpha Apples cannot trade consecutive future 1st-round picks.'
  );
});

// ---------------------------------------------------------------------------
// executeTrade: execution, decline message, purity
// ---------------------------------------------------------------------------

test('executeTrade: moves assets, grants a TPE, keeps inputs immutable', () => {
  const { teams, players } = overCapWorld();
  const before = JSON.stringify({ teams, players });

  const res = executeTrade('AA', 'BB', ['a-star'], ['b-star'], players, teams, [], [], [], 2026, CAP);
  assert.ok(res.ok && res.data);
  const data = res.data;
  assert.equal(data.players.find((p) => p.id === 'a-star')?.teamId, 'BB');
  assert.equal(res.data.players.find((p) => p.id === 'b-star')?.teamId, 'AA');
  // AA sent $14.3M and took back $14.0M, so it earns a $0.3M traded player exception.
  assert.equal(res.data.teams.find((t) => t.id === 'AA')?.tradeExceptionAmount, 300_000);
  // Every starter on both rosters is still on the roster.
  for (const t of data.teams) {
    const rosterIds = new Set<string>(data.players.filter((p) => p.teamId === t.id).map((p) => p.id));
    assert.ok(t.startingLineupIds.length >= 5);
    for (const id of t.startingLineupIds) assert.ok(rosterIds.has(id));
  }
  assert.equal(JSON.stringify({ teams, players }), before);
});

test('executeTrade: partner decline names the team and the reason', () => {
  const world = buildScenarioWorld();
  const exec = executeTrade(
    'ING',
    'MIN',
    ['kendrick', 'kovac'],
    ['stevens'],
    world.players,
    world.teams,
    world.picks,
    ['ing-2027-1'],
    [],
    world.seasonYear,
    world.salaryCap
  );
  assert.equal(exec.ok, false);
  assert.match(exec.error ?? '', /^MIN Club declined: .+\.$/);
});

test('executeTrade: pick-only swap still works', () => {
  const world = buildScenarioWorld();
  const res = executeTrade(
    'MIN',
    'BOT',
    [],
    [],
    world.players,
    world.teams,
    world.picks,
    ['min-2027-1'],
    ['bot-2027-1'],
    world.seasonYear,
    world.salaryCap
  );
  assert.ok(res.ok && res.data);
  assert.equal(res.data.futurePicks.find((p) => p.id === 'min-2027-1')?.ownerTeamId, 'BOT');
  assert.equal(res.data.futurePicks.find((p) => p.id === 'bot-2027-1')?.ownerTeamId, 'MIN');
  assert.equal(res.data.players.length, world.players.length);
});

// ---------------------------------------------------------------------------
// evaluateTradeAcceptance: shared CPU acceptance rule
// ---------------------------------------------------------------------------

test('evaluateTradeAcceptance: screenshot trade (76 C + 74 wing + 1 first for 90 C) is declined', () => {
  const { teams, players, picks, seasonYear, salaryCap } = buildScenarioWorld();
  const acc = evaluateTradeAcceptance(
    'MIN',
    ['kendrick', 'kovac'],
    ['ing-2027-1'],
    ['stevens'],
    [],
    players,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  assert.equal(acc.accepted, false);
  assert.ok(acc.incoming < acc.outgoing);
  assert.ok(acc.reasons.some((r) => /core piece|star|more value/.test(r)), acc.reasons.join(' | '));
  // Pure/deterministic: a second call returns the same verdict.
  const again = evaluateTradeAcceptance(
    'MIN',
    ['kendrick', 'kovac'],
    ['ing-2027-1'],
    ['stevens'],
    [],
    players,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  assert.deepEqual(again, acc);
});

test('evaluateTradeAcceptance: rebuilders want future value, contenders want win-now value', () => {
  const { teams, players, picks, seasonYear, salaryCap } = buildScenarioWorld();
  const evaluate = (
    partner: string,
    inPlayers: string[],
    inPicks: string[],
    outPlayers: string[],
    outPicks: string[] = []
  ) =>
    evaluateTradeAcceptance(
      partner,
      inPlayers,
      inPicks,
      outPlayers,
      outPicks,
      players,
      teams,
      picks,
      seasonYear,
      salaryCap
    );

  // Rebuilder sells its star for a blue-chip young player + three firsts: accepted.
  const packageDeal = evaluate('REB', ['bluechip'], ['bot-2027-1', 'bot-2029-1', 'bot-2031-1'], ['rebstar']);
  assert.equal(packageDeal.accepted, true, packageDeal.reasons.join(' | '));

  // A veteran + one first for the star is not enough future value / not enough value.
  const lowball = evaluate('REB', ['min2'], ['ing-2027-1'], ['rebstar']);
  assert.equal(lowball.accepted, false);
  // A young role player + one first does not beat the star premium either.
  const starPremium = evaluate('REB', ['bot8'], ['bot-2027-1'], ['rebstar']);
  assert.equal(starPremium.accepted, false);
  assert.ok(starPremium.reasons.some((r) => /star/.test(r)), starPremium.reasons.join(' | '));

  // Contender refuses to move a rotation starter for two firsts only (win-now rule).
  const coreForPicks = evaluate('MIN', [], ['ing-2027-1', 'ing-2029-1'], ['min4']);
  assert.equal(coreForPicks.accepted, false);
  assert.ok(coreForPicks.reasons.some((r) => /trying to win now/.test(r)), coreForPicks.reasons.join(' | '));

  // Rebuilder refuses a vet-for-vet swap with no pick or young player coming back.
  const vetSwap = evaluate('REB', ['min6'], [], ['rebvet']);
  assert.equal(vetSwap.accepted, false);
  assert.ok(vetSwap.reasons.some((r) => /rebuilding/.test(r)), vetSwap.reasons.join(' | '));
});

test('evaluateTradeAcceptance: a rebuilder young cornerstone needs a big overpay', () => {
  const { teams, players, picks, seasonYear, salaryCap } = buildScenarioWorld();
  // Add a 21-year-old cornerstone to the rebuilder (age <= 24 with 80 OVR / 90 potential).
  const withCore = [
    ...players,
    makePlayer({ id: 'rebcore', teamId: 'REB', pos: 'SG', ovr: 80, age: 21, pot: 90, salaryM: 8, years: 3 }),
  ];
  const dir = getTeamDirection('REB', teams, withCore);
  assert.ok(dir);
  assert.ok(dir.untouchableIds.includes('rebcore'));
  const lowball = evaluateTradeAcceptance(
    'REB',
    ['min6'],
    [],
    ['rebcore'],
    [],
    withCore,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  assert.equal(lowball.accepted, false);
  assert.ok(
    lowball.reasons.some((r) => /cornerstone/i.test(r)),
    lowball.reasons.join(' | ')
  );
});

test('evaluateTradeAcceptance: a selling team trades its star for young players and picks', () => {
  const seller: Team = {
    ...makeTeam('SEL', { wins: 13, losses: 17 }),
    franchisePlan: { direction: 'selling' },
  };
  const buyer = makeTeam('BUY', { wins: 22, losses: 8 });
  const teams = [seller, buyer];
  const players: Player[] = [
    makePlayer({ id: 'selstar', teamId: 'SEL', pos: 'SF', ovr: 89, age: 27, salaryM: 30, years: 3 }),
    makePlayer({ id: 'selcore', teamId: 'SEL', pos: 'SG', ovr: 80, age: 21, pot: 90, salaryM: 8, years: 3 }),
    makePlayer({ id: 'selvet', teamId: 'SEL', pos: 'PG', ovr: 80, age: 31, salaryM: 20, years: 2 }),
    makePlayer({ id: 'sel4', teamId: 'SEL', pos: 'PF', ovr: 72, age: 26, salaryM: 6, years: 2 }),
    makePlayer({ id: 'sel5', teamId: 'SEL', pos: 'C', ovr: 70, age: 24, salaryM: 4, years: 2 }),
    makePlayer({ id: 'y1', teamId: 'BUY', pos: 'SG', ovr: 79, age: 22, pot: 88, salaryM: 9, years: 3 }),
    makePlayer({ id: 'y2', teamId: 'BUY', pos: 'PG', ovr: 78, age: 21, pot: 86, salaryM: 8, years: 2 }),
    makePlayer({ id: 'y3', teamId: 'BUY', pos: 'PF', ovr: 77, age: 23, pot: 84, salaryM: 7, years: 3 }),
    makePlayer({ id: 'buystar', teamId: 'BUY', pos: 'SF', ovr: 89, age: 27, salaryM: 30, years: 3 }),
    makePlayer({ id: 'buyvet', teamId: 'BUY', pos: 'C', ovr: 82, age: 28, salaryM: 20, years: 3 }),
    makePlayer({ id: 'buy5', teamId: 'BUY', pos: 'PF', ovr: 74, age: 25, salaryM: 5, years: 2 }),
  ];
  for (const t of teams) {
    t.startingLineupIds = players
      .filter((p) => p.teamId === t.id)
      .sort((a, b) => b.ratings.overall - a.ratings.overall)
      .slice(0, 5)
      .map((p) => p.id);
  }
  const picks = picksFor(['SEL', 'BUY'], [2027, 2028, 2029, 2030, 2031]);
  const evaluate = (
    partner: string,
    inPlayers: string[],
    inPicks: string[],
    outPlayers: string[],
    outPicks: string[] = []
  ) =>
    evaluateTradeAcceptance(
      partner,
      inPlayers,
      inPicks,
      outPlayers,
      outPicks,
      players,
      teams,
      picks,
      2026,
      CAP
    );

  const dir = getTeamDirection('SEL', teams, players);
  assert.ok(dir);
  assert.equal(dir.mode, 'selling');
  assert.ok(!dir.untouchableIds.includes('selstar'), 'a selling team veteran star is available');
  assert.ok(dir.untouchableIds.includes('selcore'), 'a selling team keeps its young cornerstone');
  assert.ok(dir.shoppingIds.includes('selstar'), 'the star is on the selling block');

  // Three young players + picks for the star: accepted with no star coming back.
  const packageDeal = evaluate(
    'SEL',
    ['y1', 'y2', 'y3'],
    ['buy-2027-1', 'buy-2028-1', 'buy-2029-1'],
    ['selstar']
  );
  assert.equal(packageDeal.accepted, true, packageDeal.reasons.join(' | '));

  // Lowball packages are still declined.
  const vetLowball = evaluate('SEL', ['buyvet'], ['buy-2027-1'], ['selstar']);
  assert.equal(vetLowball.accepted, false);
  const roleLowball = evaluate('SEL', ['buy5'], ['buy-2027-1'], ['selstar']);
  assert.equal(roleLowball.accepted, false);
  assert.ok(
    roleLowball.reasons.some((r) => /star|more value/.test(r)),
    roleLowball.reasons.join(' | ')
  );

  // The young cornerstone still needs a big overpay.
  const coreLowball = evaluate(
    'SEL',
    ['buyvet', 'y1'],
    ['buy-2027-1', 'buy-2029-1'],
    ['selcore']
  );
  assert.equal(coreLowball.accepted, false);
  assert.ok(coreLowball.reasons.some((r) => /cornerstone/i.test(r)), coreLowball.reasons.join(' | '));

  // Age 23-24 prospects need 85+ potential (or 80+ OVR) to be cornerstones;
  // low-upside 23-24 year olds are normal trade assets.
  const age24Prospect = makePlayer({
    id: 'selprospect',
    teamId: 'SEL',
    pos: 'SF',
    ovr: 78,
    age: 24,
    pot: 83,
    salaryM: 5,
    years: 2,
  });
  const age24High = makePlayer({
    id: 'selhigh',
    teamId: 'SEL',
    pos: 'SG',
    ovr: 78,
    age: 23,
    pot: 86,
    salaryM: 5,
    years: 2,
  });
  const age22Prospect = makePlayer({
    id: 'selkid',
    teamId: 'SEL',
    pos: 'PG',
    ovr: 78,
    age: 22,
    pot: 83,
    salaryM: 5,
    years: 2,
  });
  const withProspects = [...players, age24Prospect, age24High, age22Prospect];
  const prospectDir = getTeamDirection('SEL', teams, withProspects);
  assert.ok(prospectDir);
  assert.ok(!prospectDir.untouchableIds.includes('selprospect'), 'age 24 with 83 potential is movable');
  assert.ok(prospectDir.untouchableIds.includes('selhigh'), 'age 23 with 86 potential is a cornerstone');
  assert.ok(prospectDir.untouchableIds.includes('selkid'), 'age 22 with 83 potential is a cornerstone');

  // Selling teams price picks like rebuilders, well above a contending team.
  const ctx = buildTradeContext(teams, players, picks, 2026, CAP);
  const pick = picks.find((p) => p.id === 'buy-2027-1');
  assert.ok(pick);
  const selPick = draftPickTradeValueForTeam(pick, 'SEL', players, teams, 2026, CAP, ctx);
  const buyPick = draftPickTradeValueForTeam(pick, 'BUY', players, teams, 2026, CAP, ctx);
  assert.ok(selPick > buyPick * 1.15, `${selPick} vs ${buyPick}`);
});

test('evaluateTradeAcceptance: win-now teams trade role starters for upgrades, not picks', () => {
  const { teams, players, picks, seasonYear, salaryCap } = buildScenarioWorld();
  const dir = getTeamDirection('MIN', teams, players);
  assert.ok(dir);
  // Core star (90 OVR center) stays untouchable; the 79 OVR role starter is movable.
  assert.ok(dir.untouchableIds.includes('stevens'));
  assert.ok(!dir.untouchableIds.includes('min4'), 'a role starter is available for an upgrade');

  const upgrade = makePlayer({
    id: 'ingwing',
    teamId: 'ING',
    pos: 'SF',
    ovr: 83,
    age: 26,
    salaryM: 14,
    years: 3,
  });
  const withWing = [...players, upgrade];
  // A clear upgrade on the wing: accepted.
  const fairUpgrade = evaluateTradeAcceptance(
    'MIN',
    ['ingwing'],
    [],
    ['min4'],
    [],
    withWing,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  assert.equal(fairUpgrade.accepted, true, fairUpgrade.reasons.join(' | '));

  // A package of picks only for the same starter is still declined (win-now rule).
  const picksOnly = evaluateTradeAcceptance(
    'MIN',
    [],
    ['ing-2027-1', 'ing-2029-1'],
    ['min4'],
    [],
    withWing,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  assert.equal(picksOnly.accepted, false);
  assert.ok(picksOnly.reasons.some((r) => /trying to win now/.test(r)), picksOnly.reasons.join(' | '));

  // The untouchable core star still needs a star-level player back.
  const lowballStar = evaluateTradeAcceptance(
    'MIN',
    ['ingwing'],
    ['ing-2027-1'],
    ['stevens'],
    [],
    withWing,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  assert.equal(lowballStar.accepted, false);
  assert.ok(lowballStar.reasons.some((r) => /core piece/.test(r)), lowballStar.reasons.join(' | '));
});

// ---------------------------------------------------------------------------
// Valuation: direction, contract, age, injury, picks
// ---------------------------------------------------------------------------

test('team direction: contenders value win-now, rebuilders value the future', () => {
  const { teams, players } = buildScenarioWorld();
  const min = getTeamDirection('MIN', teams, players);
  const reb = getTeamDirection('REB', teams, players);
  assert.ok(min);
  assert.ok(reb);
  assert.ok(min.winNowWeight >= 0.6, `${min.tier} ${min.blendedPct}`);
  assert.ok(reb.winNowWeight <= 0.3, `${reb.tier} ${reb.blendedPct}`);
  assert.ok(min.untouchableIds.includes('stevens'));
  assert.equal(getTeamDirection('NOPE', teams, players), null);
  // A 90 OVR player's base value sits in the star tier.
  const stevens = players.find((p) => p.id === 'stevens');
  assert.ok(stevens);
  const base = playerTradeValue(stevens);
  assert.ok(base >= 125 && base <= 145, `${base}`);
});

test('player value: contract surplus, option, age and injury risk move value as designed', () => {
  const { teams, players, picks, seasonYear, salaryCap } = buildScenarioWorld();
  const ctx = buildTradeContext(teams, players, picks, seasonYear, salaryCap);
  const value = (p: Player) => playerTradeValueForTeam(p, 'MIN', players, teams, salaryCap, ctx);

  const base = makePlayer({ id: 'cv1', teamId: 'MIN', pos: 'SG', ovr: 82, age: 27, salaryM: 16, years: 3 });
  const bargain = makePlayer({ id: 'cv2', teamId: 'MIN', pos: 'SG', ovr: 82, age: 27, salaryM: 8, years: 3 });
  const overpay1 = makePlayer({ id: 'cv3', teamId: 'MIN', pos: 'SG', ovr: 82, age: 27, salaryM: 34, years: 1 });
  const overpay3 = makePlayer({ id: 'cv4', teamId: 'MIN', pos: 'SG', ovr: 82, age: 27, salaryM: 34, years: 3 });
  const option3 = makePlayer({ id: 'cv5', teamId: 'MIN', pos: 'SG', ovr: 82, age: 27, salaryM: 16, years: 3, option: true });
  const oldStar = makePlayer({ id: 'cv6', teamId: 'MIN', pos: 'SG', ovr: 82, age: 34, salaryM: 16, years: 3 });
  const injured = makePlayer({
    id: 'cv7',
    teamId: 'MIN',
    pos: 'SG',
    ovr: 82,
    age: 27,
    salaryM: 16,
    years: 3,
    injury: { description: 'Torn ACL', daysRemaining: 200, seasonEnding: true },
  });
  const fragile = makePlayer({
    id: 'cv8',
    teamId: 'MIN',
    pos: 'SG',
    ovr: 82,
    age: 27,
    salaryM: 16,
    years: 3,
    history: [
      { description: 'Hamstring', daysOut: 30, seasonYear: 2024 },
      { description: 'Ankle', daysOut: 12, seasonYear: 2025 },
    ],
  });

  assert.ok(value(bargain) > value(base), 'bargain contract adds value');
  assert.ok(value(overpay3) < value(overpay1) && value(overpay1) < value(base), 'overpay hurts more per year');
  assert.ok(value(option3) < value(base), 'player option lowers value');
  assert.ok(value(oldStar) < value(base), 'age 34 worth less than age 27 at the same OVR');
  assert.ok(value(injured) < value(base), 'current major injury lowers value');
  assert.ok(value(fragile) < value(base), 'injury history lowers value');
});

test('pick value: roster-strength projection at 0-0 and direction weighting', () => {
  const { teams, players, seasonYear, salaryCap } = buildScenarioWorld();
  const ctx = buildTradeContext(teams, players, [], seasonYear, salaryCap);

  const zeroTeams = [makeTeam('STR', { wins: 0, losses: 0 }), makeTeam('WEA', { wins: 0, losses: 0 })];
  const zPlayers: Player[] = [];
  for (let i = 0; i < 10; i++) {
    zPlayers.push(makePlayer({ id: `str${i}`, teamId: 'STR', pos: 'PG', ovr: 84 - i, salaryM: 8, years: 3 }));
    zPlayers.push(makePlayer({ id: `wea${i}`, teamId: 'WEA', pos: 'PG', ovr: 72 - i, salaryM: 8, years: 3 }));
  }
  const strongPick = evaluateDraftPickTradeValue(makePick('sp', 2027, 1, 'STR'), zeroTeams, 2026, zPlayers);
  const weakPick = evaluateDraftPickTradeValue(makePick('wp', 2027, 1, 'WEA'), zeroTeams, 2026, zPlayers);
  assert.ok(weakPick > strongPick + 3, `${weakPick} vs ${strongPick}`);

  const pick = makePick('x', 2027, 1, 'REB');
  const rebValue = draftPickTradeValueForTeam(pick, 'REB', players, teams, seasonYear, salaryCap, ctx);
  const titleValue = draftPickTradeValueForTeam(pick, 'BOT', players, teams, seasonYear, salaryCap, ctx);
  assert.ok(rebValue > titleValue, 'rebuilding team values a pick more than a title team');
});

test('pick value: lottery order and draft class strength move pick value', () => {
  const teams = [
    makeTeam('BAD', { wins: 10, losses: 72 }),
    makeTeam('GOOD', { wins: 60, losses: 22 }),
    ...Array.from({ length: 28 }, (_, i) =>
      makeTeam(`F${String(i).padStart(2, '0')}`, { wins: 41, losses: 41 })
    ),
  ];
  const others = teams.filter((t) => t.id !== 'GOOD' && t.id !== 'BAD');
  // Final order after the lottery: GOOD jumped to #1, BAD fell to #30.
  const order: DraftPick[] = [
    { pick: 1, teamId: 'GOOD', originalTeamId: 'GOOD', round: 1, playerId: null },
    ...others.map((t, i) => ({
      pick: i + 2,
      teamId: t.id,
      originalTeamId: t.id,
      round: 1 as const,
      playerId: null,
    })),
    { pick: 30, teamId: 'BAD', originalTeamId: 'BAD', round: 1, playerId: null },
    ...teams.map((t, i) => ({
      pick: 31 + i,
      teamId: t.id,
      originalTeamId: t.id,
      round: 2 as const,
      playerId: null,
    })),
  ];
  const badPick = makePick('bad', 2027, 1, 'BAD');
  const goodPick = makePick('good', 2027, 1, 'GOOD');
  // Before the lottery: the worst team's pick projects as the best.
  const projBad = evaluateDraftPickTradeValue(badPick, teams, 2026);
  const projGood = evaluateDraftPickTradeValue(goodPick, teams, 2026);
  assert.ok(projBad > projGood + 10, `${projBad} vs ${projGood}`);

  const market = { draftYear: 2027, order, classStrength: 1 };
  const lotGood = evaluateDraftPickTradeValue(goodPick, teams, 2026, undefined, undefined, market);
  const lotBad = evaluateDraftPickTradeValue(badPick, teams, 2026, undefined, undefined, market);
  // #1 pick with an average class = 24 + 52 = 76; #30 pick = 24.
  assert.ok(Math.abs(lotGood - 76) < 0.01, `${lotGood}`);
  assert.ok(Math.abs(lotBad - 24) < 0.01, `${lotBad}`);
  assert.ok(lotGood > lotBad + 40, `${lotGood} vs ${lotBad}`);

  // Picks for other draft years keep their projections.
  const nextYear = makePick('ny', 2028, 1, 'BAD');
  assert.equal(
    evaluateDraftPickTradeValue(nextYear, teams, 2026, undefined, undefined, market),
    evaluateDraftPickTradeValue(nextYear, teams, 2026)
  );

  // Draft class strength scales the pick value.
  const strong = evaluateDraftPickTradeValue(goodPick, teams, 2026, undefined, undefined, {
    ...market,
    classStrength: 1.25,
  });
  const weak = evaluateDraftPickTradeValue(goodPick, teams, 2026, undefined, undefined, {
    ...market,
    classStrength: 0.8,
  });
  assert.ok(Math.abs(strong - 76 * 1.25) < 0.01, `${strong}`);
  assert.ok(Math.abs(weak - 76 * 0.8) < 0.01, `${weak}`);

  // Second-round picks follow the round-2 order (inverse of round 1).
  const badSecond = makePick('bad2', 2027, 2, 'BAD');
  const goodSecond = makePick('good2', 2027, 2, 'GOOD');
  const lotBad2 = evaluateDraftPickTradeValue(badSecond, teams, 2026, undefined, undefined, market);
  const lotGood2 = evaluateDraftPickTradeValue(goodSecond, teams, 2026, undefined, undefined, market);
  assert.ok(lotBad2 > lotGood2, `${lotBad2} vs ${lotGood2}`);

  // The trade context passes the market to team-relative pick values too.
  const ctxPlain = buildTradeContext(teams, [], [goodPick], 2026, CAP);
  const ctxMarket = buildTradeContext(teams, [], [goodPick], 2026, CAP, market);
  const plainVal = draftPickTradeValueForTeam(goodPick, 'GOOD', [], teams, 2026, CAP, ctxPlain);
  const marketVal = draftPickTradeValueForTeam(goodPick, 'GOOD', [], teams, 2026, CAP, ctxMarket);
  assert.ok(marketVal > plainVal, `${marketVal} vs ${plainVal}`);
});

// ---------------------------------------------------------------------------
// Trade counteroffers & pick protections
// ---------------------------------------------------------------------------

test('buildTradeCounterOffer: adds the cheapest user asset that makes the partner accept', () => {
  const { teams, players, picks, seasonYear, salaryCap } = buildScenarioWorld();
  // BOT (title team) asks ING (bubble) for ing5 (78 PF). Without enough value
  // back, ING declines; the counter adds user players and/or picks until the
  // shared acceptance rule passes and the deal also passes every hard rule.
  const offer = (
    userPlayers: string[],
    userPicks: string[]
  ) =>
    evaluateTradeAcceptance(
      'ING',
      userPlayers,
      userPicks,
      ['ing5'],
      [],
      players,
      teams,
      picks,
      seasonYear,
      salaryCap
    );
  // A cheap bench player alone is declined.
  assert.equal(offer(['bot11'], []).accepted, false);

  const counter = buildTradeCounterOffer(
    'BOT',
    'ING',
    ['bot11'],
    ['ing5'],
    [],
    [],
    players,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  assert.ok(counter, 'a counter exists');
  assert.ok(counter.addedPlayerIds.length + counter.addedPickIds.length > 0);
  assert.ok(counter.userPlayerIds.includes('bot11'), 'keeps the original user asset');
  const verdict = offer(counter.userPlayerIds, counter.userPickIds);
  assert.equal(verdict.accepted, true, verdict.reasons.join(' | '));

  const exec = executeTrade(
    'BOT',
    'ING',
    counter.userPlayerIds,
    counter.partnerPlayerIds,
    players,
    teams,
    picks,
    counter.userPickIds,
    counter.partnerPickIds,
    seasonYear,
    salaryCap
  );
  assert.ok(exec.ok, exec.error);

  // An accepted offer has no counter, and an impossible ask (a core piece)
  // returns null instead of a bogus package.
  const accepted = buildTradeCounterOffer(
    'REB',
    'BOT',
    ['bluechip'],
    ['rebstar'],
    [],
    [],
    players,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  assert.equal(accepted, null);
  const impossible = buildTradeCounterOffer(
    'ING',
    'MIN',
    ['kendrick', 'kovac'],
    ['stevens'],
    ['ing-2027-1'],
    [],
    players,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  assert.equal(impossible, null);
});

test('pick protections: validate, execute and value NBA-style protected firsts', () => {
  const teams = [
    makeTeam('AA', { city: 'Alpha', name: 'Apples', wins: 5, losses: 25 }),
    makeTeam('BB', { city: 'Beta', name: 'Bears', wins: 20, losses: 10 }),
  ];
  const players: Player[] = [];
  for (let i = 0; i < 10; i++) {
    players.push(makePlayer({ id: `aa-p${i}`, teamId: 'AA', ovr: 70, salaryM: 2, years: 2 }));
    players.push(makePlayer({ id: `bb-p${i}`, teamId: 'BB', ovr: 70, salaryM: 2, years: 2 }));
  }
  const picks = picksFor(['AA', 'BB'], [2027, 2028, 2029, 2030]);

  // AA protects its 2027 first (top 4 through 2028, then unprotected) in a
  // pick swap with BB.
  const top4: PickProtection = { topN: 4, throughYear: 2028, fallback: 'unprotected' };
  assert.equal(
    validateTrade('AA', 'BB', [], [], players, teams, picks, ['aa-2027-1'], ['bb-2027-1'], CAP, {
      'aa-2027-1': top4,
    }),
    null
  );
  const res = executeTrade(
    'AA',
    'BB',
    [],
    [],
    players,
    teams,
    picks,
    ['aa-2027-1'],
    ['bb-2027-1'],
    2026,
    CAP,
    { 'aa-2027-1': top4 }
  );
  assert.ok(res.ok && res.data, res.error);
  const moved = res.data.futurePicks.find((p) => p.id === 'aa-2027-1');
  assert.equal(moved?.ownerTeamId, 'BB');
  assert.deepEqual(moved?.protection, top4);

  // A lottery protection that converts to a second-round pick is valid.
  const lotterySecond: PickProtection = {
    lottery: true,
    throughYear: 2027,
    fallback: 'second',
  };
  assert.equal(
    validateTrade('AA', 'BB', [], [], players, teams, picks, ['aa-2027-1'], ['bb-2027-1'], CAP, {
      'aa-2027-1': lotterySecond,
    }),
    null
  );

  // Hard rules on the protection itself.
  const asSecond = validateTrade('AA', 'BB', [], [], players, teams, picks, ['aa-2027-2'], ['bb-2027-2'], CAP, {
    'aa-2027-2': top4,
  });
  assert.match(asSecond ?? '', /first-round/i);
  const notInDeal = validateTrade('AA', 'BB', [], [], players, teams, picks, ['aa-2027-2'], ['bb-2027-2'], CAP, {
    'aa-2027-1': top4,
  });
  assert.match(notInDeal ?? '', /same deal/i);
  const bothRanges = validateTrade('AA', 'BB', [], [], players, teams, picks, ['aa-2027-1'], ['bb-2027-1'], CAP, {
    'aa-2027-1': { topN: 4, lottery: true, throughYear: 2027, fallback: 'unprotected' },
  });
  assert.match(bothRanges ?? '', /either a top-N or a lottery/i);
  const noRange = validateTrade('AA', 'BB', [], [], players, teams, picks, ['aa-2027-1'], ['bb-2027-1'], CAP, {
    'aa-2027-1': { throughYear: 2027, fallback: 'unprotected' },
  });
  assert.match(noRange ?? '', /either a top-N or a lottery/i);
  const badTopN = validateTrade('AA', 'BB', [], [], players, teams, picks, ['aa-2027-1'], ['bb-2027-1'], CAP, {
    'aa-2027-1': { topN: 30, throughYear: 2027, fallback: 'unprotected' },
  });
  assert.match(badTopN ?? '', /between 1 and 29/i);
  const tooLong = validateTrade('AA', 'BB', [], [], players, teams, picks, ['aa-2027-1'], ['bb-2027-1'], CAP, {
    'aa-2027-1': { topN: 4, throughYear: 2030, fallback: 'unprotected' },
  });
  assert.match(tooLong ?? '', /1 to 3 drafts/i);
  const badFallback = validateTrade('AA', 'BB', [], [], players, teams, picks, ['aa-2027-1'], ['bb-2027-1'], CAP, {
    'aa-2027-1': { topN: 4, throughYear: 2027, fallback: 'first' } as unknown as PickProtection,
  });
  assert.match(badFallback ?? '', /fallback/i);

  // Rollover targets must still be owned by the original team...
  const targetTraded = picks.map((p) =>
    p.id === 'aa-2029-1' ? { ...p, ownerTeamId: 'BB' } : p
  );
  const noRollover = validateTrade(
    'AA',
    'BB',
    [],
    [],
    players,
    teams,
    targetTraded,
    ['aa-2027-1'],
    ['bb-2027-1'],
    CAP,
    { 'aa-2027-1': top4 }
  );
  assert.match(noRollover ?? '', /rollover/i);
  const secondFallbackTraded = picks.map((p) =>
    p.id === 'aa-2028-2' ? { ...p, ownerTeamId: 'BB' } : p
  );
  const noSecond = validateTrade(
    'AA',
    'BB',
    [],
    [],
    players,
    teams,
    secondFallbackTraded,
    ['aa-2027-1'],
    ['bb-2027-1'],
    CAP,
    { 'aa-2027-1': lotterySecond }
  );
  assert.match(noSecond ?? '', /rollover/i);

  // ...and a pick committed to a rollover cannot be traded or re-protected.
  const protectedElsewhere = picks.map((p) =>
    p.id === 'aa-2027-1' ? { ...p, ownerTeamId: 'BB', protection: top4 } : p
  );
  const encumberedTrade = validateTrade(
    'AA',
    'BB',
    [],
    [],
    players,
    teams,
    protectedElsewhere,
    ['aa-2028-1'],
    ['bb-2028-1'],
    CAP
  );
  assert.match(encumberedTrade ?? '', /rollover for a protected pick/i);
  const protectedOwnPick = picks.map((p) =>
    p.id === 'aa-2027-1' ? { ...p, protection: top4 } : p
  );
  const alreadyProtected = validateTrade(
    'AA',
    'BB',
    [],
    [],
    players,
    teams,
    protectedOwnPick,
    ['aa-2027-1'],
    ['bb-2027-1'],
    CAP,
    { 'aa-2027-1': lotterySecond }
  );
  assert.match(alreadyProtected ?? '', /already carries a protection/i);

  // Pick value: an unprotected first of the worst team is worth most; a
  // multi-year protection is worth less than a single-year one, and a
  // second-round fallback is worth less than an unprotected first.
  const league = [...teams];
  for (let i = 2; i < 30; i++) {
    league.push(makeTeam(`T${String(i).padStart(2, '0')}`, { wins: 15, losses: 15 }));
  }
  const open = evaluateDraftPickTradeValue(makePick('o', 2027, 1, 'AA'), league, 2026, players);
  const singleYear = evaluateDraftPickTradeValue(
    {
      ...makePick('s', 2027, 1, 'AA'),
      protection: { topN: 4, throughYear: 2027, fallback: 'unprotected' },
    },
    league,
    2026,
    players
  );
  const multiYear = evaluateDraftPickTradeValue(
    { ...makePick('p', 2027, 1, 'AA'), protection: top4 },
    league,
    2026,
    players
  );
  const lotterySecondValue = evaluateDraftPickTradeValue(
    {
      ...makePick('l', 2027, 1, 'AA'),
      protection: { lottery: true, throughYear: 2029, fallback: 'second' },
    },
    league,
    2026,
    players
  );
  assert.ok(singleYear < open, `${singleYear} vs ${open}`);
  assert.ok(multiYear < singleYear, `${multiYear} vs ${singleYear}`);
  assert.ok(lotterySecondValue < multiYear, `${lotterySecondValue} vs ${multiYear}`);
  // A contender's late first is not affected by a top-4 protection.
  const lateOpen = evaluateDraftPickTradeValue(makePick('lo', 2027, 1, 'BB'), league, 2026, players);
  const lateProt = evaluateDraftPickTradeValue(
    { ...makePick('lp', 2027, 1, 'BB'), protection: top4 },
    league,
    2026,
    players
  );
  assert.ok(Math.abs(lateProt - lateOpen) < 0.01, `${lateProt} vs ${lateOpen}`);
  // A lottery protection on a contender's late first is also irrelevant.
  const lateLottery = evaluateDraftPickTradeValue(
    {
      ...makePick('ll', 2027, 1, 'BB'),
      protection: { lottery: true, throughYear: 2027, fallback: 'unprotected' },
    },
    league,
    2026,
    players
  );
  assert.ok(Math.abs(lateLottery - lateOpen) < 0.01, `${lateLottery} vs ${lateOpen}`);
});

test('pick protections: 3-2-1 lottery rule bans top-12 through top-15 protections on 2027+ picks', () => {
  const teams = [
    makeTeam('AA', { city: 'Alpha', name: 'Apples', wins: 5, losses: 25 }),
    makeTeam('BB', { city: 'Beta', name: 'Bears', wins: 20, losses: 10 }),
  ];
  const players: Player[] = [];
  for (let i = 0; i < 10; i++) {
    players.push(makePlayer({ id: `aa-p${i}`, teamId: 'AA', ovr: 70, salaryM: 2, years: 2 }));
    players.push(makePlayer({ id: `bb-p${i}`, teamId: 'BB', ovr: 70, salaryM: 2, years: 2 }));
  }
  const picks = picksFor(['AA', 'BB'], [2026, 2027, 2028, 2029]);
  const check = (pickId: string, year: number, topN: number) =>
    validateTrade('AA', 'BB', [], [], players, teams, picks, [pickId], ['bb-2026-2'], CAP, {
      [pickId]: { topN, throughYear: year, fallback: 'unprotected' },
    });

  for (const topN of [12, 13, 14, 15]) {
    const res = check('aa-2027-1', 2027, topN);
    assert.match(res ?? '', /3-2-1 lottery/i, `top ${topN} on a 2027 pick is banned`);
  }
  for (const topN of [11, 16]) {
    assert.equal(check('aa-2027-1', 2027, topN), null, `top ${topN} is still allowed`);
  }
  // The ban covers every pick from the 2027 draft onward, not later years only.
  assert.match(check('aa-2028-1', 2028, 12) ?? '', /3-2-1 lottery/i);
  // Pre-2027 picks and lottery protections are not affected.
  assert.equal(check('aa-2026-1', 2026, 12), null);
  const lottery = validateTrade('AA', 'BB', [], [], players, teams, picks, ['aa-2027-1'], ['bb-2026-2'], CAP, {
    'aa-2027-1': { lottery: true, throughYear: 2027, fallback: 'second' },
  });
  assert.equal(lottery, null);
});

test('pick swaps: grant swap rights, validate the hard rules and value the option', () => {
  const teams = [
    makeTeam('AA', { city: 'Alpha', name: 'Apples', wins: 5, losses: 25 }),
    makeTeam('BB', { city: 'Beta', name: 'Bears', wins: 20, losses: 10 }),
  ];
  const players: Player[] = [];
  for (let i = 0; i < 10; i++) {
    players.push(makePlayer({ id: `aa-p${i}`, teamId: 'AA', ovr: 70, salaryM: 2, years: 2 }));
    players.push(makePlayer({ id: `bb-p${i}`, teamId: 'BB', ovr: 70, salaryM: 2, years: 2 }));
  }
  const picks = picksFor(['AA', 'BB'], [2027, 2028, 2029]);

  // AA gives BB swap rights on AA's 2027 first for BB's 2027 second-round pick.
  assert.equal(
    validateTrade('AA', 'BB', [], [], players, teams, picks, [], ['bb-2027-2'], CAP, {}, {
      'aa-2027-1': 'BB',
    }),
    null
  );
  const res = executeTrade(
    'AA',
    'BB',
    [],
    [],
    players,
    teams,
    picks,
    [],
    ['bb-2027-2'],
    2026,
    CAP,
    {},
    { 'aa-2027-1': 'BB' }
  );
  assert.ok(res.ok && res.data, res.error);
  const granted = res.data.futurePicks.find((p) => p.id === 'aa-2027-1');
  assert.equal(granted?.ownerTeamId, 'AA', 'the pick stays with the granting team');
  assert.deepEqual(granted?.swap, { holderTeamId: 'BB' });
  assert.equal(
    res.data.futurePicks.find((p) => p.id === 'bb-2027-2')?.ownerTeamId,
    'AA'
  );

  // Hard rules.
  const asSecond = validateTrade('AA', 'BB', [], [], players, teams, picks, [], ['bb-2027-2'], CAP, {}, {
    'aa-2027-2': 'BB',
  });
  assert.match(asSecond ?? '', /first-round/i);
  const holderWrong = validateTrade('AA', 'BB', [], [], players, teams, picks, ['aa-2027-2'], ['bb-2027-2'], CAP, {}, {
    'aa-2027-1': 'AA',
  });
  assert.match(holderWrong ?? '', /other team/i);
  const alsoTraded = validateTrade(
    'AA',
    'BB',
    [],
    [],
    players,
    teams,
    picks,
    ['aa-2027-1'],
    ['bb-2027-1'],
    CAP,
    {},
    { 'aa-2027-1': 'BB' }
  );
  assert.match(alsoTraded ?? '', /cannot also carry a swap right/i);
  const protectedPick: FutureDraftPick[] = picks.map((p) =>
    p.id === 'aa-2027-1'
      ? { ...p, protection: { topN: 4, throughYear: 2027, fallback: 'unprotected' } }
      : p
  );
  const onProtected = validateTrade('AA', 'BB', [], [], players, teams, protectedPick, [], ['bb-2027-2'], CAP, {}, {
    'aa-2027-1': 'BB',
  });
  assert.match(onProtected ?? '', /protected pick cannot carry swap rights/i);
  const notOwned: FutureDraftPick[] = picks.map((p) =>
    p.id === 'bb-2027-1' ? { ...p, ownerTeamId: 'AA' } : p
  );
  const noOwnPick = validateTrade('AA', 'BB', [], [], players, teams, notOwned, [], ['bb-2027-2'], CAP, {}, {
    'aa-2027-1': 'BB',
  });
  assert.match(noOwnPick ?? '', /own its own first-round pick/i);
  const existingSwap: FutureDraftPick[] = picks.map((p) =>
    p.id === 'aa-2027-1' ? { ...p, swap: { holderTeamId: 'BB' } } : p
  );
  const alreadySwapped = validateTrade('AA', 'BB', [], [], players, teams, existingSwap, [], ['bb-2027-2'], CAP, {}, {
    'aa-2027-1': 'BB',
  });
  assert.match(alreadySwapped ?? '', /already carries swap rights/i);
  const bothWays = validateTrade('AA', 'BB', [], [], players, teams, picks, [], [], CAP, {}, {
    'aa-2027-1': 'BB',
    'bb-2027-1': 'AA',
  });
  assert.match(bothWays ?? '', /both ways/i);
  // A pick with swap rights cannot be protected.
  const withSwap = validateTrade(
    'AA',
    'BB',
    [],
    [],
    players,
    teams,
    existingSwap,
    ['aa-2027-1'],
    ['bb-2027-1'],
    CAP,
    { 'aa-2027-1': { topN: 4, throughYear: 2027, fallback: 'unprotected' } }
  );
  assert.match(withSwap ?? '', /swap rights cannot carry a protection/i);

  // Protection and swap rights cannot collide on the same pick in one deal.
  const protection = { topN: 4, throughYear: 2028, fallback: 'second' as const };
  const swapTarget = validateTrade(
    'AA',
    'BB',
    [],
    [],
    players,
    teams,
    picks,
    ['aa-2027-1'],
    ['bb-2027-2'],
    CAP,
    { 'aa-2027-1': protection },
    { 'aa-2028-1': 'BB' }
  );
  assert.match(swapTarget ?? '', /rollover pick cannot also carry swap rights/i);
  // The holder's own counter-pick cannot be a rollover target either.
  const holderCounter = validateTrade(
    'AA',
    'BB',
    [],
    [],
    players,
    teams,
    picks,
    ['aa-2027-2'],
    ['bb-2027-1'],
    CAP,
    { 'bb-2027-1': protection },
    { 'aa-2028-1': 'BB' }
  );
  assert.match(holderCounter ?? '', /rollover pick cannot also be used in a swap/i);

  // Swap option value: a bad team's pick is valuable to a good team; the
  // reverse (a good team's pick for a bad team) is worth nothing.
  const league = [...teams];
  for (let i = 2; i < 30; i++) {
    league.push(makeTeam(`T${String(i).padStart(2, '0')}`, { wins: 15, losses: 15 }));
  }
  const worstPick = makePick('aa-2027-1', 2027, 1, 'AA');
  const bestPick = makePick('bb-2027-1', 2027, 1, 'BB');
  const swapForGoodTeam = evaluatePickSwapValue(
    worstPick,
    'BB',
    [worstPick, bestPick],
    league,
    2026,
    players
  );
  assert.ok(swapForGoodTeam > 0, `swap value ${swapForGoodTeam}`);
  const swapForBadTeam = evaluatePickSwapValue(
    bestPick,
    'AA',
    [worstPick, bestPick],
    league,
    2026,
    players
  );
  assert.equal(swapForBadTeam, 0);
  // The acceptance rule counts the swap right as incoming value for BB.
  const verdict = evaluateTradeAcceptance(
    'BB',
    [],
    [],
    [],
    ['bb-2027-2'],
    players,
    teams,
    picks,
    2026,
    CAP,
    undefined,
    { 'aa-2027-1': 'BB' }
  );
  assert.ok(verdict.incoming > 0);
});

test('pick swaps: acquired firsts can carry swap rights and a granted swap is an outgoing cost for the grantor', () => {
  const teams = [
    makeTeam('AA', { city: 'Alpha', name: 'Apples', wins: 5, losses: 25 }),
    makeTeam('BB', { city: 'Beta', name: 'Bears', wins: 22, losses: 8 }),
    makeTeam('CC', { city: 'Gamma', name: 'Gators', wins: 4, losses: 26 }),
  ];
  for (let i = 2; i < 30; i++) {
    teams.push(makeTeam(`T${String(i).padStart(2, '0')}`, { wins: 15, losses: 15 }));
  }
  const players: Player[] = [];
  for (const t of ['AA', 'BB', 'CC']) {
    for (let i = 0; i < 10; i++) {
      players.push(makePlayer({ id: `${t.toLowerCase()}-p${i}`, teamId: t, ovr: 70, salaryM: 2, years: 2 }));
    }
  }
  // AA owns CC's 2027 first (acquired pick) and BB still owns its own 2027 first.
  const picks = picksFor(['AA', 'BB', 'CC'], [2027, 2028]).map((p) =>
    p.id === 'cc-2027-1' ? { ...p, ownerTeamId: 'AA' } : p
  );
  assert.equal(
    validateTrade('AA', 'BB', [], [], players, teams, picks, [], ['bb-2027-2'], CAP, {}, {
      'cc-2027-1': 'BB',
    }),
    null
  );
  const res = executeTrade(
    'AA',
    'BB',
    [],
    [],
    players,
    teams,
    picks,
    [],
    ['bb-2027-2'],
    2026,
    CAP,
    {},
    { 'cc-2027-1': 'BB' }
  );
  assert.ok(res.ok && res.data, res.error);
  const granted = res.data.futurePicks.find((p) => p.id === 'cc-2027-1');
  assert.equal(granted?.ownerTeamId, 'AA', 'the acquired pick stays with its owner');
  assert.deepEqual(granted?.swap, { holderTeamId: 'BB' });

  // AA cannot grant BB a swap on BB's own first (BB no longer owns it).
  const bbOwn = picks.map((p) => (p.id === 'bb-2027-1' ? { ...p, ownerTeamId: 'AA' } : p));
  const selfSwap = validateTrade('AA', 'BB', [], [], players, teams, bbOwn, [], ['bb-2027-2'], CAP, {}, {
    'bb-2027-1': 'BB',
  });
  assert.match(selfSwap ?? '', /own its own first-round pick/i);

  // The acquired pick's value as a swap option is the holder's option value.
  const acquired = picks.find((p) => p.id === 'cc-2027-1')!;
  const swapValue = evaluatePickSwapValue(acquired, 'BB', picks, teams, 2026, players);
  assert.ok(swapValue > 0, `swap value ${swapValue}`);

  // A swap granted by the partner (AA) counts as outgoing value for AA in the
  // acceptance check; a swap granted to the partner counts as incoming.
  const withoutSwap = evaluateTradeAcceptance('AA', [], [], [], ['aa-2027-2'], players, teams, picks, 2026, CAP);
  const asGrantor = evaluateTradeAcceptance(
    'AA',
    [],
    [],
    [],
    ['aa-2027-2'],
    players,
    teams,
    picks,
    2026,
    CAP,
    undefined,
    { 'aa-2027-1': 'BB' }
  );
  assert.ok(asGrantor.outgoing > withoutSwap.outgoing + 0.01, 'the granted swap adds outgoing cost');
  assert.ok(asGrantor.incoming < 0.01);
  const asHolder = evaluateTradeAcceptance(
    'BB',
    [],
    [],
    [],
    [],
    players,
    teams,
    picks,
    2026,
    CAP,
    undefined,
    { 'aa-2027-1': 'BB' }
  );
  assert.ok(asHolder.incoming > 0, 'the holder gets incoming swap value');
});

test('pick swaps: the holder can trade the swap right, but the pick stays with its owner', () => {
  const teams = [
    makeTeam('AA', { city: 'Alpha', name: 'Apples', wins: 5, losses: 25 }),
    makeTeam('BB', { city: 'Beta', name: 'Bears', wins: 20, losses: 10 }),
    makeTeam('CC', { city: 'Gamma', name: 'Gators', wins: 12, losses: 18 }),
  ];
  const players: Player[] = [];
  for (const t of ['AA', 'BB', 'CC']) {
    for (let i = 0; i < 10; i++) {
      players.push(makePlayer({ id: `${t.toLowerCase()}-p${i}`, teamId: t, ovr: 70, salaryM: 2, years: 2 }));
    }
  }
  const basePicks = picksFor(['AA', 'BB', 'CC'], [2027, 2028]);
  // BB holds the swap right on AA's 2027 first.
  const picks = basePicks.map((p) =>
    p.id === 'aa-2027-1' ? { ...p, swap: { holderTeamId: 'BB' } } : p
  );

  // BB transfers the swap right to CC for CC's 2028 second-round pick.
  assert.equal(
    validateTrade('BB', 'CC', [], [], players, teams, picks, [], ['cc-2028-2'], CAP, {}, {
      'aa-2027-1': 'CC',
    }),
    null
  );
  const claimed = teams.map((t) => (t.id === 'CC' ? { ...t, ownerUserId: 'gm-cc' } : t));
  const res = executeTrade(
    'BB',
    'CC',
    [],
    [],
    players,
    claimed,
    picks,
    [],
    ['cc-2028-2'],
    2026,
    CAP,
    {},
    { 'aa-2027-1': 'CC' }
  );
  assert.ok(res.ok && res.data, res.error);
  const moved = res.data.futurePicks.find((p) => p.id === 'aa-2027-1');
  assert.equal(moved?.ownerTeamId, 'AA', 'the pick stays with the granting team');
  assert.deepEqual(moved?.swap, { holderTeamId: 'CC' });
  assert.equal(res.data.futurePicks.find((p) => p.id === 'cc-2028-2')?.ownerTeamId, 'BB');

  // Only the current holder can trade the swap right (AA owns the pick).
  const ownerTries = validateTrade('AA', 'CC', [], [], players, teams, picks, ['aa-2028-1'], ['cc-2028-2'], CAP, {}, {
    'aa-2027-1': 'CC',
  });
  assert.match(ownerTries ?? '', /holds a swap right/i);
  // The new holder must own its own unprotected first in that draft.
  const noOwnFirst = basePicks.map((p) =>
    p.id === 'aa-2027-1'
      ? { ...p, swap: { holderTeamId: 'BB' } }
      : p.id === 'cc-2027-1'
        ? { ...p, ownerTeamId: 'BB' }
        : p
  );
  const withoutPick = validateTrade('BB', 'CC', [], [], players, teams, noOwnFirst, [], ['cc-2028-2'], CAP, {}, {
    'aa-2027-1': 'CC',
  });
  assert.match(withoutPick ?? '', /own its own first-round pick/i);
  // The swapped pick itself still cannot be traded by its owner or holder.
  const pickAlsoSent = validateTrade('BB', 'CC', [], [], players, teams, picks, ['aa-2027-1'], ['cc-2028-2'], CAP, {}, {
    'aa-2027-1': 'CC',
  });
  assert.match(pickAlsoSent ?? '', /not owned by the sending team|swap rights cannot be traded/i);

  // Valuation: the holder loses outgoing value by trading the swap away, and
  // the team receiving it gains incoming value.
  const withoutSwap = evaluateTradeAcceptance('BB', [], [], [], ['cc-2028-2'], players, teams, picks, 2026, CAP);
  const givingAway = evaluateTradeAcceptance(
    'BB',
    [],
    [],
    [],
    ['cc-2028-2'],
    players,
    teams,
    picks,
    2026,
    CAP,
    undefined,
    { 'aa-2027-1': 'CC' }
  );
  assert.ok(givingAway.outgoing > withoutSwap.outgoing + 0.01, 'trading away a swap right is outgoing value');
  const receiving = evaluateTradeAcceptance(
    'CC',
    [],
    [],
    [],
    [],
    players,
    teams,
    picks,
    2026,
    CAP,
    undefined,
    { 'aa-2027-1': 'CC' }
  );
  assert.ok(receiving.incoming > 0, 'the new holder gets incoming swap value');
});

test('findTradePackages: returns realistic valid packages and keeps ripoffs out', () => {
  // The expanded name pool changes generated player order; 424244 covers
  // every selling and buying shape, including a protected CPU first.
  const world = withSeededRandom(424244, () => {
    const gen = generateBellCurveLeague(30, 9, 24);
    const ai = runCpuRosterManagement(
      gen.teams.map((t) => ({ ...t, ownerUserId: null })),
      gen.players,
      CAP,
      '__none__'
    );
    const picks = generateFutureDraftPicks(ai.teams, 2026);
    return { teams: ai.teams, players: ai.players, picks };
  });
  const { teams, players, picks } = world;
  const userTeamId = teams[0].id;

  const checkPackages = (packages: ReturnType<typeof findTradePackages>) => {
    assert.ok(packages.length > 0, 'expected at least one realistic package');
    assert.ok(packages.length <= 5, 'results are capped at 5');
    for (const pkg of packages) {
      assert.notEqual(pkg.partnerTeamId, userTeamId);
      assert.equal(
        validateTrade(
          userTeamId,
          pkg.partnerTeamId,
          pkg.userPlayerIds,
          pkg.partnerPlayerIds,
          players,
          teams,
          picks,
          pkg.userPickIds,
          pkg.partnerPickIds,
          CAP,
          pkg.pickProtections ?? {},
          pkg.pickSwaps ?? {}
        ),
        null,
        'package must be a legal trade'
      );
      // Partner valuation sees the new protections on its own picks.
      const accPicks = picks.map((fp) =>
        pkg.pickProtections?.[fp.id] ? { ...fp, protection: { ...pkg.pickProtections[fp.id] } } : fp
      );
      const partnerAcc = evaluateTradeAcceptance(
        pkg.partnerTeamId,
        pkg.userPlayerIds,
        pkg.userPickIds,
        pkg.partnerPlayerIds,
        pkg.partnerPickIds,
        players,
        teams,
        accPicks,
        2026,
        CAP,
        undefined,
        pkg.pickSwaps ?? {}
      );
      assert.ok(partnerAcc.accepted, 'partner accepts: ' + partnerAcc.reasons.join('; '));
      // Protections only sit on the partner's own outgoing first-round picks.
      for (const [pickId, prot] of Object.entries(pkg.pickProtections ?? {})) {
        const fp = picks.find((x) => x.id === pickId);
        assert.ok(fp, 'protected pick exists');
        assert.ok(pkg.partnerPickIds.includes(pickId), 'protected pick is sent by the partner');
        assert.ok(!pkg.userPickIds.includes(pickId), 'user pick is not protected here');
        assert.equal(fp?.originalTeamId, pkg.partnerTeamId, 'partner protects its own first');
        assert.equal(fp?.protection, undefined, 'pick had no earlier protection');
        assert.ok(prot.topN !== undefined || prot.lottery === true);
        assert.equal(prot.throughYear, fp?.seasonYear);
      }
      // Swap rights: the granted pick stays with its owner and is not a sent asset.
      for (const [pickId, holder] of Object.entries(pkg.pickSwaps ?? {})) {
        const fp = picks.find((x) => x.id === pickId);
        assert.ok(fp, 'swap pick exists');
        assert.equal(fp?.originalTeamId, fp?.ownerTeamId, 'grantor owns its own first');
        assert.ok(holder === userTeamId || holder === pkg.partnerTeamId, 'holder is a team in the deal');
        assert.ok(!pkg.userPickIds.includes(pickId), 'user swap pick is not sent');
        assert.ok(!pkg.partnerPickIds.includes(pickId), 'partner swap pick is not sent');
      }
      // The user side gets fair market value (no ripoffs in either direction).
      assert.ok(
        pkg.userIncomingValue + 0.01 >= pkg.userOutgoingValue * 0.95,
        `user value ${pkg.userIncomingValue} vs ${pkg.userOutgoingValue}`
      );
      assert.ok(pkg.userIncomingValue <= pkg.userOutgoingValue * 2.2 + 5.01);
    }
  };

  // Shopped player on the user's team: the best player on a tanking team.
  const roster = players
    .filter((p) => p.teamId === userTeamId)
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
  const shopped = roster[0];
  const selling = findTradePackages(userTeamId, shopped.id, teams, players, picks, 2026, CAP);
  checkPackages(selling);
  for (const pkg of selling) {
    assert.ok(pkg.userPlayerIds.includes(shopped.id), 'package sends the shopped player');
    assert.ok(pkg.partnerPlayerIds.length + pkg.partnerPickIds.length > 0);
  }
  // Other user assets can go out alongside the shopped player.
  assert.ok(
    selling.some((p) => p.userPlayerIds.length + p.userPickIds.length > 1),
    'expected a selling package with other user assets alongside the shopped player'
  );
  // The CPU can protect its own outgoing firsts in selling packages.
  assert.ok(
    selling.some((p) => p.pickProtections && Object.keys(p.pickProtections).length > 0),
    'expected at least one package with a protected CPU first'
  );

  // Target on another team: packages bring him in by sending a fair bundle.
  const others = players
    .filter(
      (p) => p.teamId && p.teamId !== userTeamId && p.ratings.overall >= 76 && p.ratings.overall <= 82
    )
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
  let target: Player | undefined;
  let buying: ReturnType<typeof findTradePackages> = [];
  for (const p of others) {
    const pkgs = findTradePackages(userTeamId, p.id, teams, players, picks, 2026, CAP);
    if (pkgs.length > 0) {
      target = p;
      buying = pkgs;
      break;
    }
  }
  assert.ok(target, 'expected a realistic target to acquire');
  checkPackages(buying);
  for (const pkg of buying) {
    assert.equal(pkg.partnerTeamId, target!.teamId);
    assert.deepEqual(pkg.partnerPlayerIds, [target!.id]);
    assert.equal(pkg.partnerPickIds.length, 0);
    assert.ok(pkg.userPlayerIds.length + pkg.userPickIds.length > 0);
    assert.equal(pkg.pickProtections, undefined, 'buying packages do not protect user picks');
  }

  // Unknown or free-agent players have no packages.
  assert.deepEqual(findTradePackages(userTeamId, 'missing', teams, players, picks, 2026, CAP), []);
  const freeAgent = makePlayer({ id: 'fa', teamId: null, ovr: 75, age: 26, salaryM: 0, years: 0 });
  assert.deepEqual(
    findTradePackages(userTeamId, freeAgent.id, teams, [...players, freeAgent], picks, 2026, CAP),
    []
  );
});

test('findTradePackagesForAssets: custom multi-asset package finds fair returns', () => {
  const world = withSeededRandom(424244, () => {
    const gen = generateBellCurveLeague(30, 9, 24);
    const ai = runCpuRosterManagement(
      gen.teams.map((t) => ({ ...t, ownerUserId: null })),
      gen.players,
      CAP,
      '__none__'
    );
    const picks = generateFutureDraftPicks(ai.teams, 2026);
    return { teams: ai.teams, players: ai.players, picks };
  });
  const { teams, players, picks } = world;
  const userTeamId = teams[0].id;
  const roster = players
    .filter((p) => p.teamId === userTeamId)
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
  const top = roster[0];
  const ownFirst = picks.find(
    (fp) => fp.ownerTeamId === userTeamId && fp.seasonYear === 2027 && fp.round === 1
  )!;

  const checkPackages = (
    packages: ReturnType<typeof findTradePackagesForAssets>,
    playerIds: string[],
    pickIds: string[]
  ) => {
    assert.ok(packages.length > 0, 'expected at least one realistic package');
    assert.ok(packages.length <= 5, 'results are capped at 5');
    for (const pkg of packages) {
      assert.notEqual(pkg.partnerTeamId, userTeamId);
      assert.deepEqual([...pkg.userPlayerIds].sort(), [...playerIds].sort());
      assert.deepEqual([...pkg.userPickIds].sort(), [...pickIds].sort());
      assert.ok(pkg.partnerPlayerIds.length + pkg.partnerPickIds.length > 0);
      assert.equal(
        validateTrade(
          userTeamId,
          pkg.partnerTeamId,
          pkg.userPlayerIds,
          pkg.partnerPlayerIds,
          players,
          teams,
          picks,
          pkg.userPickIds,
          pkg.partnerPickIds,
          CAP,
          pkg.pickProtections ?? {},
          pkg.pickSwaps ?? {}
        ),
        null,
        'package must be a legal trade'
      );
      const accPicks = picks.map((fp) =>
        pkg.pickProtections?.[fp.id] ? { ...fp, protection: { ...pkg.pickProtections[fp.id] } } : fp
      );
      const partnerAcc = evaluateTradeAcceptance(
        pkg.partnerTeamId,
        pkg.userPlayerIds,
        pkg.userPickIds,
        pkg.partnerPlayerIds,
        pkg.partnerPickIds,
        players,
        teams,
        accPicks,
        2026,
        CAP,
        undefined,
        pkg.pickSwaps ?? {}
      );
      assert.ok(partnerAcc.accepted, 'partner accepts: ' + partnerAcc.reasons.join('; '));
      assert.ok(pkg.userIncomingValue + 0.01 >= pkg.userOutgoingValue * 0.95);
      assert.ok(pkg.userIncomingValue <= pkg.userOutgoingValue * 2.2 + 5.01);
    }
  };

  // One player plus one pick.
  const playerPick = findTradePackagesForAssets(
    userTeamId,
    [top.id],
    [ownFirst.id],
    teams,
    players,
    picks,
    2026,
    CAP
  );
  checkPackages(playerPick, [top.id], [ownFirst.id]);

  // Two players together.
  const twoPlayers = [roster[0].id, roster[2].id];
  const pair = findTradePackagesForAssets(
    userTeamId,
    twoPlayers,
    [],
    teams,
    players,
    picks,
    2026,
    CAP
  );
  checkPackages(pair, twoPlayers, []);

  // Nothing selected, missing players, and picks owned by another team are ignored.
  assert.deepEqual(
    findTradePackagesForAssets(userTeamId, [], [], teams, players, picks, 2026, CAP),
    []
  );
  assert.deepEqual(
    findTradePackagesForAssets(userTeamId, ['missing'], [], teams, players, picks, 2026, CAP),
    []
  );
  const otherPick = picks.find((fp) => fp.ownerTeamId !== userTeamId)!;
  assert.deepEqual(
    findTradePackagesForAssets(userTeamId, [], [otherPick.id], teams, players, picks, 2026, CAP),
    []
  );
});

// ---------------------------------------------------------------------------
// Three-team trades
// ---------------------------------------------------------------------------

function threeTeamWorld() {
  const teams = [
    makeTeam('AAA', { city: 'Alpha' }),
    makeTeam('BBB', { city: 'Beta' }),
    makeTeam('CCC', { city: 'Gamma' }),
  ];
  const players: Player[] = [];
  const positions = ['PG', 'SG', 'SF', 'PF', 'C'] as const;
  for (const [prefix, teamId] of [
    ['a', 'AAA'],
    ['b', 'BBB'],
    ['c', 'CCC'],
  ] as const) {
    for (let i = 0; i < 10; i++) {
      players.push(
        makePlayer({
          id: `${prefix}${i}`,
          teamId,
          pos: positions[i % 5],
          ovr: 68 + (i % 5),
          age: 26,
          salaryM: 5,
          years: 3,
        })
      );
    }
  }
  const picks = picksFor(['AAA', 'BBB', 'CCC'], [2027, 2028, 2029]);
  return { teams, players, picks };
}

test('three-team trade: validate and execute move each asset along its leg', () => {
  const { teams, players, picks } = threeTeamWorld();
  // Claim B and C by other GMs so the CPU acceptance check is skipped here.
  const claimed = teams.map((t) =>
    t.id === 'AAA' ? t : { ...t, ownerUserId: `gm-${t.id}` }
  );
  const input: ThreeTeamTradeInput = {
    teamIds: ['AAA', 'BBB', 'CCC'],
    legs: [
      { fromTeamId: 'AAA', toTeamId: 'BBB', playerIds: ['a9'], pickIds: [] },
      { fromTeamId: 'BBB', toTeamId: 'AAA', playerIds: [], pickIds: ['bbb-2027-1'] },
      { fromTeamId: 'CCC', toTeamId: 'AAA', playerIds: ['c8'], pickIds: [] },
      { fromTeamId: 'BBB', toTeamId: 'CCC', playerIds: [], pickIds: ['bbb-2029-1'] },
    ],
  };
  const before = JSON.stringify({ teams: claimed, players, picks });
  assert.equal(validateThreeTeamTrade(input, players, claimed, picks, CAP), null);

  const res = executeThreeTeamTrade(input, players, claimed, picks, 2026, CAP, 'AAA', ['AAA', 'BBB', 'CCC']);
  assert.ok(res.ok, res.error);
  const out = res.data!;
  assert.equal(out.players.find((p) => p.id === 'a9')?.teamId, 'BBB');
  assert.equal(out.players.find((p) => p.id === 'c8')?.teamId, 'AAA');
  assert.equal(out.players.find((p) => p.id === 'b9')?.teamId, 'BBB');
  assert.equal(out.futurePicks.find((fp) => fp.id === 'bbb-2027-1')?.ownerTeamId, 'AAA');
  assert.equal(out.futurePicks.find((fp) => fp.id === 'bbb-2029-1')?.ownerTeamId, 'CCC');
  assert.equal(out.futurePicks.find((fp) => fp.id === 'bbb-2028-1')?.ownerTeamId, 'BBB');
  assert.equal(JSON.stringify({ teams: claimed, players, picks }), before, 'inputs are not mutated');

  // Every team must send and receive at least one asset.
  const oneSided: ThreeTeamTradeInput = {
    teamIds: ['AAA', 'BBB', 'CCC'],
    legs: [
      { fromTeamId: 'AAA', toTeamId: 'BBB', playerIds: ['a9'], pickIds: [] },
      { fromTeamId: 'BBB', toTeamId: 'AAA', playerIds: [], pickIds: ['bbb-2027-1'] },
      { fromTeamId: 'CCC', toTeamId: 'AAA', playerIds: ['c8'], pickIds: [] },
    ],
  };
  assert.match(
    validateThreeTeamTrade(oneSided, players, claimed, picks, CAP) ?? '',
    /send and receive/i
  );
  // Duplicate assets are rejected.
  const dup: ThreeTeamTradeInput = {
    teamIds: ['AAA', 'BBB', 'CCC'],
    legs: [
      ...input.legs,
      { fromTeamId: 'AAA', toTeamId: 'CCC', playerIds: ['a9'], pickIds: [] },
    ],
  };
  assert.match(validateThreeTeamTrade(dup, players, claimed, picks, CAP) ?? '', /Duplicate assets/i);
  // Ownership is checked per sending team.
  const wrongOwner: ThreeTeamTradeInput = {
    teamIds: ['AAA', 'BBB', 'CCC'],
    legs: [
      { fromTeamId: 'AAA', toTeamId: 'BBB', playerIds: ['b9'], pickIds: [] },
      { fromTeamId: 'BBB', toTeamId: 'AAA', playerIds: [], pickIds: ['bbb-2027-1'] },
      { fromTeamId: 'CCC', toTeamId: 'AAA', playerIds: ['c8'], pickIds: [] },
      { fromTeamId: 'BBB', toTeamId: 'CCC', playerIds: [], pickIds: ['bbb-2029-1'] },
    ],
  };
  assert.match(
    validateThreeTeamTrade(wrongOwner, players, claimed, picks, CAP) ?? '',
    /expected roster/i
  );
  // The Stepien rule applies to each team across its legs.
  const stepien: ThreeTeamTradeInput = {
    teamIds: ['AAA', 'BBB', 'CCC'],
    legs: [
      { fromTeamId: 'AAA', toTeamId: 'BBB', playerIds: ['a9'], pickIds: [] },
      { fromTeamId: 'BBB', toTeamId: 'AAA', playerIds: [], pickIds: ['bbb-2027-1'] },
      { fromTeamId: 'CCC', toTeamId: 'AAA', playerIds: ['c8'], pickIds: [] },
      { fromTeamId: 'BBB', toTeamId: 'CCC', playerIds: [], pickIds: ['bbb-2028-1'] },
    ],
  };
  assert.match(validateThreeTeamTrade(stepien, players, claimed, picks, CAP) ?? '', /Stepien/i);
  // A protection created in the same deal still encumbers AAA's rollover
  // targets: protected 2027 first plus the 2029 first leaves no cover.
  const protectedStepien: ThreeTeamTradeInput = {
    teamIds: ['AAA', 'BBB', 'CCC'],
    legs: [
      { fromTeamId: 'AAA', toTeamId: 'BBB', playerIds: [], pickIds: ['aaa-2027-1'] },
      { fromTeamId: 'AAA', toTeamId: 'CCC', playerIds: [], pickIds: ['aaa-2029-1'] },
      { fromTeamId: 'BBB', toTeamId: 'AAA', playerIds: ['b9'], pickIds: [] },
      { fromTeamId: 'CCC', toTeamId: 'AAA', playerIds: ['c8'], pickIds: [] },
    ],
    pickProtections: {
      'aaa-2027-1': { topN: 4, throughYear: 2028, fallback: 'second' },
    },
  };
  assert.match(
    validateThreeTeamTrade(protectedStepien, players, claimed, picks, CAP) ?? '',
    /Stepien/i
  );
});

test('three-team trade: protection rollover cannot collide with a same-deal swap', () => {
  const { teams, players, picks } = threeTeamWorld();
  const input: ThreeTeamTradeInput = {
    teamIds: ['AAA', 'BBB', 'CCC'],
    legs: [
      { fromTeamId: 'AAA', toTeamId: 'BBB', playerIds: [], pickIds: ['aaa-2027-1'] },
      { fromTeamId: 'BBB', toTeamId: 'AAA', playerIds: ['b9'], pickIds: [] },
      { fromTeamId: 'CCC', toTeamId: 'AAA', playerIds: ['c8'], pickIds: [] },
      { fromTeamId: 'BBB', toTeamId: 'CCC', playerIds: [], pickIds: ['bbb-2029-1'] },
    ],
    pickProtections: { 'aaa-2027-1': { topN: 4, throughYear: 2028, fallback: 'second' } },
    pickSwaps: { 'aaa-2028-1': 'BBB' },
  };
  const err = validateThreeTeamTrade(input, players, teams, picks, CAP);
  assert.match(err ?? '', /swap.*rollover|rollover.*swap/i);
});

test('three-team trade: a CPU team declines a lopsided deal', () => {
  const { teams, players, picks } = threeTeamWorld();
  // B is claimed by another GM; C stays CPU-controlled.
  const mixed = teams.map((t) =>
    t.id === 'BBB' ? { ...t, ownerUserId: 'gm-b' } : t
  );
  const lopsided: ThreeTeamTradeInput = {
    teamIds: ['AAA', 'BBB', 'CCC'],
    legs: [
      { fromTeamId: 'AAA', toTeamId: 'BBB', playerIds: ['a9'], pickIds: [] },
      { fromTeamId: 'BBB', toTeamId: 'AAA', playerIds: [], pickIds: ['bbb-2027-1'] },
      { fromTeamId: 'CCC', toTeamId: 'AAA', playerIds: ['c9'], pickIds: [] },
      { fromTeamId: 'BBB', toTeamId: 'CCC', playerIds: [], pickIds: ['bbb-2029-2'] },
    ],
  };
  const res = executeThreeTeamTrade(lopsided, players, mixed, picks, 2026, CAP, 'AAA', ['AAA', 'BBB']);
  assert.equal(res.ok, false);
  assert.match(res.error ?? '', /declined/i);
});

test('three-team Trade Finder: packages are legal, accepted by both CPU teams and fair', () => {
  // The expanded name pool changes generated player order; 424245 exercises
  // every three-team package shape, including a three-asset leg.
  const world = withSeededRandom(424245, () => {
    const gen = generateBellCurveLeague(30, 9, 24);
    const ai = runCpuRosterManagement(
      gen.teams.map((t) => ({ ...t, ownerUserId: null })),
      gen.players,
      CAP,
      '__none__'
    );
    const picks = generateFutureDraftPicks(ai.teams, 2026);
    return { teams: ai.teams, players: ai.players, picks };
  });
  const { teams, players, picks } = world;
  const userTeamId = teams[0].id;

  const checkThreePackages = (packages: ReturnType<typeof findThreeTeamPackages>) => {
    assert.ok(packages.length > 0, 'expected at least one three-team package');
    assert.ok(packages.length <= 3, 'results are capped at 3');
    for (const pkg of packages) {
      assert.equal(pkg.teamIds[0], userTeamId);
      assert.equal(new Set(pkg.teamIds).size, 3);
      for (const pid of pkg.partnerTeamIds) {
        assert.notEqual(pid, userTeamId);
        const team = teams.find((t) => t.id === pid);
        assert.ok(team && !team.ownerUserId, 'partners are CPU teams');
      }
      const input: ThreeTeamTradeInput = {
        teamIds: pkg.teamIds,
        legs: pkg.legs,
        ...(pkg.pickProtections ? { pickProtections: pkg.pickProtections } : {}),
        ...(pkg.pickSwaps ? { pickSwaps: pkg.pickSwaps } : {}),
      };
      assert.equal(
        validateThreeTeamTrade(input, players, teams, picks, CAP),
        null,
        'package must be a legal three-team trade'
      );
      // Terms: protections only on a CPU team's own outgoing first, swap
      // picks stay with their owner and are not part of the traded legs.
      const tradedPickIds = pkg.legs.flatMap((l) => l.pickIds);
      for (const [pickId, prot] of Object.entries(pkg.pickProtections ?? {})) {
        const fp = picks.find((x) => x.id === pickId);
        assert.ok(fp && fp.ownerTeamId !== userTeamId, 'protected pick is a CPU first');
        assert.equal(fp.originalTeamId, fp.ownerTeamId, 'only an own first is protected');
        assert.equal(fp.round, 1);
        assert.ok(tradedPickIds.includes(pickId), 'protected pick is sent in the deal');
        assert.ok(prot.topN !== undefined || prot.lottery === true);
      }
      for (const [pickId, holderId] of Object.entries(pkg.pickSwaps ?? {})) {
        const fp = picks.find((x) => x.id === pickId);
        assert.ok(fp, 'swap pick exists');
        assert.ok(!tradedPickIds.includes(pickId), 'swap pick is not traded in the deal');
        assert.ok(pkg.teamIds.includes(holderId) && holderId !== fp.ownerTeamId);
      }
      for (const leg of pkg.legs) {
        for (const id of leg.playerIds) {
          assert.equal(players.find((p) => p.id === id)?.teamId, leg.fromTeamId);
        }
        for (const id of leg.pickIds) {
          assert.equal(picks.find((fp) => fp.id === id)?.ownerTeamId, leg.fromTeamId);
        }
      }
      // Both CPU teams accept the whole deal under the shared rule.
      for (const teamId of pkg.partnerTeamIds) {
        const incomingPlayers = pkg.legs
          .filter((l) => l.toTeamId === teamId)
          .flatMap((l) => l.playerIds);
        const incomingPicks = pkg.legs
          .filter((l) => l.toTeamId === teamId)
          .flatMap((l) => l.pickIds);
        const outgoingPlayers = pkg.legs
          .filter((l) => l.fromTeamId === teamId)
          .flatMap((l) => l.playerIds);
        const outgoingPicks = pkg.legs
          .filter((l) => l.fromTeamId === teamId)
          .flatMap((l) => l.pickIds);
        const accPicks = pkg.pickProtections
          ? picks.map((fp) =>
              pkg.pickProtections![fp.id]
                ? { ...fp, protection: { ...pkg.pickProtections![fp.id] } }
                : fp
            )
          : picks;
        const acc = evaluateTradeAcceptance(
          teamId,
          incomingPlayers,
          incomingPicks,
          outgoingPlayers,
          outgoingPicks,
          players,
          teams,
          accPicks,
          2026,
          CAP,
          undefined,
          pkg.pickSwaps ?? {}
        );
        assert.ok(acc.accepted, `partner ${teamId} accepts: ${acc.reasons.join('; ')}`);
      }
  
      // Fair neutral market value for the user (no ripoffs in either direction).
      assert.ok(
        pkg.userIncomingValue + 0.01 >= pkg.userOutgoingValue * 0.95,
        `user value ${pkg.userIncomingValue} vs ${pkg.userOutgoingValue}`
      );
      assert.ok(pkg.userIncomingValue <= pkg.userOutgoingValue * 2.2 + 5.01);
      // The package executes cleanly on a fresh copy of the world.
      const res = executeThreeTeamTrade(input, players, teams, picks, 2026, CAP, userTeamId);
      assert.ok(res.ok, res.error);
    }
  };

  // Selling the best player on the user's team.
  const roster = players
    .filter((p) => p.teamId === userTeamId)
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
  const shopped = roster[0];
  const selling = findThreeTeamPackages(userTeamId, shopped.id, teams, players, picks, 2026, CAP);
  checkThreePackages(selling);
  for (const pkg of selling) {
    const moves = pkg.legs.filter((l) => l.fromTeamId === userTeamId);
    assert.ok(moves.some((l) => l.playerIds.includes(shopped.id)), 'user sends the shopped player');
  }

  // Buying a star from another team (the target's team is the primary partner).
  const others = players
    .filter(
      (p) =>
        p.teamId &&
        p.teamId !== userTeamId &&
        p.ratings.overall >= 84 &&
        p.ratings.overall <= 90
    )
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
  let target: Player | undefined;
  let buying: ReturnType<typeof findThreeTeamPackages> = [];
  for (const p of others) {
    const pkgs = findThreeTeamPackages(userTeamId, p.id, teams, players, picks, 2026, CAP);
    if (pkgs.length > 0) {
      target = p;
      buying = pkgs;
      break;
    }
  }
  assert.ok(target, 'expected a realistic three-team target to acquire');
  checkThreePackages(buying);
  for (const pkg of buying) {
    assert.equal(pkg.partnerTeamIds[0], target!.teamId, 'target team is the primary partner');
    const moves = pkg.legs.filter((l) => l.toTeamId === userTeamId);
    assert.ok(moves.some((l) => l.playerIds.includes(target!.id)), 'user receives the target');
  }

  // Terms and multi-asset payments: across the top of the user's roster some
  // three-team packages carry a protected CPU pick or swap rights, and some
  // pay with a two- or three-asset package.
  let termPackages = 0;
  let multiAssetPackages = 0;
  let tripleAssetPackages = 0;
  let extraUserPackages = 0;
  for (const p of roster.slice(0, 8)) {
    for (const pkg of findThreeTeamPackages(userTeamId, p.id, teams, players, picks, 2026, CAP)) {
      if (pkg.pickProtections || pkg.pickSwaps) termPackages += 1;
      if (pkg.legs.some((l) => l.playerIds.length + l.pickIds.length >= 2)) {
        multiAssetPackages += 1;
      }
      if (pkg.legs.some((l) => l.playerIds.length + l.pickIds.length >= 3)) {
        tripleAssetPackages += 1;
      }
      const userOutCount = pkg.legs
        .filter((l) => l.fromTeamId === userTeamId)
        .reduce((s, l) => s + l.playerIds.length + l.pickIds.length, 0);
      if (userOutCount > 1) extraUserPackages += 1;
    }
  }
  assert.ok(termPackages > 0, 'expected protected-pick or swap three-team packages');
  assert.ok(multiAssetPackages > 0, 'expected multi-asset three-team packages');
  assert.ok(tripleAssetPackages > 0, 'expected three-asset three-team packages');
  assert.ok(extraUserPackages > 0, 'expected three-team packages with extra user assets');

  // Unknown or free-agent players have no three-team packages.
  assert.deepEqual(
    findThreeTeamPackages(userTeamId, 'missing', teams, players, picks, 2026, CAP),
    []
  );
  const freeAgent = makePlayer({ id: 'fa', teamId: null, ovr: 75, age: 26, salaryM: 0, years: 0 });
  assert.deepEqual(
    findThreeTeamPackages(userTeamId, freeAgent.id, teams, [...players, freeAgent], picks, 2026, CAP),
    []
  );
});

// ---------------------------------------------------------------------------
// Audit fixes: swap safety, protection targets, over-36 matching, salary clamp
// ---------------------------------------------------------------------------

test('pick swaps: a swap pick and the holder’s own first cannot be traded away', () => {
  const teams = [makeTeam('AA'), makeTeam('BB'), makeTeam('CC')];
  const players: Player[] = [];
  for (const id of ['AA', 'BB', 'CC']) {
    for (let i = 0; i < 10; i++) {
      players.push(makePlayer({ id: `${id}-p${i}`, teamId: id, ovr: 70, salaryM: 2, years: 2 }));
    }
  }
  const picks = picksFor(['AA', 'BB', 'CC'], [2027, 2028]);
  // BB holds a swap on AA's 2027 first.
  const withSwap: FutureDraftPick[] = picks.map((fp) =>
    fp.id === 'aa-2027-1' ? { ...fp, swap: { holderTeamId: 'BB' } } : fp
  );
  // AA cannot trade the pick that already carries the swap.
  const tradeSwapPick = validateTrade(
    'AA',
    'BB',
    [],
    [],
    players,
    teams,
    withSwap,
    ['aa-2027-1'],
    ['bb-2028-2'],
    CAP
  );
  assert.match(tradeSwapPick ?? '', /swap rights cannot be traded/i);
  // BB (the holder) cannot trade its own 2027 first while the swap is live.
  const tradeOwnPick = validateTrade(
    'BB',
    'AA',
    [],
    [],
    players,
    teams,
    withSwap,
    ['bb-2027-1'],
    ['aa-2028-2'],
    CAP
  );
  assert.match(tradeOwnPick ?? '', /holding a swap right cannot trade its own/i);
  // A team cannot hold two swap rights in the same draft.
  const extra: FutureDraftPick[] = withSwap.map((fp) =>
    fp.id === 'cc-2027-1' ? { ...fp, ownerTeamId: 'AA' } : fp
  );
  const twoSwaps = validateTrade('AA', 'BB', [], [], players, teams, extra, [], ['bb-2028-2'], CAP, {}, {
    'cc-2027-1': 'BB',
  });
  assert.match(twoSwaps ?? '', /only one swap right/i);
});

test('pick protections: the rollover target cannot also leave in the same deal', () => {
  const teams = [makeTeam('AA'), makeTeam('BB')];
  const players: Player[] = [];
  for (const id of ['AA', 'BB']) {
    for (let i = 0; i < 10; i++) {
      players.push(makePlayer({ id: `${id}-p${i}`, teamId: id, ovr: 70, salaryM: 2, years: 2 }));
    }
  }
  const picks = picksFor(['AA', 'BB'], [2027, 2028]);
  const protection: PickProtection = { topN: 4, throughYear: 2027, fallback: 'second' };
  const err = validateTrade(
    'AA',
    'BB',
    [],
    [],
    players,
    teams,
    picks,
    ['aa-2027-1', 'aa-2028-2'],
    ['bb-2028-2'],
    CAP,
    { 'aa-2027-1': protection }
  );
  assert.match(err ?? '', /rollover pick cannot also be traded/i);
});

test('trade salary matching uses the over-36 cap hit', () => {
  const teams = [makeTeam('AA'), makeTeam('BB')];
  const players: Player[] = [];
  for (let i = 0; i < 9; i++) {
    players.push(makePlayer({ id: `aa-${i}`, teamId: 'AA', ovr: 70, salaryM: 2, years: 2 }));
    players.push(makePlayer({ id: `bb-${i}`, teamId: 'BB', ovr: 70, salaryM: 14, years: 2 }));
  }
  // AA's big man: age 37 on a 4-year, $10M deal -> $40M cap hit this season.
  const veteran = makePlayer({ id: 'aa-vet', teamId: 'AA', ovr: 80, age: 37, salaryM: 10, years: 4 });
  veteran.contract = buildContract(37, 10_000_000, 4);
  assert.equal(veteran.contract.over36?.capHit, 40_000_000);
  players.push(veteran);
  // BB is over the cap and sends a $12M player back.
  players.push(makePlayer({ id: 'bb-send', teamId: 'BB', ovr: 78, salaryM: 12, years: 2 }));
  const err = validateTrade('AA', 'BB', ['aa-vet'], ['bb-send'], players, teams);
  assert.match(err ?? '', /125%/i);
});

test('salary offers above the maximum salary are rejected', () => {
  const teams = [makeTeam('AA')];
  const players = [
    ...Array.from({ length: 10 }, (_, i) =>
      makePlayer({ id: `aa-${i}`, teamId: 'AA', ovr: 70, salaryM: 2, years: 2 })
    ),
    makePlayer({ id: 'fa-star', teamId: null, ovr: 95, age: 28, salaryM: 0, years: 0 }),
  ];
  // Max salary at the $140M cap is $44M.
  const res = signFreeAgent('fa-star', 'AA', players, teams, CAP, 2, false, 45_000_000);
  assert.equal(res.ok, false);
  assert.match(res.error ?? '', /maximum salary/i);
  const ok = signFreeAgent('fa-star', 'AA', players, teams, CAP, 2, false, 44_000_000);
  assert.ok(ok.ok && ok.data, ok.error);
});

test('pick swaps: a team that holds a swap right in a draft cannot grant another swap (no chains)', () => {
  const teams = [makeTeam('AA'), makeTeam('BB'), makeTeam('CC')];
  const players: Player[] = [];
  for (const id of ['AA', 'BB', 'CC']) {
    for (let i = 0; i < 10; i++) {
      players.push(makePlayer({ id: `${id}-p${i}`, teamId: id, ovr: 70, salaryM: 2, years: 2 }));
    }
  }
  const picks = picksFor(['AA', 'BB', 'CC'], [2027, 2028]);
  // Earlier deal: AA granted BB a swap on AA's 2027 first. BB now holds a swap
  // in the 2027 draft, so BB cannot grant CC a swap on BB's own 2027 first.
  const withHeldSwap: FutureDraftPick[] = picks.map((fp) =>
    fp.id === 'aa-2027-1' ? { ...fp, swap: { holderTeamId: 'BB' } } : fp
  );
  const direct = validateSwapRules(['BB', 'CC'], [], { 'bb-2027-1': 'CC' }, withHeldSwap);
  assert.match(direct ?? '', /holds a swap right.*cannot grant/i);

  const viaTrade = validateTrade(
    'BB',
    'CC',
    [],
    [],
    players,
    teams,
    withHeldSwap,
    [],
    ['cc-2027-2'],
    CAP,
    {},
    { 'bb-2027-1': 'CC' }
  );
  assert.match(viaTrade ?? '', /holds a swap right.*cannot grant/i);

  // A team with no swap rights can still grant one in that draft.
  assert.equal(validateSwapRules(['BB', 'CC'], [], { 'bb-2027-1': 'CC' }, picks), null);

  // The same rule blocks a chain created inside one multi-team deal.
  const inDeal = validateSwapRules(
    ['AA', 'BB', 'CC'],
    [],
    { 'aa-2027-1': 'BB', 'bb-2027-1': 'CC' },
    picks
  );
  assert.match(inDeal ?? '', /holds a swap right.*cannot grant/i);
});

test('evaluateTradeAcceptance: young high-upside player counts as a star back; a losing team cuts a veteran star price', () => {
  const { teams, players, picks, seasonYear, salaryCap } = buildScenarioWorld();
  // A 21-year-old 80 OVR wing with 90 potential counts as a comparable star back.
  const rising = makePlayer({ id: 'rising', teamId: 'BOT', pos: 'SF', ovr: 80, age: 21, pot: 90, salaryM: 12, years: 4 });
  const youngBack = evaluateTradeAcceptance(
    'REB', ['rising'], ['bot-2027-1'], ['rebstar'], [], [...players, rising], teams, picks, seasonYear, salaryCap
  );
  assert.equal(youngBack.accepted, true, youngBack.reasons.join(' | '));
  assert.deepEqual(youngBack.reasons, []);

  // A 30-year-old star on a losing team after 40+ games asks for fair value + a future asset,
  // not the full star premium.
  const oldStar = makePlayer({ id: 'rebstar', teamId: 'REB', pos: 'SF', ovr: 89, age: 30, salaryM: 30, years: 3 });
  const latePlayers = players.map((p) => (p.id === 'rebstar' ? oldStar : p));
  const lateTeams = teams.map((t) => (t.id === 'REB' ? { ...t, wins: 12, losses: 50 } : t));
  const lowball = evaluateTradeAcceptance(
    'REB', ['min2'], ['ing-2027-1'], ['rebstar'], [], latePlayers, lateTeams, picks, seasonYear, salaryCap
  );
  assert.ok(lowball.reasons.some((r) => /veteran star on a losing team/.test(r)), lowball.reasons.join(' | '));
  assert.ok(!lowball.reasons.some((r) => /need another star/.test(r)), lowball.reasons.join(' | '));
  assert.equal(lowball.accepted, false);
});

test('evaluateTradeAcceptance: a clear win-now upgrade is not blocked by the direction check', () => {
  const { teams, players, picks, seasonYear, salaryCap } = buildScenarioWorld();
  const ingStar = makePlayer({ id: 'ingstar', teamId: 'ING', pos: 'SF', ovr: 88, age: 27, salaryM: 28, years: 3 });
  const acc = evaluateTradeAcceptance(
    'MIN', ['ingstar'], [], ['min2', 'min3'], [], [...players, ingStar], teams, picks, seasonYear, salaryCap
  );
  assert.equal(acc.accepted, true, acc.reasons.join(' | '));
  assert.deepEqual(acc.reasons, []);
});

test('validateTrade: picks in the draft in progress cannot add protections or swap rights', () => {
  const teams = [makeTeam('AA'), makeTeam('BB')];
  const picks = picksFor(['AA', 'BB'], [2027, 2028]);
  const a = makePlayer({ id: 'aa-player', teamId: 'AA', pos: 'SF', ovr: 70, age: 26, salaryM: 2, years: 2 });
  const b = makePlayer({ id: 'bb-player', teamId: 'BB', pos: 'SF', ovr: 70, age: 26, salaryM: 2, years: 2 });
  const players = [a, b];
  const protErr = validateTrade(
    'AA',
    'BB',
    [a.id],
    [b.id],
    players,
    teams,
    picks,
    ['aa-2027-1'],
    [],
    CAP,
    { 'aa-2027-1': { topN: 4, throughYear: 2027, fallback: 'unprotected' } },
    {},
    2027,
    true
  );
  assert.match(protErr ?? '', /current draft/);
  const swapErr = validateTrade(
    'AA',
    'BB',
    [a.id],
    [b.id],
    players,
    teams,
    picks,
    [],
    [],
    CAP,
    {},
    { 'aa-2027-1': 'BB' },
    2027,
    true
  );
  assert.match(swapErr ?? '', /current draft/);
});

test('validateTrade: offseason keeps salary matching and Stepien but allows up to 20 players', () => {
  const teams = [makeTeam('AA'), makeTeam('BB')];
  const picks = picksFor(['AA', 'BB'], [2027, 2028]);
  // Salary matching: AA sends 12M and takes back 24M while both teams are over the cap.
  const salaryA = Array.from({ length: 12 }, (_, i) =>
    makePlayer({ id: `saa${i}`, teamId: 'AA', pos: 'SG', ovr: 70, age: 26, salaryM: 12, years: 2 })
  );
  const salaryB = Array.from({ length: 12 }, (_, i) =>
    makePlayer({ id: `sbb${i}`, teamId: 'BB', pos: 'SG', ovr: 70, age: 26, salaryM: 12, years: 2 })
  );
  const salPlayers = [...salaryA, ...salaryB];
  assert.match(
    validateTrade('AA', 'BB', [salaryA[0].id], [salaryB[0].id, salaryB[1].id], salPlayers, teams, picks, [], [], CAP, {}, {}, undefined, true) ?? '',
    /125% \+ \$100K/
  );

  // Stepien: AA sends consecutive first-round picks and gets no first back.
  assert.match(
    validateTrade('AA', 'BB', [salaryA[0].id], [salaryB[0].id], salPlayers, teams, picks, ['aa-2027-1', 'aa-2028-1'], []) ?? '',
    /Stepien/
  );
  assert.match(
    validateTrade('AA', 'BB', [salaryA[0].id], [salaryB[0].id], salPlayers, teams, picks, ['aa-2027-1', 'aa-2028-1'], [], CAP, {}, {}, undefined, true) ?? '',
    /Stepien/
  );

  // 15 -> 16 is allowed in the offseason; 20 -> 21 is over the offseason limit.
  const maxA = Array.from({ length: 15 }, (_, i) =>
    makePlayer({ id: `maa${i}`, teamId: 'AA', pos: 'SG', ovr: 70, age: 26, salaryM: 2, years: 2 })
  );
  const maxB = Array.from({ length: 10 }, (_, i) =>
    makePlayer({ id: `mbb${i}`, teamId: 'BB', pos: 'SG', ovr: 70, age: 26, salaryM: 2, years: 2 })
  );
  assert.equal(
    validateTrade('AA', 'BB', [maxA[0].id], [maxB[0].id, maxB[1].id], [...maxA, ...maxB], teams, picks, [], [], CAP, {}, {}, undefined, true),
    null
  );
  const overA = Array.from({ length: 20 }, (_, i) =>
    makePlayer({ id: `moa${i}`, teamId: 'AA', pos: 'SG', ovr: 70, age: 26, salaryM: 2, years: 2 })
  );
  const overB = Array.from({ length: 10 }, (_, i) =>
    makePlayer({ id: `mob${i}`, teamId: 'BB', pos: 'SG', ovr: 70, age: 26, salaryM: 2, years: 2 })
  );
  assert.match(
    validateTrade('AA', 'BB', [overA[0].id], [overB[0].id, overB[1].id], [...overA, ...overB], teams, picks, [], [], CAP, {}, {}, undefined, true) ?? '',
    /max roster size \(20\)/
  );
});

test('validateProtectionRules: a swap holder can trade its own first while transferring the swap right', () => {
  const teams = ['AA', 'BB', 'CC'].map((id) => makeTeam(id));
  const picks = picksFor(teams.map((t) => t.id), [2027, 2028]);
  const withSwap = picks.map((fp) =>
    fp.id === 'aa-2027-1' ? { ...fp, swap: { holderTeamId: 'BB' } } : fp
  );
  const outgoing = [{ pickId: 'bb-2027-1', senderId: 'BB' }];
  const blocked = validateProtectionRules(outgoing, {}, withSwap);
  assert.match(blocked ?? '', /holding a swap right/);
  const transferred = validateProtectionRules(outgoing, {}, withSwap, undefined, {
    'aa-2027-1': 'CC',
  });
  assert.equal(transferred, null);
});
