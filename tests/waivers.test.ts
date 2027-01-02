/// <reference types="node" />
/**
 * Engine tests for the waiver wire (src/engine/waivers.ts):
 *  - priority order (0-0 teams rank as the worst record), user claim rank
 *  - claimWaiverPlayer: validation, roster limit, claim effects, cap/exception rules, phase gate
 *  - waivePlayerToWire: wire entry + dead money
 *  - processWaiversDay: expiry to free agent, stale entries, CPU claims in
 *    priority order, stop at the user slot, one claim per team per day,
 *    roster-full and user-owned teams skipped
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  WAIVER_WINDOW_DAYS,
  claimWaiverPlayer,
  getWaiverClaimRank,
  getWaiverPriorityOrder,
  processWaiversDay,
  waivePlayerToWire,
} from '../src/engine/waivers';
import {
  MAX_ROSTER_SIZE,
  MIN_VETERAN_SALARY,
  capScaleFor,
  estimateFreeAgentSalary,
  getTeamPayroll,
  midLevelExceptionAmount,
} from '../src/engine/gmActions';
import { validateUserRosterForSeason } from '../src/engine/offseason';
import { teamRotationMinutes } from '../src/engine/rotation';
import type { LeagueSnapshot, OffseasonState, Player, Team, WaiverEntry } from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

const CAP = 140_000_000;
const NO_CONTRACT = { annualSalary: 0, yearsRemaining: 0, playerOption: false };

function roster(teamId: string, count: number, ovr = 70): Player[] {
  const out: Player[] = [];
  for (let i = 0; i < count; i++) {
    out.push(
      makePlayer({ id: `${teamId}-${i}`, teamId, pos: 'SG', ovr, age: 27, salaryM: 3, years: 2 })
    );
  }
  return out;
}

function waiverPlayer(id: string, ovr = 70): Player {
  return {
    ...makePlayer({ id, teamId: null, pos: 'SF', ovr, age: 27, salaryM: 0, years: 0 }),
    onWaivers: true,
    contract: { ...NO_CONTRACT },
  };
}

function entryFor(playerId: string, expiresGameDay: number, formerTeamId = 'GOOD'): WaiverEntry {
  return {
    playerId,
    formerTeamId,
    waivedGameDay: expiresGameDay - WAIVER_WINDOW_DAYS,
    expiresGameDay,
  };
}

/**
 * Four-team world. Default records sort the waiver priority as
 * BAD (2-20), MID (10-12), USR (10-10, the user), GOOD (20-5).
 * Every team starts with 10 players unless a roster size is given.
 */
function makeWorld(
  opts: {
    day?: number;
    records?: Record<string, [number, number]>;
    rosterSizes?: Record<string, number>;
    owners?: Record<string, string>;
    waivees?: Player[];
    entries?: WaiverEntry[];
  } = {}
): LeagueSnapshot {
  const records: Record<string, [number, number]> = {
    USR: [10, 10],
    BAD: [2, 20],
    MID: [10, 12],
    GOOD: [20, 5],
    ...opts.records,
  };
  const teams: Team[] = ['USR', 'BAD', 'MID', 'GOOD'].map((id) => {
    const t = makeTeam(id, {
      wins: records[id][0],
      losses: records[id][1],
      city: `${id} City`,
      name: `${id} Club`,
    });
    const owner = opts.owners?.[id];
    return owner ? { ...t, ownerUserId: owner } : t;
  });
  const players: Player[] = [];
  for (const id of ['USR', 'BAD', 'MID', 'GOOD']) {
    // Keep the fixture rotations under the 240-minute limit so new claims can
    // take their normal 8-minute default.
    players.push(
      ...roster(id, opts.rosterSizes?.[id] ?? 10).map((p) => ({ ...p, rotationMinutes: 0 }))
    );
  }
  players.push(...(opts.waivees ?? []));
  const base = makeSnapshotShell(teams, players, {
    waivers: opts.entries ?? [],
    userTeamId: 'USR',
  });
  return {
    ...base,
    league: { ...base.league, currentGameDay: opts.day ?? 1, salaryCap: CAP },
  };
}

