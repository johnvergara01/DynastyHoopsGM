/// <reference types="node" />
/**
 * Engine tests for CPU roster AI and CPU trading:
 *  - optimizeTeamLineupAndRotation: position-fit starters, rotation minutes,
 *    secondary positions, input purity
 *  - runCpuRosterManagement: human-team guard, roster fill to legal size,
 *    cap room / MLE / TPE rules, bench upgrade, seeded determinism
 *  - runCpuTrades: no-op guard, executed deals keep rosters legal and never
 *    move user-team assets
 *  - generateCpuTradeOffer: null guards, and real offers that pass validateTrade
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  generateCpuTradeOffer,
  nextYearPayroll,
  projectedPayroll,
  optimizeTeamLineupAndRotation,
  runCpuRosterManagement,
  runCpuTrades,
} from '../src/engine/cpuAI';
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { generateFutureDraftPicks } from '../src/engine/draft';
import {
  capScaleFor,
  evaluateTradeAcceptance,
  getContractAsk,
  getContractLengthPreference,
  getTeamDirection,
  MIN_ROSTER_SIZE,
  TRADE_STAR_OVR,
  validateTrade,
} from '../src/engine/gmActions';
import type { FutureDraftPick, Player, Position, Team } from '../src/engine/types';
import { makePlayer, makeTeam, picksFor, withSeededRandom, type PlayerOpts } from './helpers';

const CAP = 140_000_000;
const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];

test('next-year payroll includes continuing contracts and dead money', () => {
  const team = { ...makeTeam('AAA'), deadMoney: [
    { playerId: 'old', annualSalary: 2_000_000, yearsRemaining: 2 },
    { playerId: 'ending', annualSalary: 1_000_000, yearsRemaining: 1 },
  ] };
  const roster = [
    makePlayer({ id: 'a', teamId: 'AAA', ovr: 80, salaryM: 10, years: 3 }),
    makePlayer({ id: 'b', teamId: 'AAA', ovr: 75, salaryM: 5, years: 1 }),
  ];
  assert.equal(nextYearPayroll(team, roster), 12_000_000);
  assert.equal(projectedPayroll(team, roster, 2), 10_000_000);
});

test('CPU rotation excludes injured players and clears their minutes', () => {
  const team = makeTeam('AAA');
  const injured = makePlayer({
    id: 'hurt', teamId: 'AAA', ovr: 95,
    injury: { description: 'Ankle Sprain', daysRemaining: 5 },
  });
  const healthy = POSITIONS.map((pos, i) => makePlayer({
    id: `healthy-${i}`, teamId: 'AAA', pos, ovr: 75,
  }));
  const result = optimizeTeamLineupAndRotation(team, [injured, ...healthy]);
  assert.equal(result.team.startingLineupIds.includes('hurt'), false);
  assert.equal(result.players.find((p) => p.id === 'hurt')?.rotationMinutes, 0);
});

function p(
  id: string,
  teamId: string | null,
  pos: Position,
  ovr: number,
  extra: Partial<PlayerOpts> = {}
): Player {
  return makePlayer({
    id,
    teamId,
    pos,
    ovr,
    age: 26,
    salaryM: 5,
    years: 3,
    ...extra,
  });
}

// ---------------------------------------------------------------------------
// optimizeTeamLineupAndRotation
// ---------------------------------------------------------------------------

test('optimizeTeamLineupAndRotation: best player at each position starts, rotation sums to 240', () => {
  const teamA = makeTeam('AAA', { city: 'Alpha', name: 'Apples' });
  const teamB = makeTeam('BBB', { city: 'Beta', name: 'Bears' });

  const rosterA: Player[] = [
    p('a-pg1', 'AAA', 'PG', 90),
    p('a-sg1', 'AAA', 'SG', 85),
    p('a-sf1', 'AAA', 'SF', 84),
    p('a-pf1', 'AAA', 'PF', 83),
    p('a-c2', 'AAA', 'C', 74),
    p('a-pg2', 'AAA', 'PG', 80),
    p('a-sg2', 'AAA', 'SG', 78),
    p('a-sf2', 'AAA', 'SF', 76),
    p('a-pf2', 'AAA', 'PF', 75),
    p('a-c1', 'AAA', 'C', 70),
    p('a-sf3', 'AAA', 'SF', 72),
    p('a-pg3', 'AAA', 'PG', 68),
  ];
  const other: Player[] = [p('b-0', 'BBB', 'PG', 77), p('b-1', 'BBB', 'C', 77)];
  const allPlayers = [...rosterA, ...other];
  const before = JSON.stringify({ teamA, allPlayers });

  const out = optimizeTeamLineupAndRotation(teamA, allPlayers);

  // The best available player at each position, including the better center (74).
  assert.deepEqual(
    [...out.team.startingLineupIds].sort(),
    ['a-c2', 'a-pf1', 'a-pg1', 'a-sf1', 'a-sg1']
  );
  assert.equal(new Set(out.team.startingLineupIds).size, 5);

  // Inputs are not mutated.
  assert.equal(teamA.startingLineupIds.length, 0);
  assert.equal(JSON.stringify({ teamA, allPlayers }), before);

  const onTeam = out.players.filter((x) => x.teamId === 'AAA');
  assert.equal(onTeam.length, rosterA.length);
  const totalMinutes = onTeam.reduce((s, x) => s + x.rotationMinutes, 0);
  assert.equal(totalMinutes, 240, 'a full rotation distributes 240 minutes');
  for (const x of onTeam) {
    assert.ok(x.rotationMinutes >= 0 && x.rotationMinutes <= 35, `${x.id} minutes`);
  }
  for (const id of out.team.startingLineupIds) {
    const starter = onTeam.find((x) => x.id === id);
    assert.ok(starter);
    assert.ok(starter.rotationMinutes >= 30, `${id} should get starter minutes`);
  }
  const bench = onTeam.filter((x) => !out.team.startingLineupIds.includes(x.id));
  for (const x of bench) assert.ok(x.rotationMinutes <= 22, `${x.id} bench minutes`);
  assert.ok(
    bench.some((x) => x.rotationMinutes === 0),
    'players outside the 10-man rotation get 0 minutes'
  );

  // Other teams' players keep their minutes.
  for (const x of out.players.filter((pl) => pl.teamId === 'BBB')) {
    assert.equal(x.rotationMinutes, 30);
  }
});

test('optimizeTeamLineupAndRotation: a secondary position fills a starter spot; empty roster is a no-op', () => {
  const team = makeTeam('SEC');
  const roster: Player[] = [
    p('s-pg', 'SEC', 'PG', 88),
    p('s-sg', 'SEC', 'SG', 86),
    p('s-sf', 'SEC', 'SF', 85),
    p('s-pf', 'SEC', 'PF', 84),
    // No primary center: the PF/C slides to center and completes the five.
    p('s-flex', 'SEC', 'PF', 82, { secPos: 'C' }),
    p('s-b1', 'SEC', 'SG', 79),
    p('s-b2', 'SEC', 'PG', 77),
    p('s-b3', 'SEC', 'SF', 75),
  ];

  const out = optimizeTeamLineupAndRotation(team, roster);
  assert.deepEqual(
    [...out.team.startingLineupIds].sort(),
    ['s-flex', 's-pf', 's-pg', 's-sf', 's-sg']
  );
  assert.equal(new Set(out.team.startingLineupIds).size, 5);

  const onTeam = out.players.filter((x) => x.teamId === 'SEC');
  const totalMinutes = onTeam.reduce((s, x) => s + x.rotationMinutes, 0);
  assert.ok(totalMinutes > 0 && totalMinutes <= 240, `short roster minutes ${totalMinutes}`);
  for (const x of onTeam) {
    assert.ok(x.rotationMinutes > 0, `${x.id} should get some minutes on an 8-man roster`);
    assert.ok(x.rotationMinutes <= 35);
  }
  for (const id of out.team.startingLineupIds) {
    const starter = onTeam.find((x) => x.id === id);
    assert.ok(starter && starter.rotationMinutes >= 30);
  }

  // An empty roster returns the inputs unchanged.
  const emptyTeam = makeTeam('EMP');
  const noPlayers: Player[] = [];
  const emptyOut = optimizeTeamLineupAndRotation(emptyTeam, noPlayers);
  assert.equal(emptyOut.team, emptyTeam);
  assert.equal(emptyOut.players, noPlayers);
  assert.equal(emptyTeam.startingLineupIds.length, 0);
});

// ---------------------------------------------------------------------------
// runCpuRosterManagement
// ---------------------------------------------------------------------------

test('runCpuRosterManagement: skips human teams, fills a CPU roster legally and is seed-stable', () => {
  const user = makeTeam('USR', { wins: 20, losses: 20 });
  const claimed: Team = {
    ...makeTeam('CLM', { wins: 10, losses: 30 }),
    ownerUserId: 'other-gm',
  };
  const cpu = makeTeam('CPU', { wins: 5, losses: 35 });
  user.startingLineupIds = ['u0', 'u1', 'u2', 'u3', 'u4'];
  claimed.startingLineupIds = ['c0', 'c1', 'c2', 'c3', 'c4'];

  const players: Player[] = [];
  for (let i = 0; i < 9; i++) {
    players.push(
      makePlayer({
        id: `u${i}`,
        teamId: 'USR',
        pos: POSITIONS[i % 5],
        ovr: 75,
        age: 26,
        salaryM: 10,
        years: 3,
        jersey: i + 1,
      })
    );
    players.push(
      makePlayer({
        id: `c${i}`,
        teamId: 'CLM',
        pos: POSITIONS[i % 5],
        ovr: 75,
        age: 26,
        salaryM: 10,
        years: 3,
        jersey: i + 1,
      })
    );
  }
  for (let i = 0; i < 8; i++) {
    players.push(
      makePlayer({
        id: `p${i}`,
        teamId: 'CPU',
        pos: POSITIONS[i % 5],
        ovr: 70,
        age: 24,
        salaryM: 2.1,
        years: 3,
        jersey: i + 1,
      })
    );
  }
  const fas: Player[] = [];
  for (let i = 0; i < 10; i++) {
    fas.push(
      makePlayer({
        id: `fa${i}`,
        teamId: null,
        pos: 'SG',
        ovr: 68 + i,
        age: 27,
        salaryM: 0,
        years: 0,
      })
    );
  }
  const all = [...players, ...fas];
  const teams = [user, claimed, cpu];
  const before = JSON.stringify({ teams, players: all });

  const clone = () => JSON.parse(before) as { teams: Team[]; players: Player[] };
  const run = () =>
    withSeededRandom(77, () => {
      const w = clone();
      const out = runCpuRosterManagement(w.teams, w.players, CAP, 'USR');
      return { input: w, out };
    });

  const first = run();
  const second = run();

  // Same seed -> identical result.
  assert.deepEqual(first.out, second.out);
  // Inputs are not mutated.
  assert.equal(JSON.stringify(first.input), before);

  const outTeams = first.out.teams;
  const outPlayers = first.out.players;
  assert.deepEqual(
    outTeams.map((t) => t.id),
    ['USR', 'CLM', 'CPU']
  );

  // The user team and the user-claimed team are untouched.
  for (const id of ['USR', 'CLM']) {
    const t = outTeams.find((x) => x.id === id);
    const orig = teams.find((x) => x.id === id);
    assert.ok(t && orig);
    assert.deepEqual(t, orig);
    const beforeIds = all.filter((x) => x.teamId === id).map((x) => x.id);
    const after = outPlayers.filter((x) => x.teamId === id);
    assert.deepEqual(
      after.map((x) => x.id),
      beforeIds
    );
    for (const x of after) assert.equal(x.rotationMinutes, 30);
  }

  const cpuOut = outTeams.find((t) => t.id === 'CPU');
  assert.ok(cpuOut);
  const cpuRoster = outPlayers.filter((x) => x.teamId === 'CPU');
  assert.equal(cpuRoster.length, 15, 'cheap under-floor CPU roster fills to 15');
  assert.equal(new Set(cpuRoster.map((x) => x.id)).size, 15);

  // Legal starting five and rotation from the new roster.
  assert.equal(cpuOut.startingLineupIds.length, 5);
  assert.equal(new Set(cpuOut.startingLineupIds).size, 5);
  const rosterIds = new Set(cpuRoster.map((x) => x.id));
  for (const id of cpuOut.startingLineupIds) assert.ok(rosterIds.has(id));
  const cpuMinutes = cpuRoster.reduce((s, x) => s + x.rotationMinutes, 0);
  assert.equal(cpuMinutes, 240);
  for (const x of cpuRoster) assert.ok(x.rotationMinutes >= 0 && x.rotationMinutes <= 35);
  assert.ok(cpuRoster.filter((x) => x.rotationMinutes > 0).length <= 10);

  // Cap-room signings: no exception flags touched, market salary paid.
  assert.equal(cpuOut.usedMidLevelException ?? false, false);
  assert.equal(cpuOut.tradeExceptionAmount ?? 0, 0);
  const added = cpuRoster.filter((x) => x.id.startsWith('fa'));
  assert.equal(added.length, 7);
  const capScale = capScaleFor(CAP);
  for (const signed of added) {
    const orig = fas.find((f) => f.id === signed.id);
    assert.ok(orig);
    assert.equal(
      signed.contract.annualSalary,
      getContractAsk(orig, capScale, signed.contract.yearsRemaining)
    );
    const pref = getContractLengthPreference(orig);
    assert.ok(signed.contract.yearsRemaining >= 1);
    assert.ok(signed.contract.yearsRemaining <= pref.maxYears);
    assert.equal(signed.contract.playerOption, false);
    // The input record is not mutated.
    assert.equal(all.find((x) => x.id === signed.id)?.teamId, null);
  }
});

function overCapWorld(teamId: string, flags: Partial<Team> = {}) {
  const team: Team = { ...makeTeam(teamId, { wins: 20, losses: 20 }), ...flags };
  const roster: Player[] = [];
  for (let i = 0; i < 12; i++) {
    roster.push(
      makePlayer({
        id: `${teamId}-p${i}`,
        teamId,
        pos: POSITIONS[i % 5],
        ovr: 70,
        age: 26,
        salaryM: 12,
        years: 3,
        jersey: i + 1,
      })
    );
  }
  // 12 x $12M = $144M: over the $140M cap, no cap room, roster below the 13 target.
  return { team, roster };
}

test('runCpuRosterManagement: over-cap signings use the mid-level exception once, then stop', () => {
  const fa = makePlayer({
    id: 'fa-mle',
    teamId: null,
    pos: 'SG',
    ovr: 73,
    age: 27,
    salaryM: 0,
    years: 0,
  });
  const capScale = capScaleFor(CAP);
  const pref = getContractLengthPreference(fa).preferredYears;
  const maxAsk = Math.max(
    ...Array.from({ length: pref }, (_, i) => getContractAsk(fa, capScale, i + 1))
  );
  const mle = Math.round(CAP * 0.09);
  assert.ok(maxAsk <= mle, `ask ${maxAsk} must fit inside the MLE ${mle}`);

  // MLE unused: the signing goes through on the exception.
  const first = overCapWorld('MLE');
  const out1 = runCpuRosterManagement([first.team], [...first.roster, fa], CAP, '__none__');
  const team1 = out1.teams[0];
  assert.equal(out1.players.filter((x) => x.teamId === 'MLE').length, 13);
  assert.equal(team1.usedMidLevelException, true);
  assert.equal(team1.tradeExceptionAmount ?? 0, 0);
  assert.equal(out1.players.find((x) => x.id === 'fa-mle')?.teamId, 'MLE');

  // MLE already spent, no cap room and no TPE: no legal signing, roster unchanged.
  const second = overCapWorld('MLE2', { usedMidLevelException: true });
  const fa2 = { ...fa, id: 'fa-mle2' };
  const out2 = runCpuRosterManagement([second.team], [...second.roster, fa2], CAP, '__none__');
  assert.equal(out2.players.filter((x) => x.teamId === 'MLE2').length, 12);
  assert.equal(out2.teams[0].usedMidLevelException, true);
  assert.equal(out2.players.find((x) => x.id === 'fa-mle2')?.teamId, null);
});

test('runCpuRosterManagement: spends a traded-player exception, and swaps in a better free agent', () => {
  // --- TPE: over the cap, TPE covers the ask -> signs and spends the exception.
  const faTpe = makePlayer({
    id: 'fa-tpe',
    teamId: null,
    pos: 'SG',
    ovr: 73,
    age: 27,
    salaryM: 0,
    years: 0,
  });
  const tpeCapScale = capScaleFor(CAP);
  const tpePref = getContractLengthPreference(faTpe).preferredYears;
  const maxTpeAsk = Math.max(
    ...Array.from({ length: tpePref }, (_, i) => getContractAsk(faTpe, tpeCapScale, i + 1))
  );
  const tpeAmount = maxTpeAsk + 1_000_000;
  const tpeWorld = overCapWorld('TPE', {
    tradeExceptionAmount: tpeAmount,
    usedMidLevelException: false,
  });
  const tpeOut = runCpuRosterManagement([tpeWorld.team], [...tpeWorld.roster, faTpe], CAP, '__none__');
  assert.equal(tpeOut.players.filter((x) => x.teamId === 'TPE').length, 13);
  const signedTpe = tpeOut.players.find((x) => x.id === 'fa-tpe');
  assert.ok(signedTpe);
  assert.equal(signedTpe.teamId, 'TPE');
  assert.equal(
    signedTpe.contract.annualSalary,
    getContractAsk(faTpe, tpeCapScale, signedTpe.contract.yearsRemaining)
  );
  assert.equal(
    tpeOut.teams[0].tradeExceptionAmount,
    tpeAmount - signedTpe.contract.annualSalary,
    'TPE is reduced by the salary used'
  );
  assert.equal(tpeOut.teams[0].usedMidLevelException ?? false, false, 'MLE stays unused');

  // --- Upgrade: 13 players (above the floor), one weak bench piece, one +5 OVR FA.
  const team = makeTeam('UPG', { wins: 20, losses: 20 });
  const roster: Player[] = [];
  for (let i = 0; i < 12; i++) {
    roster.push(
      makePlayer({
        id: `u${i}`,
        teamId: 'UPG',
        pos: POSITIONS[i % 5],
        ovr: 79,
        age: 27,
        salaryM: 10,
        years: 3,
        jersey: i + 1,
      })
    );
  }
  roster.push(
    makePlayer({
      id: 'worst',
      teamId: 'UPG',
      pos: 'SG',
      ovr: 70,
      age: 27,
      salaryM: 10,
      years: 3,
    })
  );
  const gem = makePlayer({
    id: 'gem',
    teamId: null,
    pos: 'SG',
    ovr: 76,
    age: 26,
    salaryM: 0,
    years: 0,
  });
  const out = runCpuRosterManagement([team], [...roster, gem], CAP, '__none__');
  const upgraded = out.players.filter((x) => x.teamId === 'UPG');
  assert.equal(upgraded.length, 13);
  assert.ok(upgraded.some((x) => x.id === 'gem'), 'the better free agent joins the roster');
  const released = out.players.find((x) => x.id === 'worst');
  assert.ok(released);
  assert.equal(released.teamId, null);
  assert.equal(released.rotationMinutes, 0);
  assert.equal(released.onWaivers, true);
  assert.ok(out.waivedPlayerIds.includes('worst'));
  assert.deepEqual(out.teams[0].deadMoney?.find((d) => d.playerId === 'worst'), {
    playerId: 'worst', annualSalary: 10_000_000, yearsRemaining: 3,
  });
});

// ---------------------------------------------------------------------------
// Generated world for CPU trading
// ---------------------------------------------------------------------------

interface CpuWorld {
  teams: Team[];
  players: Player[];
  picks: FutureDraftPick[];
  userTeamId: string;
  claimedTeamId: string;
}

interface TradeWorld {
  teams: Team[];
  players: Player[];
  futurePicks: FutureDraftPick[];
}

function buildCpuWorld(worldSeed: number): CpuWorld {
  return withSeededRandom(worldSeed, () => {
    const gen = generateBellCurveLeague(10, 9, 40);
    const userTeamId = gen.teams[0].id;
    const claimedTeamId = gen.teams[1].id;
    const ownedTeams: Team[] = gen.teams.map((t) => {
      if (t.id === userTeamId) return { ...t, ownerUserId: 'gm-user' };
      if (t.id === claimedTeamId) return { ...t, ownerUserId: 'gm-other' };
      return t;
    });
    // Normalizes the 8 CPU rosters (the user team and the claimed team are skipped).
    const ai = runCpuRosterManagement(ownedTeams, gen.players, CAP, userTeamId);
    const picks = picksFor(
      ownedTeams.map((t) => t.id),
      [2027, 2028, 2029, 2030]
    );
    return { teams: ai.teams, players: ai.players, picks, userTeamId, claimedTeamId };
  });
}

let cachedWorld: CpuWorld | null = null;

function getWorld(): CpuWorld {
  if (cachedWorld) return cachedWorld;
  // Seed 4 keeps the trade and offer fixtures populated after the
  // position-weighted overall and age-distribution updates changed values.
  cachedWorld = buildCpuWorld(4);
  return cachedWorld;
}

function cloneTradeWorld(w: CpuWorld): TradeWorld {
  return JSON.parse(
    JSON.stringify({ teams: w.teams, players: w.players, futurePicks: w.picks })
  ) as TradeWorld;
}

// ---------------------------------------------------------------------------
// runCpuTrades
// ---------------------------------------------------------------------------

test('runCpuTrades: no-op when fewer than two CPU teams are available', () => {
  const w = getWorld();
  const teams = w.teams.filter((t) => t.id === w.userTeamId || t.id === w.claimedTeamId);
  const teamIds = new Set(teams.map((t) => t.id));
  const players = w.players.filter((x) => x.teamId === null || teamIds.has(x.teamId));
  const picks = w.picks.filter((fp) => teamIds.has(fp.ownerTeamId));

  const out = runCpuTrades(teams, players, picks, w.userTeamId, 2026, 2, CAP);
  assert.equal(out.trades.length, 0);
  assert.equal(out.teams, teams);
  assert.equal(out.players, players);
  assert.equal(out.futurePicks, picks);
});

test('runCpuTrades: deals keep rosters legal and never move user-team assets', () => {
  const w = getWorld();
  const pristine = cloneTradeWorld(w);
  let totalTrades = 0;

  for (let seed = 1; seed <= 15; seed++) {
    const world = cloneTradeWorld(w);
    const out = withSeededRandom(seed, () =>
      runCpuTrades(world.teams, world.players, world.futurePicks, w.userTeamId, 2026, 2, CAP)
    );

    assert.ok(out.trades.length <= 2, 'maxTrades cap');
    totalTrades += out.trades.length;
    for (const line of out.trades) assert.match(line, /^TRADE: /);
    // Inputs are not mutated.
    assert.deepEqual(world, pristine);

    // The user team and the user-claimed team keep their players and their picks.
    for (const id of [w.userTeamId, w.claimedTeamId]) {
      const beforeRoster = pristine.players
        .filter((x) => x.teamId === id)
        .map((x) => x.id)
        .sort();
      const afterRoster = out.players
        .filter((x) => x.teamId === id)
        .map((x) => x.id)
        .sort();
      assert.deepEqual(afterRoster, beforeRoster, `${id} roster changed`);
      const beforePicks = pristine.futurePicks
        .filter((fp) => fp.ownerTeamId === id)
        .map((fp) => fp.id)
        .sort();
      const afterPicks = out.futurePicks
        .filter((fp) => fp.ownerTeamId === id)
        .map((fp) => fp.id)
        .sort();
      assert.deepEqual(afterPicks, beforePicks, `${id} picks changed`);
    }

    // Every roster stays legal and every starting five stays valid.
    assert.equal(out.players.length, pristine.players.length, 'no players lost or created');
    for (const t of out.teams) {
      const roster = out.players.filter((x) => x.teamId === t.id);
      assert.ok(
        roster.length >= 8 && roster.length <= 15,
        `${t.id} roster size ${roster.length}`
      );
      const ids = new Set(roster.map((x) => x.id));
      assert.ok(t.startingLineupIds.length >= 5, `${t.id} has fewer than 5 starters`);
      for (const id of t.startingLineupIds) assert.ok(ids.has(id), `${id} is not on ${t.id}`);
    }
  }

  assert.ok(totalTrades > 0, 'expected at least one CPU trade across 15 seeds');
});

test('runCpuTrades: the 8-man minimum counts standard players only', () => {
  const w = getWorld();
  // Make the weakest CPU team a 7-standard + 2-two-way roster (9 total): a
  // trade that sends out a standard player would leave only 6 standard players.
  const weakest = w.teams
    .filter((t) => t.id !== w.userTeamId && t.id !== w.claimedTeamId)
    .map((t) => ({
      id: t.id,
      ovr: w.players
        .filter((x) => x.teamId === t.id)
        .reduce((sum, x) => sum + x.ratings.overall, 0),
    }))
    .sort((a, b) => a.ovr - b.ovr)[0];
  const roster = w.players.filter((x) => x.teamId === weakest.id);
  assert.ok(roster.length >= 9, 'the weakest CPU team has at least 9 players');
  const twoWayIds = new Set(roster.slice(7, 9).map((x) => x.id));
  const releasedIds = new Set(roster.slice(9).map((x) => x.id));
  const players = w.players.map((x) => {
    if (twoWayIds.has(x.id)) {
      return { ...x, contract: { ...x.contract, twoWay: true, yearsRemaining: 1 } };
    }
    if (releasedIds.has(x.id)) {
      return {
        ...x,
        teamId: null,
        rotationMinutes: 0,
        contract: { annualSalary: 0, yearsRemaining: 0, playerOption: false },
      };
    }
    return x;
  });
  assert.equal(players.filter((x) => x.teamId === weakest.id && !x.contract.twoWay).length, 7);

  for (let seed = 1; seed <= 15; seed++) {
    const out = withSeededRandom(seed, () =>
      runCpuTrades(w.teams, players, w.picks, w.userTeamId, 2026, 2, CAP)
    );
    for (const t of out.teams) {
      const before = players.filter((x) => x.teamId === t.id && !x.contract.twoWay).length;
      const after = out.players.filter((x) => x.teamId === t.id && !x.contract.twoWay).length;
      assert.ok(
        !(after < MIN_ROSTER_SIZE && after < before),
        `${t.id} standard players ${before} -> ${after} (seed ${seed})`
      );
      assert.ok(after <= 15, `${t.id} standard players ${after} (seed ${seed})`);
    }
  }
});

// ---------------------------------------------------------------------------
// generateCpuTradeOffer
// ---------------------------------------------------------------------------

test('generateCpuTradeOffer: returns null without a CPU partner or user players', () => {
  const w = getWorld();

  // Every other team is claimed by another GM: no CPU team can make an offer.
  const allOwned: Team[] = w.teams.map((t) => ({
    ...t,
    ownerUserId: t.id === w.userTeamId ? 'gm-user' : 'gm-other',
  }));
  assert.equal(
    generateCpuTradeOffer(allOwned, w.players, w.picks, w.userTeamId, 2026, 50, CAP),
    null
  );

  // The user team has no players to target.
  const emptyUser = w.players.map((x) =>
    x.teamId === w.userTeamId ? { ...x, teamId: null } : x
  );
  assert.equal(
    generateCpuTradeOffer(w.teams, emptyUser, w.picks, w.userTeamId, 2026, 50, CAP),
    null
  );

  // Unknown user team.
  const noUserTeam = w.teams.filter((t) => t.id !== w.userTeamId);
  assert.equal(
    generateCpuTradeOffer(noUserTeam, w.players, w.picks, 'NO-TEAM', 2026, 50, CAP),
    null
  );
});

test('generateCpuTradeOffer: real CPU offers are valid trades that respect ownership', () => {
  const w = getWorld();
  const pristine = cloneTradeWorld(w);
  let offers = 0;
  let protectedOffers = 0;
  let swapOffers = 0;

  // Seed range covers at least one offer with swap rights (seed 31+).
  for (let seed = 1; seed <= 40; seed++) {
    const world = cloneTradeWorld(w);
    const offer = withSeededRandom(seed, () =>
      generateCpuTradeOffer(
        world.teams,
        world.players,
        world.futurePicks,
        w.userTeamId,
        2026,
        80,
        CAP
      )
    );
    assert.deepEqual(world, pristine, 'inputs are not mutated');
    if (!offer) continue;
    offers += 1;

    assert.equal(offer.toTeamId, w.userTeamId);
    assert.notEqual(offer.fromTeamId, w.userTeamId);
    const from = world.teams.find((t) => t.id === offer.fromTeamId);
    assert.ok(from, 'offering team exists');
    assert.ok(!from.ownerUserId, 'offering team is CPU-controlled');
    assert.equal(offer.createdGameDay, 80);
    assert.ok(offer.id.startsWith('offer-80-'));
    assert.ok(offer.cpuPickIds.length <= 1);
    assert.ok(offer.userPickIds.length <= 1);

    const playerById = new Map(world.players.map((x) => [x.id, x]));
    assert.ok(offer.cpuPlayerIds.length > 0, 'CPU sends at least one player');
    assert.ok(offer.userPlayerIds.length > 0, 'CPU asks for at least one player');
    for (const id of offer.cpuPlayerIds) {
      const player = playerById.get(id);
      assert.ok(player, `CPU player ${id} exists`);
      assert.equal(player.teamId, offer.fromTeamId);
    }
    for (const id of offer.userPlayerIds) {
      const player = playerById.get(id);
      assert.ok(player, `user player ${id} exists`);
      assert.equal(player.teamId, w.userTeamId);
    }

    const pickById = new Map(world.futurePicks.map((fp) => [fp.id, fp]));
    for (const id of offer.cpuPickIds) {
      assert.equal(pickById.get(id)?.ownerTeamId, offer.fromTeamId);
    }
    for (const id of offer.userPickIds) {
      assert.equal(pickById.get(id)?.ownerTeamId, w.userTeamId);
    }

    // No asset appears twice in the same offer.
    const assetIds = [
      ...offer.cpuPlayerIds,
      ...offer.userPlayerIds,
      ...offer.cpuPickIds,
      ...offer.userPickIds,
    ];
    assert.equal(new Set(assetIds).size, assetIds.length);

    // CPU protections only sit on CPU-offered picks.
    if (offer.pickProtections) {
      protectedOffers += 1;
      for (const [pickId, prot] of Object.entries(offer.pickProtections)) {
        assert.ok(offer.cpuPickIds.includes(pickId), 'protected pick is in the offer');
        assert.equal(pickById.get(pickId)?.originalTeamId, offer.fromTeamId);
        assert.equal(pickById.get(pickId)?.protection, undefined);
        assert.ok(prot.topN !== undefined || prot.lottery === true);
      }
    }

    // The offer passes the same hard rules as a user-built trade.
    assert.equal(
      validateTrade(
        w.userTeamId,
        offer.fromTeamId,
        offer.userPlayerIds,
        offer.cpuPlayerIds,
        world.players,
        world.teams,
        world.futurePicks,
        offer.userPickIds,
        offer.cpuPickIds,
        CAP,
        offer.pickProtections,
        offer.pickSwaps
      ),
      null,
      'CPU offer must pass validateTrade'
    );

    // CPU swap rights only sit on CPU-owned first-round picks that stay with the CPU.
    if (offer.pickSwaps) {
      swapOffers += 1;
      for (const [pickId, holder] of Object.entries(offer.pickSwaps)) {
        assert.equal(pickById.get(pickId)?.originalTeamId, offer.fromTeamId);
        assert.equal(pickById.get(pickId)?.ownerTeamId, offer.fromTeamId);
        assert.equal(pickById.get(pickId)?.swap, undefined);
        assert.equal(pickById.get(pickId)?.protection, undefined);
        assert.equal(holder, w.userTeamId, 'the user holds the swap right');
        assert.ok(!offer.cpuPickIds.includes(pickId), 'the swap pick is not sent');
        assert.ok(!offer.pickProtections?.[pickId], 'a swap pick is not protected');
      }
      // The CPU accepts its own offer under the shared rule with the swap cost.
      const offerPicks = world.futurePicks.map((fp) =>
        offer.pickSwaps?.[fp.id] ? { ...fp, swap: { holderTeamId: offer.pickSwaps[fp.id] } } : fp
      );
      const acc = evaluateTradeAcceptance(
        offer.fromTeamId,
        offer.userPlayerIds,
        offer.userPickIds,
        offer.cpuPlayerIds,
        offer.cpuPickIds,
        world.players,
        world.teams,
        offerPicks,
        2026,
        CAP,
        undefined,
        offer.pickSwaps
      );
      assert.ok(acc.accepted, 'offer with a swap right passes the CPU rule: ' + acc.reasons.join('; '));
    }

    // The CPU never offers an untouchable player.
    const dir = getTeamDirection(offer.fromTeamId, world.teams, world.players);
    assert.ok(dir);
    for (const id of offer.cpuPlayerIds) {
      assert.ok(!dir.untouchableIds.includes(id), `${id} is untouchable`);
    }
  }

  assert.ok(offers > 0, 'expected at least one CPU offer across 40 seeds');
  assert.ok(protectedOffers > 0, 'expected at least one CPU offer with a protected pick');
  assert.ok(swapOffers > 0, 'expected at least one CPU offer with swap rights');
});
// ---------------------------------------------------------------------------
// CPU trades with protected picks and swap rights
// ---------------------------------------------------------------------------

test('runCpuTrades: CPU deals can carry protected picks and swap rights', () => {
  const world = withSeededRandom(424242, () => {
    const gen = generateBellCurveLeague(30, 9, 24);
    const ai = runCpuRosterManagement(
      gen.teams.map((t) => ({ ...t, ownerUserId: null })),
      gen.players,
      CAP,
      '__none__'
    );
    // A clear contender (team index 2) and a clear rebuilder (index 1) so the
    // directional CPU trade path runs.
    const teams = ai.teams.map((t, i) =>
      i === 2
        ? { ...t, wins: 20, losses: 5, franchisePlan: { direction: 'contending' as const } }
        : i === 1
          ? { ...t, wins: 2, losses: 23, franchisePlan: { direction: 'rebuilding' as const } }
          : t
    );
    const picks = generateFutureDraftPicks(teams, 2026);
    return { teams, players: ai.players, picks };
  });
  const pristine = JSON.stringify(world);
  const teamIds = new Set(world.teams.map((t) => t.id));
  let trades = 0;
  let protectedPicks = 0;
  let swapRights = 0;

  for (let seed = 1; seed <= 100; seed++) {
    const w = JSON.parse(pristine) as typeof world;
    const out = withSeededRandom(seed, () =>
      runCpuTrades(w.teams, w.players, w.picks, w.teams[0].id, 2026, 2, CAP)
    );
    trades += out.trades.length;
    for (const fp of out.futurePicks) {
      if (fp.protection) {
        protectedPicks += 1;
        assert.equal(fp.round, 1, 'only first-round picks can be protected');
        assert.equal(fp.protection.throughYear, fp.seasonYear, 'CPU protections cover the pick year');
        assert.ok(
          fp.protection.topN !== undefined || fp.protection.lottery === true,
          'protection has a range'
        );
        assert.ok(
          fp.protection.fallback === 'unprotected' || fp.protection.fallback === 'second',
          'protection has a valid fallback'
        );
        assert.equal(fp.swap, undefined, 'a protected pick carries no swap right');
        assert.notEqual(fp.originalTeamId, fp.ownerTeamId, 'protected pick was traded to another team');
      }
      if (fp.swap) {
        swapRights += 1;
        assert.equal(fp.round, 1);
        assert.equal(fp.ownerTeamId, fp.originalTeamId, 'the granting team keeps its own pick');
        assert.ok(teamIds.has(fp.swap.holderTeamId), 'swap holder is a league team');
        assert.notEqual(fp.swap.holderTeamId, fp.ownerTeamId, 'holder is another team');
        assert.equal(fp.protection, undefined, 'a swap pick carries no protection');
      }
    }
  }
  assert.equal(JSON.stringify(world), pristine, 'inputs are not mutated');
  assert.ok(trades > 0, 'expected CPU trades');
  assert.ok(protectedPicks > 0, 'expected at least one CPU trade with a protected pick');
  assert.ok(swapRights > 0, 'expected at least one CPU trade with swap rights');
});

// ---------------------------------------------------------------------------
// CPU three-team trades
// ---------------------------------------------------------------------------

test('runCpuTrades: CPU three-team deals are legal, keep rosters valid and never touch user teams', () => {
  // Seed 103 produces CPU three-team deals across the 40 runs after the young
  // contract pricing (rookie scale or half market ask) changed payrolls and
  // values; the three-team search is rare (a few seeds in a large sweep).
  const w = buildCpuWorld(103);
  const pristine = cloneTradeWorld(w);
  let threeTeamDeals = 0;
  let totalTrades = 0;

  for (let seed = 1; seed <= 40; seed++) {
    const world = cloneTradeWorld(w);
    const out = withSeededRandom(seed, () =>
      runCpuTrades(world.teams, world.players, world.futurePicks, w.userTeamId, 2026, 2, CAP)
    );
    totalTrades += out.trades.length;
    for (const line of out.trades) {
      assert.match(line, /^TRADE: /);
      if (!line.includes('three-team deal')) continue;
      threeTeamDeals += 1;
      // A three-team line lists at least three directed asset moves.
      const legs = line.split('; ');
      assert.ok(legs.length >= 3, `three-team deal needs at least three legs: ${line}`);
    }
    // Inputs are not mutated.
    assert.deepEqual(world, pristine);

    // The user team and the user-claimed team keep their players and picks.
    for (const id of [w.userTeamId, w.claimedTeamId]) {
      const beforeRoster = pristine.players
        .filter((x) => x.teamId === id)
        .map((x) => x.id)
        .sort();
      const afterRoster = out.players
        .filter((x) => x.teamId === id)
        .map((x) => x.id)
        .sort();
      assert.deepEqual(afterRoster, beforeRoster, `${id} roster changed`);
      const beforePicks = pristine.futurePicks
        .filter((fp) => fp.ownerTeamId === id)
        .map((fp) => fp.id)
        .sort();
      const afterPicks = out.futurePicks
        .filter((fp) => fp.ownerTeamId === id)
        .map((fp) => fp.id)
        .sort();
      assert.deepEqual(afterPicks, beforePicks, `${id} picks changed`);
    }

    // No players or picks lost or created, every roster stays legal.
    assert.equal(out.players.length, pristine.players.length, 'no players lost or created');
    assert.equal(out.futurePicks.length, pristine.futurePicks.length, 'no picks lost or created');
    for (const t of out.teams) {
      const roster = out.players.filter((x) => x.teamId === t.id);
      assert.ok(roster.length >= 8 && roster.length <= 15, `${t.id} roster size ${roster.length}`);
      const ids = new Set(roster.map((x) => x.id));
      assert.ok(t.startingLineupIds.length >= 5, `${t.id} has fewer than 5 starters`);
      for (const id of t.startingLineupIds) assert.ok(ids.has(id), `${id} is not on ${t.id}`);
    }
    // Every pick is still owned by a league team.
    const teamIds = new Set(out.teams.map((t) => t.id));
    for (const fp of out.futurePicks) {
      assert.ok(teamIds.has(fp.ownerTeamId), 'pick owner is a league team');
    }
  }
  assert.ok(totalTrades > 0, 'expected CPU trades');
  assert.ok(threeTeamDeals > 0, 'expected at least one CPU three-team deal across 40 seeds');
});

// ---------------------------------------------------------------------------
// CPU trade market mix
// ---------------------------------------------------------------------------

test('runCpuTrades: star deals are occasional (one per call) and role players drive the market', () => {
  const w = buildCpuWorld(103);
  const pristine = cloneTradeWorld(w);
  let totalTrades = 0;
  let starDeals = 0;
  let roleDeals = 0;
  let maxStarPerCall = 0;

  for (let seed = 1; seed <= 40; seed++) {
    const world = cloneTradeWorld(w);
    const out = withSeededRandom(seed, () =>
      runCpuTrades(world.teams, world.players, world.futurePicks, w.userTeamId, 2026, 2, CAP)
    );
    totalTrades += out.trades.length;
    let starsThisCall = 0;
    for (const line of out.trades) {
      const acquired = line.match(/^TRADE: .+? acquires (.+?) from /);
      if (!acquired) continue;
      const player = world.players.find(
        (x) => `${x.firstName} ${x.lastName}` === acquired[1]
      );
      assert.ok(player, `acquired player ${acquired[1]} exists`);
      if (player.ratings.overall >= TRADE_STAR_OVR) {
        starDeals += 1;
        starsThisCall += 1;
      } else {
        roleDeals += 1;
      }
    }
    maxStarPerCall = Math.max(maxStarPerCall, starsThisCall);
    assert.deepEqual(world, pristine, 'inputs are not mutated');
  }

  assert.ok(totalTrades > 0, 'expected CPU trades');
  assert.ok(roleDeals > 0, 'expected role-player deals');
  assert.ok(starDeals > 0, 'expected at least one star deal across 40 seeds');
  assert.ok(
    roleDeals > starDeals,
    `role deals (${roleDeals}) should outnumber star deals (${starDeals})`
  );
  assert.ok(maxStarPerCall <= 1, `at most one star deal per call, got ${maxStarPerCall}`);
});
