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
  buildTradeContext,
  draftPickTradeValueForTeam,
  evaluateDraftPickTradeValue,
  evaluateTradeAcceptance,
  executeTrade,
  getTeamDirection,
  playerTradeValue,
  playerTradeValueForTeam,
  validateTrade,
} from '../src/engine/gmActions';
import type { FutureDraftPick, Player, Team } from '../src/engine/types';
import { makePick, makePlayer, makeTeam, picksFor } from './helpers';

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
  assert.equal(overMax, 'Trade exceeds max roster size (15) for Full Squad.');

  // SML sends 2 and receives 1 -> 7 (below 8).
  const underMin = validateTrade('SML', 'OTH', ['sml-0', 'sml-1'], ['oth-2'], players, teams);
  assert.equal(underMin, 'Trade leaves Small Club below 8 players.');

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
});

// ---------------------------------------------------------------------------
// validateTrade: salary matching
// ---------------------------------------------------------------------------

function overCapWorld() {
  const teams = [
    makeTeam('AA', { city: 'Alpha', name: 'Apples', wins: 20, losses: 10 }),
    makeTeam('BB', { city: 'Beta', name: 'Bears', wins: 18, losses: 12 }),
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

  // Contender refuses to move a rotation player for two firsts only (core-piece rule).
  const coreForPicks = evaluate('MIN', [], ['ing-2027-1', 'ing-2029-1'], ['min4']);
  assert.equal(coreForPicks.accepted, false);
  assert.ok(coreForPicks.reasons.some((r) => /core piece/.test(r)), coreForPicks.reasons.join(' | '));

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