test('waiver priority: 0-0 teams rank as the worst record; claim rank is 1-based', () => {
  const teams = [
    makeTeam('good', { wins: 20, losses: 5 }),
    makeTeam('vet', { wins: 4, losses: 16 }),
    makeTeam('fresh', { wins: 0, losses: 0 }),
    makeTeam('winless', { wins: 0, losses: 1 }),
    makeTeam('even', { wins: 5, losses: 5 }),
  ];
  const order = getWaiverPriorityOrder(teams);
  assert.deepEqual(
    order.map((t) => t.id),
    ['fresh', 'winless', 'vet', 'even', 'good']
  );
  // Input order is untouched.
  assert.equal(teams[0].id, 'good');

  const snap = makeWorld();
  assert.equal(getWaiverClaimRank(snap), 3);
  assert.equal(getWaiverClaimRank({ ...snap, userTeamId: 'NOPE' }), null);
});

test('claimWaiverPlayer: rejects missing, unlisted, expired or full-roster claims', () => {
  const waivee = waiverPlayer('waivee');
  const world = makeWorld({ day: 4, entries: [entryFor('waivee', 5)], waivees: [waivee] });

  const ghost = claimWaiverPlayer(world, 'ghost');
  assert.equal(ghost.ok, false);
  assert.match(ghost.error ?? '', /not on waivers/i);

  // No waiver entry for the player.
  const noEntry = claimWaiverPlayer({ ...world, waivers: [] }, 'waivee');
  assert.equal(noEntry.ok, false);
  assert.match(noEntry.error ?? '', /not on waivers/i);

  // Player present with an entry but not flagged on waivers.
  const unflagged = makeWorld({
    day: 1,
    entries: [entryFor('x', 5)],
    waivees: [{ ...waiverPlayer('x'), onWaivers: false }],
  });
  assert.equal(claimWaiverPlayer(unflagged, 'x').ok, false);

  // Window expired on the expiry day itself (day >= expiresGameDay).
  const expired = { ...world, league: { ...world.league, currentGameDay: 5 } };
  const exp = claimWaiverPlayer(expired, 'waivee');
  assert.equal(exp.ok, false);
  assert.match(exp.error ?? '', /expired/i);

  // Roster full at 15.
  const fullWorld = makeWorld({
    day: 4,
    rosterSizes: { USR: MAX_ROSTER_SIZE },
    entries: [entryFor('waivee', 5)],
    waivees: [waiverPlayer('waivee')],
  });
  const full = claimWaiverPlayer(fullWorld, 'waivee');
  assert.equal(full.ok, false);
  assert.match(full.error ?? '', /Roster full/);

  // The team that waived the player cannot claim him back.
  const own = makeWorld({ day: 2, entries: [entryFor('waivee', 5, 'USR')], waivees: [waiverPlayer('waivee')] });
  const ownRes = claimWaiverPlayer(own, 'waivee');
  assert.equal(ownRes.ok, false);
  assert.match(ownRes.error ?? '', /you waived/i);
});

test('claimWaiverPlayer: moves the player to the user at a market deal and clears the wire', () => {
  const waivee = waiverPlayer('waivee', 70);
  const world = makeWorld({ day: 2, entries: [entryFor('waivee', 5)], waivees: [waivee] });
  const before = JSON.stringify(world);

  const res = claimWaiverPlayer(world, 'waivee');
  assert.ok(res.ok && res.data, res.error);
  const after = res.data;
  const claimed = after.players.find((p) => p.id === 'waivee');
  assert.ok(claimed);
  assert.equal(claimed.teamId, 'USR');
  assert.equal(claimed.onWaivers, false);
  assert.equal(claimed.rotationMinutes, 8);
  assert.equal(claimed.contract.yearsRemaining, 2);
  assert.equal(claimed.contract.playerOption, false);
  assert.equal(claimed.contract.annualSalary, estimateFreeAgentSalary(waivee, capScaleFor(CAP)));
  assert.ok(claimed.contract.annualSalary >= MIN_VETERAN_SALARY);

  assert.deepEqual(after.waivers, []);
  assert.equal(after.players.filter((p) => p.teamId === 'USR').length, 10 + 1);

  const top = after.news?.[0];
  assert.ok(top);
  assert.match(top.text, /claim/);
  assert.ok(top.text.includes(`${waivee.firstName} ${waivee.lastName}`));
  assert.match(top.text, /SF/);
  assert.match(top.text, /70 OVR/);
  assert.equal(top.seasonYear, 2026);
  assert.equal(top.gameDay, 2);

  // Input snapshot was not mutated.
  assert.equal(JSON.stringify(world), before);
});

test('claimWaiverPlayer: enforces cap/exception rules and the regular-season phase gate', () => {
  const base = (ovr = 75): LeagueSnapshot =>
    makeWorld({
      day: 1,
      entries: [entryFor('waivee', 5)],
      waivees: [waiverPlayer('waivee', ovr)],
    });
  // User payroll 10 x $17M = $170M: over the first apron ($161M) but under the
  // second apron ($182M), so the MLE/TPE rules (not the hard cap) apply.
  const overCap = (world: LeagueSnapshot): LeagueSnapshot => ({
    ...world,
    players: world.players.map((p) =>
      p.teamId === 'USR'
        ? { ...p, contract: { ...p.contract, annualSalary: 17_000_000 } }
        : p
    ),
  });
  const salary = estimateFreeAgentSalary(waiverPlayer('waivee', 75), capScaleFor(CAP));
  const mle = midLevelExceptionAmount(CAP);
  assert.ok(salary <= mle, `market salary ${salary} vs MLE ${mle}`);

  // No cap room, no TPE, MLE already used -> rejected.
  const noException = overCap(base());
  const usedMleTeams = noException.teams.map((t) =>
    t.id === 'USR' ? { ...t, usedMidLevelException: true, tradeExceptionAmount: 0 } : t
  );
  const blocked = claimWaiverPlayer({ ...noException, teams: usedMleTeams }, 'waivee');
  assert.equal(blocked.ok, false);
  assert.match(blocked.error ?? '', /already used/i);

  // Salary above the MLE with no exception -> rejected.
  const noMle: LeagueSnapshot = {
    ...overCap(base(92)),
    teams: noException.teams.map((t) =>
      t.id === 'USR' ? { ...t, usedMidLevelException: false, tradeExceptionAmount: 0 } : t
    ),
  };
  const tooBig = claimWaiverPlayer(noMle, 'waivee');
  assert.equal(tooBig.ok, false);
  assert.match(tooBig.error ?? '', /cap space|exception/i);

  // A TPE that covers the salary is used and reduced by the salary (MLE stays).
  const tpeTeams = noException.teams.map((t) =>
    t.id === 'USR'
      ? { ...t, usedMidLevelException: false, tradeExceptionAmount: salary + 5_000_000 }
      : t
  );
  const viaTpe = claimWaiverPlayer({ ...noException, teams: tpeTeams }, 'waivee');
  assert.ok(viaTpe.ok && viaTpe.data, viaTpe.error);
  assert.equal(
    viaTpe.data.teams.find((t) => t.id === 'USR')?.tradeExceptionAmount,
    5_000_000
  );
  assert.equal(
    viaTpe.data.teams.find((t) => t.id === 'USR')?.usedMidLevelException ?? false,
    false
  );

  // With no TPE, an unused MLE covers the claim and is consumed.
  const viaMle = claimWaiverPlayer(overCap(base()), 'waivee');
  assert.ok(viaMle.ok && viaMle.data, viaMle.error);
  assert.equal(viaMle.data.teams.find((t) => t.id === 'USR')?.usedMidLevelException, true);

  // Phase gate: no claims in the offseason or during the playoffs.
  const world = base();
  const offseason: OffseasonState = {
    seasonYear: 2026,
    phase: 'freeAgency',
    report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
    expiringPlayerIds: [],
    prospects: [],
    draftOrder: [],
    lottery: [],
    freeAgencyDay: 0,
    freeAgencyDays: 14,
    news: [],
  };
  const offRes = claimWaiverPlayer({ ...world, offseason }, 'waivee');
  assert.equal(offRes.ok, false);
  assert.match(offRes.error ?? '', /regular season/i);
  const playoffs: NonNullable<LeagueSnapshot['playoffs']> = {
    seasonYear: 2026,
    round: 1,
    seeds: {},
    series: [],
    championId: null,
  };
  const poRes = claimWaiverPlayer({ ...world, playoffs }, 'waivee');
  assert.equal(poRes.ok, false);
  assert.match(poRes.error ?? '', /regular season/i);
});

test('processWaiversDay: expired entries clear to free agency; stale entries are dropped', () => {
  // Empty wire: same snapshot object, no news.
  const empty = makeWorld({ day: 1 });
  const noEntries = processWaiversDay(empty);
  assert.equal(noEntries.snapshot, empty);
  assert.deepEqual(noEntries.news, []);

  // Expiry day: player clears waivers and becomes a free agent (no CPU claim).
  const waivee = waiverPlayer('waivee', 72);
  const world = makeWorld({ day: 5, entries: [entryFor('waivee', 5)], waivees: [waivee] });
  const out = processWaiversDay(world);
  const cleared = out.snapshot.players.find((p) => p.id === 'waivee');
  assert.ok(cleared);
  assert.equal(cleared.teamId, null);
  assert.equal(cleared.onWaivers, false);
  assert.deepEqual(cleared.contract, NO_CONTRACT);
  assert.deepEqual(out.snapshot.waivers, []);
  assert.equal(out.news.length, 1);
  assert.ok(out.news[0].includes(`${waivee.firstName} ${waivee.lastName}`));
  assert.match(out.news[0], /clears waivers/);
  assert.match(out.news[0], /free agent/);
  // Input was not mutated.
  assert.equal(world.players.find((p) => p.id === 'waivee')?.onWaivers, true);
  assert.equal(world.waivers?.length, 1);

  // Stale entry: player already moved to a roster -> dropped, no news.
  const moved = {
    ...waiverPlayer('moved', 70),
    teamId: 'MID',
    onWaivers: false,
    contract: { annualSalary: 3_000_000, yearsRemaining: 2, playerOption: false },
  };
  const staleWorld = makeWorld({
    day: 1,
    entries: [entryFor('moved', 5)],
    waivees: [moved],
  });
  const stale = processWaiversDay(staleWorld);
  assert.deepEqual(stale.snapshot.waivers, []);
  assert.deepEqual(stale.news, []);
  assert.equal(stale.snapshot.players.find((p) => p.id === 'moved')?.teamId, 'MID');

  // Stale entry: player missing from the league -> dropped, no news.
  const ghostWorld = makeWorld({ day: 1, entries: [entryFor('ghost', 5)] });
  const ghost = processWaiversDay(ghostWorld);
  assert.deepEqual(ghost.snapshot.waivers, []);
  assert.deepEqual(ghost.news, []);
});

test('processWaiversDay: CPU claims go to the worst team with room, skipping user-owned rosters', () => {
  const waivee = waiverPlayer('waivee', 71);
  // BAD (worst) is held by another GM; MID (next) has roster room and claims.
  const world = makeWorld({
    day: 1,
    owners: { BAD: 'other-gm' },
    entries: [entryFor('waivee', 5)],
    waivees: [waivee],
  });
  const out = processWaiversDay(world);
  const claimed = out.snapshot.players.find((p) => p.id === 'waivee');
  assert.ok(claimed);
  assert.equal(claimed.teamId, 'MID');
  assert.equal(claimed.onWaivers, false);
  assert.equal(claimed.rotationMinutes, 8);
  assert.equal(claimed.contract.yearsRemaining, 2);
  assert.equal(claimed.contract.playerOption, false);
  assert.ok(claimed.contract.annualSalary > 0);
  assert.deepEqual(out.snapshot.waivers, []);
  assert.equal(out.news.length, 1);
  assert.ok(out.news[0].includes('MID City MID Club'));
  assert.match(out.news[0], /claims/);
  assert.ok(out.news[0].includes(`${waivee.firstName} ${waivee.lastName}`));

  // Input was not mutated.
  assert.equal(world.players.find((p) => p.id === 'waivee')?.teamId, null);
  assert.equal(world.waivers?.length, 1);

  // Every CPU team ahead of or behind the user is full -> nobody can claim; entry stays.
  const full = makeWorld({
    day: 1,
    rosterSizes: { BAD: MAX_ROSTER_SIZE, MID: MAX_ROSTER_SIZE, GOOD: MAX_ROSTER_SIZE },
    entries: [entryFor('waivee', 5)],
    waivees: [waiverPlayer('waivee', 71)],
  });
  const fullOut = processWaiversDay(full);
  assert.equal(fullOut.snapshot, full);
  assert.deepEqual(fullOut.news, []);
  assert.equal(fullOut.snapshot.waivers?.length, 1);
  assert.equal(fullOut.snapshot.players.find((p) => p.id === 'waivee')?.teamId, null);
});

test('processWaiversDay: CPU teams behind the user do not claim through the user slot', () => {
  const waivee = waiverPlayer('waivee', 71);
  // Priority: BAD (2-23) < USR (5-20) < MID (10-12) < GOOD (20-5).
  // BAD has a full roster; USR is next, so MID and GOOD must not claim.
  const world = makeWorld({
    day: 1,
    records: { USR: [5, 20], BAD: [2, 23] },
    rosterSizes: { BAD: MAX_ROSTER_SIZE, GOOD: 10, MID: 10 },
    entries: [entryFor('waivee', 5)],
    waivees: [waivee],
  });
  const out = processWaiversDay(world);
  assert.equal(out.snapshot, world, 'no change -> the original snapshot is returned');
  assert.deepEqual(out.news, []);
  assert.equal(out.snapshot.waivers?.length, 1);
  assert.equal(out.snapshot.players.find((p) => p.id === 'waivee')?.teamId, null);
  assert.equal(out.snapshot.players.find((p) => p.id === 'waivee')?.onWaivers, true);
});

test('processWaiversDay: a team claims at most one player per day', () => {
  const a = waiverPlayer('fa-a', 71);
  const b = waiverPlayer('fa-b', 70);
  // Priority: BAD (2-20) < USR (5-20) < MID (10-12) < GOOD (20-5).
  // BAD claims the first entry; it is skipped for the second, and the user
  // slot stops the line before MID.
  const world = makeWorld({
    day: 1,
    records: { USR: [5, 20] },
    rosterSizes: { BAD: 10, MID: 10 },
    entries: [entryFor('fa-a', 5), entryFor('fa-b', 5)],
    waivees: [a, b],
  });
  const out = processWaiversDay(world);
  assert.equal(out.snapshot.players.find((p) => p.id === 'fa-a')?.teamId, 'BAD');
  assert.equal(out.snapshot.players.find((p) => p.id === 'fa-b')?.teamId, null);
  assert.equal(out.snapshot.players.find((p) => p.id === 'fa-b')?.onWaivers, true);
  assert.deepEqual(out.snapshot.waivers, [entryFor('fa-b', 5)]);
  assert.equal(out.news.length, 1);
  assert.match(out.news[0], /claims/);
  assert.ok(out.news[0].includes(`${a.firstName} ${a.lastName}`));
});

test('claimWaiverPlayer: inherits the waived contract and clears former-team dead money', () => {
  const waivee: Player = {
    ...waiverPlayer('waivee', 70),
    contract: { annualSalary: 6_000_000, yearsRemaining: 3, playerOption: false },
  };
  const world = makeWorld({
    day: 1,
    entries: [entryFor('waivee', 5, 'GOOD')],
    waivees: [waivee],
  });
  const withDead: LeagueSnapshot = {
    ...world,
    teams: world.teams.map((t) =>
      t.id === 'GOOD'
        ? {
            ...t,
            deadMoney: [{ playerId: 'waivee', annualSalary: 6_000_000, yearsRemaining: 3 }],
          }
        : t
    ),
  };

  const res = claimWaiverPlayer(withDead, 'waivee');
  assert.ok(res.ok && res.data, res.error);
  const claimed = res.data.players.find((p) => p.id === 'waivee');
  assert.ok(claimed);
  assert.equal(claimed.teamId, 'USR');
  assert.deepEqual(claimed.contract, {
    annualSalary: 6_000_000,
    yearsRemaining: 3,
    playerOption: false,
  });
  assert.deepEqual(res.data.teams.find((t) => t.id === 'GOOD')?.deadMoney, []);
});

test('waivePlayerToWire: adds the wire entry and keeps the contract as dead money', () => {
  const world = makeWorld({ day: 3 });
  const original = world.players.find((p) => p.id === 'USR-0');
  assert.ok(original);
  const before = JSON.stringify(world);

  const res = waivePlayerToWire(world, 'USR-0');
  assert.ok(res.ok && res.data, res.error);
  const out = res.data;
  const waived = out.players.find((p) => p.id === 'USR-0');
  assert.ok(waived);
  assert.equal(waived.teamId, null);
  assert.equal(waived.onWaivers, true);
  assert.deepEqual(waived.contract, original.contract);

  assert.equal(out.waivers?.length, 1);
  assert.equal(out.waivers?.[0].playerId, 'USR-0');
  assert.equal(out.waivers?.[0].formerTeamId, 'USR');
  assert.equal(out.waivers?.[0].waivedGameDay, 3);
  assert.equal(out.waivers?.[0].expiresGameDay, 3 + WAIVER_WINDOW_DAYS);

  const usr = out.teams.find((t) => t.id === 'USR');
  assert.deepEqual(usr?.deadMoney, [
    { playerId: 'USR-0', annualSalary: 3_000_000, yearsRemaining: 2 },
  ]);
  // Payroll with dead money matches the old active payroll (9 active + 1 dead).
  assert.equal(getTeamPayroll('USR', out.players, out.teams), 10 * 3_000_000);
  assert.equal(JSON.stringify(world), before, 'input snapshot is not mutated');
});

test('processWaiversDay: CPU claims must fit the cap or use the TPE/MLE', () => {
  const waivee: Player = {
    ...waiverPlayer('waivee', 71),
    contract: { annualSalary: 5_000_000, yearsRemaining: 2, playerOption: false },
  };
  const base = makeWorld({
    day: 1,
    // MID sits ahead of the user slot; keep it full so only BAD can claim.
    rosterSizes: { MID: MAX_ROSTER_SIZE },
    entries: [entryFor('waivee', 5, 'USR')],
    waivees: [waivee],
  });
  // BAD (first in priority) carries $170M payroll: over the first apron ($161M)
  // but under the second apron ($182M), so the exception rules apply.
  const overCapBad = (patch: Partial<Team>): LeagueSnapshot => ({
    ...base,
    teams: base.teams.map((t) => (t.id === 'BAD' ? { ...t, ...patch } : t)),
    players: base.players.map((p) =>
      p.teamId === 'BAD'
        ? { ...p, contract: { ...p.contract, annualSalary: 17_000_000 } }
        : p
    ),
  });

  // No cap room, no TPE, MLE already used -> nobody claims; entry stays on the wire.
  const blocked = overCapBad({ usedMidLevelException: true, tradeExceptionAmount: 0 });
  const blockedOut = processWaiversDay(blocked);
  assert.equal(blockedOut.snapshot, blocked);
  assert.deepEqual(blockedOut.news, []);
  assert.equal(blockedOut.snapshot.players.find((p) => p.id === 'waivee')?.teamId, null);

  // A covering TPE lets the team claim and is reduced by the cap charge.
  const withTpe = overCapBad({ usedMidLevelException: false, tradeExceptionAmount: 8_000_000 });
  const tpeOut = processWaiversDay(withTpe);
  assert.equal(tpeOut.snapshot.players.find((p) => p.id === 'waivee')?.teamId, 'BAD');
  assert.equal(
    tpeOut.snapshot.teams.find((t) => t.id === 'BAD')?.tradeExceptionAmount,
    3_000_000
  );
  assert.match(tpeOut.news[0], /traded player exception/);

  // Without a TPE, an unused MLE covers the claim and is consumed.
  const withMle = overCapBad({ usedMidLevelException: false, tradeExceptionAmount: 0 });
  const mleOut = processWaiversDay(withMle);
  assert.equal(mleOut.snapshot.players.find((p) => p.id === 'waivee')?.teamId, 'BAD');
  assert.equal(
    mleOut.snapshot.teams.find((t) => t.id === 'BAD')?.usedMidLevelException,
    true
  );
  assert.match(mleOut.news[0], /mid-level exception/);
});

test('processWaiversDay: CPU claims inherit the contract and clear former-team dead money; expiry clears the contract', () => {
  const waivee: Player = {
    ...waiverPlayer('waivee', 71),
    contract: { annualSalary: 4_500_000, yearsRemaining: 3, playerOption: false },
  };
  const world = makeWorld({
    day: 1,
    entries: [entryFor('waivee', 5, 'USR')],
    waivees: [waivee],
  });
  const withDead: LeagueSnapshot = {
    ...world,
    teams: world.teams.map((t) =>
      t.id === 'USR'
        ? {
            ...t,
            deadMoney: [{ playerId: 'waivee', annualSalary: 4_500_000, yearsRemaining: 3 }],
          }
        : t
    ),
  };
  const out = processWaiversDay(withDead);
  const claimed = out.snapshot.players.find((p) => p.id === 'waivee');
  assert.ok(claimed);
  assert.equal(claimed.teamId, 'BAD', 'the worst team claims');
  assert.deepEqual(claimed.contract, {
    annualSalary: 4_500_000,
    yearsRemaining: 3,
    playerOption: false,
  });
  assert.deepEqual(out.snapshot.teams.find((t) => t.id === 'USR')?.deadMoney, []);

  // Expiry turns a real contract into a free-agent deal (NO_CONTRACT).
  const expiring: Player = {
    ...waiverPlayer('exp', 72),
    contract: { annualSalary: 4_500_000, yearsRemaining: 2, playerOption: false },
  };
  const expWorld = makeWorld({
    day: 5,
    entries: [entryFor('exp', 5, 'USR')],
    waivees: [expiring],
  });
  const expOut = processWaiversDay(expWorld);
  const cleared = expOut.snapshot.players.find((p) => p.id === 'exp');
  assert.ok(cleared);
  assert.equal(cleared.teamId, null);
  assert.equal(cleared.onWaivers, false);
  assert.deepEqual(cleared.contract, NO_CONTRACT);
});

test('waivePlayerToWire: offseason waive clears the player at once and frees a roster spot', () => {
  const world = makeWorld({ day: 3, rosterSizes: { USR: 16 } });
  const inOffseason = { ...world, offseason: {} as OffseasonState };
  assert.match(validateUserRosterForSeason(inOffseason) ?? '', /Waive 1/);

  const res = waivePlayerToWire(inOffseason, 'USR-0');
  assert.ok(res.ok && res.data, res.error);
  const out = res.data;
  const waived = out.players.find((p) => p.id === 'USR-0');
  assert.ok(waived);
  assert.equal(waived.teamId, null);
  assert.equal(waived.lastTeamId, 'USR');
  assert.equal(waived.onWaivers, false);
  assert.deepEqual(waived.contract, NO_CONTRACT);
  // No waiver entry outside the regular season.
  assert.equal(out.waivers?.length ?? 0, 0);
  // Dead money stays on the team cap for the remaining seasons.
  const usr = out.teams.find((t) => t.id === 'USR');
  assert.deepEqual(usr?.deadMoney, [
    { playerId: 'USR-0', annualSalary: 3_000_000, yearsRemaining: 2 },
  ]);
  assert.equal(getTeamPayroll('USR', out.players, out.teams), 15 * 3_000_000 + 3_000_000);
  // The standard roster drops to 15 and the season can start.
  assert.equal(out.players.filter((p) => p.teamId === 'USR').length, 15);
  assert.equal(validateUserRosterForSeason(out), null);
});

test('waivePlayerToWire: playoffs waive clears the player at once and keeps other waiver entries', () => {
  const world = makeWorld({ day: 3, entries: [entryFor('other', 5)] });
  const inPlayoffs = {
    ...world,
    playoffs: { seasonYear: 2026, round: 1 as const, seeds: {}, series: [], championId: null },
  };
  const res = waivePlayerToWire(inPlayoffs, 'USR-0');
  assert.ok(res.ok && res.data, res.error);
  const out = res.data;
  const waived = out.players.find((p) => p.id === 'USR-0');
  assert.ok(waived);
  assert.equal(waived.teamId, null);
  assert.equal(waived.onWaivers, false);
  assert.deepEqual(waived.contract, NO_CONTRACT);
  assert.equal(out.waivers?.length, 1);
  assert.equal(out.waivers?.[0].playerId, 'other');
  const usr = out.teams.find((t) => t.id === 'USR');
  assert.deepEqual(usr?.deadMoney, [
    { playerId: 'USR-0', annualSalary: 3_000_000, yearsRemaining: 2 },
  ]);
});

function waivedTwoWay(id: string): Player {
  return {
    ...makePlayer({ id, teamId: null, pos: 'SG', ovr: 71, age: 21, salaryM: 0, years: 0 }),
    onWaivers: true,
    contract: { annualSalary: 1_000_000, yearsRemaining: 1, playerOption: false, twoWay: true },
  };
}

function rosterTwoWay(id: string, teamId: string): Player {
  return {
    ...makePlayer({ id, teamId, pos: 'SG', ovr: 68, age: 21, salaryM: 1, years: 1 }),
    rotationMinutes: 0,
    contract: { annualSalary: 1_000_000, yearsRemaining: 1, playerOption: false, twoWay: true },
  };
}

test('processWaiversDay: a two-way waiver claim respects the two-way slots', () => {
  // BAD and MID both already carry two two-way players -> neither can claim.
  const full = makeWorld({
    day: 1,
    entries: [entryFor('tw', 5)],
    waivees: [
      waivedTwoWay('tw'),
      rosterTwoWay('bad-tw1', 'BAD'),
      rosterTwoWay('bad-tw2', 'BAD'),
      rosterTwoWay('mid-tw1', 'MID'),
      rosterTwoWay('mid-tw2', 'MID'),
    ],
  });
  const blocked = processWaiversDay(full);
  assert.equal(blocked.snapshot.players.find((p) => p.id === 'tw')?.teamId, null);
  assert.equal(blocked.snapshot.waivers?.length, 1);

  // MID has one open two-way slot -> MID claims and keeps the two-way deal.
  const room = makeWorld({
    day: 1,
    entries: [entryFor('tw2', 5)],
    waivees: [
      waivedTwoWay('tw2'),
      rosterTwoWay('bad-tw1', 'BAD'),
      rosterTwoWay('bad-tw2', 'BAD'),
      rosterTwoWay('mid-tw1', 'MID'),
    ],
  });
  const out = processWaiversDay(room);
  const claimed = out.snapshot.players.find((p) => p.id === 'tw2');
  assert.ok(claimed);
  assert.equal(claimed.teamId, 'MID');
  assert.equal(claimed.contract.twoWay, true);
  assert.equal(
    out.snapshot.players.filter((p) => p.teamId === 'MID' && p.contract.twoWay).length,
    2
  );
});

test('claimWaiverPlayer: a user with two two-way players cannot claim another two-way player', () => {
  const world = makeWorld({
    day: 1,
    entries: [entryFor('tw', 5)],
    waivees: [
      waivedTwoWay('tw'),
      rosterTwoWay('usr-tw1', 'USR'),
      rosterTwoWay('usr-tw2', 'USR'),
    ],
  });
  const res = claimWaiverPlayer(world, 'tw');
  assert.equal(res.ok, false);
  assert.equal(res.error, 'Two-way slots full (2 max).');
});

test('processWaiversDay: a CPU claim respects the 240-minute rotation budget', () => {
  const waivee = waiverPlayer('waivee', 71);
  const world = makeWorld({
    day: 1,
    owners: { BAD: 'other-gm' },
    entries: [entryFor('waivee', 5)],
    waivees: [waivee],
  });
  const fullRotation = world.players.map((p) =>
    p.teamId === 'MID' ? { ...p, rotationMinutes: 24 } : p
  );
  const out = processWaiversDay({ ...world, players: fullRotation });
  const claimed = out.snapshot.players.find((p) => p.id === 'waivee');
  assert.ok(claimed);
  assert.equal(claimed.teamId, 'MID');
  assert.equal(claimed.rotationMinutes, 0, 'a full rotation gives the claim 0 minutes');
  assert.equal(teamRotationMinutes(out.snapshot.players, 'MID'), 240);
});
