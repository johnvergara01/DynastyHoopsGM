/// <reference types="node" />
/**
 * No-trade clause: consent model (destination quality vs tolerance), the
 * 8% negotiation premium, trade vetoes, and contract preservation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  cpuWantsNoTradeClause,
  evaluateNoTradeConsent,
  NTC_SALARY_PREMIUM,
  ntcAdjustedSalary,
} from '../src/engine/noTradeClause';
import {
  capScaleFor,
  extendPlayerContract,
  getExtensionAsk,
  maxSalaryFor,
  validateTrade,
} from '../src/engine/gmActions';
import { resignPlayer } from '../src/engine/offseason';
import { submitFreeAgentOffer } from '../src/engine/freeAgency';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';
import type { LeagueSnapshot, OffseasonState, Player, Team } from '../src/engine/types';

const CAP = 140_000_000;

/** 9-player roster of uniform quality so teamQuality is driven by record + top-8. */
function roster(teamId: string, ovr: number, prefix: string): Player[] {
  return Array.from({ length: 9 }, (_, i) =>
    makePlayer({ id: `${prefix}${i}`, teamId, ovr, salaryM: 8, years: 3 })
  );
}

const strongTeam = () => makeTeam('strong', { wins: 55, losses: 27, city: 'Title', name: 'Contenders' });
const midTeam = () => makeTeam('mid', { wins: 40, losses: 42, city: 'Middle', name: 'Average' });
const weakTeam = () => makeTeam('weak', { wins: 18, losses: 64, city: 'Rebuild', name: 'Pretenders' });

function world(): { teams: Team[]; players: Player[] } {
  const teams = [strongTeam(), midTeam(), weakTeam()];
  const players = [
    ...roster('strong', 80, 's'),
    ...roster('mid', 74, 'm'),
    ...roster('weak', 66, 'w'),
  ];
  return { teams, players };
}

const withNTC = (p: Player): Player => ({
  ...p,
  contract: { ...p.contract, noTrade: true },
});

test('ntcAdjustedSalary applies the 8% premium rounded to $100K', () => {
  assert.equal(ntcAdjustedSalary(10_000_000), 10_800_000);
  assert.equal(ntcAdjustedSalary(10_050_000), Math.round((10_050_000 * NTC_SALARY_PREMIUM) / 100_000) * 100_000);
});

test('evaluateNoTradeConsent: no clause means no consent object', () => {
  const { teams, players } = world();
  const p = players[0];
  assert.equal(evaluateNoTradeConsent(p, 'strong', 'weak', teams, players), null);
});

test('evaluateNoTradeConsent: star vetoes a move to a much worse team, approves an upgrade', () => {
  const { teams, players } = world();
  // 88-OVR star on the strong team with a no-trade clause.
  const star = withNTC({ ...players[0], ratings: { ...players[0].ratings, overall: 88 } });
  const pool = players.map((p) => (p.id === star.id ? star : p));

  const veto = evaluateNoTradeConsent(star, 'strong', 'weak', teams, pool);
  assert.ok(veto);
  assert.equal(veto.approved, false);
  assert.match(veto.reason, /veto/i);

  const approve = evaluateNoTradeConsent(star, 'weak', 'strong', teams, pool);
  assert.ok(approve);
  assert.equal(approve.approved, true);
});

test('evaluateNoTradeConsent: stars are pickier than reserves', () => {
  const { teams, players } = world();
  // Strong -> mid is a modest downgrade (~0.16 quality delta).
  const star = withNTC({ ...players[0], ratings: { ...players[0].ratings, overall: 88 } });
  const reserve = withNTC({
    ...players[1],
    rotationMinutes: 12,
    ratings: { ...players[1].ratings, overall: 70 },
  });
  const pool = players.map((p) =>
    p.id === star.id ? star : p.id === reserve.id ? reserve : p
  );

  const starCall = evaluateNoTradeConsent(star, 'strong', 'mid', teams, pool);
  const reserveCall = evaluateNoTradeConsent(reserve, 'strong', 'mid', teams, pool);
  assert.ok(starCall && reserveCall);
  assert.equal(starCall.approved, false);
  assert.equal(reserveCall.approved, true);
});

test('validateTrade: vetoes a trade the NTC player would reject', () => {
  const { teams, players } = world();
  const star = withNTC({ ...players[0], ratings: { ...players[0].ratings, overall: 88 } });
  const pool = players.map((p) => (p.id === star.id ? star : p));
  const weakPlayer = pool.find((p) => p.teamId === 'weak')!;

  const err = validateTrade(
    'strong',
    'weak',
    [star.id],
    [weakPlayer.id],
    pool,
    teams,
    [],
    [],
    [],
    CAP
  );
  assert.ok(err);
  assert.match(err, /veto/i);
});

test('validateTrade: NTC player approving the destination does not block the trade', () => {
  const { teams, players } = world();
  // Same star, but now on the weak team moving to the strong team.
  const star = withNTC({
    ...players.find((p) => p.teamId === 'weak')!,
    ratings: { ...players.find((p) => p.teamId === 'weak')!.ratings, overall: 88 },
  });
  const pool = players.map((p) => (p.id === star.id ? star : p));
  const strongPlayer = pool.find((p) => p.teamId === 'strong')!;

  const err = validateTrade(
    'weak',
    'strong',
    [star.id],
    [strongPlayer.id],
    pool,
    teams,
    [],
    [],
    [],
    CAP
  );
  assert.equal(err, null);
});

test('extendPlayerContract: NTC demands the premium and stamps the clause', () => {
  const { teams } = world();
  const p = makePlayer({ id: 'ext', teamId: 'strong', ovr: 86, salaryM: 12, years: 2 });
  const players = [...roster('strong', 80, 's').filter((x) => x.id !== 'ext'), p];
  const capScale = capScaleFor(CAP);
  const ask = getExtensionAsk(p, capScale, 2);
  const premium = ntcAdjustedSalary(ask);

  // Base ask without the clause works.
  const plain = extendPlayerContract(p.id, 'strong', players, CAP, teams, {
    years: 2,
    salary: ask,
  });
  assert.equal(plain.ok, true);

  // Same salary with a no-trade clause is rejected.
  const cheap = extendPlayerContract(p.id, 'strong', players, CAP, teams, {
    years: 2,
    salary: ask,
    noTrade: true,
  });
  assert.equal(cheap.ok, false);
  assert.match(cheap.error ?? '', /wants at least/);

  // The premium clears and the clause lands on the new deal.
  const full = extendPlayerContract(p.id, 'strong', players, CAP, teams, {
    years: 2,
    salary: premium,
    noTrade: true,
  });
  assert.equal(full.ok, true);
  const signed = full.data!.find((x) => x.id === p.id)!;
  assert.equal(signed.contract.noTrade, true);
  assert.equal(signed.contract.annualSalary, 12_000_000);
  assert.equal(
    signed.contract.salaryByYear?.[signed.contract.yearsRemaining - 1],
    premium
  );
});

test('extendPlayerContract: NTC premium is capped at the maximum salary', () => {
  const { teams } = world();
  const p = makePlayer({ id: 'maxext', teamId: 'strong', ovr: 94, age: 25, salaryM: 30, years: 2 });
  const players = [...roster('strong', 80, 's').filter((x) => x.id !== 'maxext'), p];
  const capScale = capScaleFor(CAP);
  const max = maxSalaryFor(CAP);
  const ask = getExtensionAsk(p, capScale, 2);
  assert.ok(ask <= max, `${ask} vs ${max}`);
  assert.ok(ntcAdjustedSalary(ask) > max, 'the NTC premium would exceed the max');

  const full = extendPlayerContract(p.id, 'strong', players, CAP, teams, {
    years: 2,
    salary: max,
    noTrade: true,
  });
  assert.equal(full.ok, true, full.error);
  const signed = full.data!.find((x) => x.id === p.id)!;
  assert.equal(signed.contract.annualSalary, 30_000_000);
  assert.equal(signed.contract.salaryByYear?.[signed.contract.yearsRemaining - 1], max);
  assert.equal(signed.contract.noTrade, true);
});

function resignSnapshot(player: Player): LeagueSnapshot {
  const team = makeTeam('user', { wins: 30, losses: 52 });
  const off: OffseasonState = {
    seasonYear: 2026,
    phase: 'resign',
    report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
    expiringPlayerIds: [player.id],
    prospects: [],
    draftOrder: [],
    lottery: [],
    freeAgencyDay: 0,
    freeAgencyDays: 5,
    news: [],
  };
  return makeSnapshotShell([team], [player], {
    userTeamId: team.id,
    offseason: off,
  });
}

test('resignPlayer: NTC premium is enforced and the clause is stamped', () => {
  const p = makePlayer({ id: 'rs', teamId: 'user', ovr: 84, salaryM: 15, years: 1 });
  const snap = resignSnapshot(p);

  // A plain re-sign at his ask reveals the base price.
  const base = resignPlayer(snap, p.id, 2);
  assert.equal(base.ok, true);
  const baseAsk = base.data!.players.find((x) => x.id === p.id)!.contract.annualSalary;
  const premium = ntcAdjustedSalary(baseAsk);

  // Base ask + NTC is rejected; the premium is accepted with the clause.
  const cheap = resignPlayer(snap, p.id, 2, baseAsk, true);
  assert.equal(cheap.ok, false);
  const full = resignPlayer(snap, p.id, 2, premium, true);
  assert.equal(full.ok, true);
  const signed = full.data!.players.find((x) => x.id === p.id)!;
  assert.equal(signed.contract.noTrade, true);
  assert.equal(signed.contract.annualSalary, premium);

  // Without the flag the base ask still works and no clause is stamped.
  const plain = resignPlayer(snap, p.id, 2, baseAsk, false);
  assert.equal(plain.ok, true);
  const plainSigned = plain.data!.players.find((x) => x.id === p.id)!;
  assert.equal(plainSigned.contract.noTrade, undefined);
});

test('resignPlayer: NTC ask is capped at the maximum salary', () => {
  const p = makePlayer({ id: 'rsmax', teamId: 'user', ovr: 94, age: 25, salaryM: 30, years: 1 });
  const snap = resignSnapshot(p);
  const max = maxSalaryFor(CAP);
  const base = resignPlayer(snap, p.id, 2);
  assert.equal(base.ok, true, base.error);
  const baseAsk = base.data!.players.find((x) => x.id === p.id)!.contract.annualSalary;
  assert.ok(baseAsk <= max, `${baseAsk} vs ${max}`);
  assert.ok(ntcAdjustedSalary(baseAsk) > max, 'the NTC premium would exceed the max');

  // Offering the max with an NTC is accepted (the ask is capped at the max).
  const full = resignPlayer(snap, p.id, 2, max, true);
  assert.equal(full.ok, true, full.error);
  const signed = full.data!.players.find((x) => x.id === p.id)!;
  assert.equal(signed.contract.annualSalary, max);
  assert.equal(signed.contract.noTrade, true);

  // Without an explicit offer the automatic NTC deal also stays at the max.
  const auto = resignPlayer(snap, p.id, 2, undefined, true);
  assert.equal(auto.ok, true, auto.error);
  const autoSigned = auto.data!.players.find((x) => x.id === p.id)!;
  assert.ok(autoSigned.contract.annualSalary <= max, `${autoSigned.contract.annualSalary}`);
});

test('submitFreeAgentOffer: stores the no-trade flag on the offer', () => {
  const team = makeTeam('user', { wins: 30, losses: 52 });
  const fa: Player = {
    ...makePlayer({ id: 'fa', teamId: null, ovr: 80 }),
    contract: { annualSalary: 0, yearsRemaining: 0, playerOption: false },
  };
  const off: OffseasonState = {
    seasonYear: 2026,
    phase: 'freeAgency',
    report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
    expiringPlayerIds: [],
    prospects: [],
    draftOrder: [],
    lottery: [],
    freeAgencyDay: 0,
    freeAgencyDays: 5,
    news: [],
    userOffers: [],
  };
  const snap = makeSnapshotShell([team], [fa], {
    userTeamId: team.id,
    offseason: off,
  });
  const res = submitFreeAgentOffer(snap, 'fa', 12_000_000, 3, { noTrade: true });
  assert.equal(res.ok, true);
  const offer = res.data!.offseason!.userOffers![0];
  assert.equal(offer.noTrade, true);
  assert.equal(offer.salary, 12_000_000);
});

test('cpuWantsNoTradeClause: deterministic and limited to stars on big deals', () => {
  const star = makePlayer({ id: 'cpu-star', teamId: 't', ovr: 90, age: 28, salaryM: 30, years: 4 });
  const scrub = makePlayer({ id: 'cpu-scrub', teamId: 't', ovr: 74, age: 28, salaryM: 5, years: 4 });
  const oldStar = makePlayer({ id: 'cpu-vet', teamId: 't', ovr: 90, age: 35, salaryM: 30, years: 4 });

  const results = [0, 1, 2, 3, 4].map((y) =>
    cpuWantsNoTradeClause(star, star.contract, CAP, 2026 + y)
  );
  // Deterministic per (player, season).
  assert.deepEqual(
    results,
    [0, 1, 2, 3, 4].map((y) => cpuWantsNoTradeClause(star, star.contract, CAP, 2026 + y))
  );
  // Ineligible players never get one.
  assert.equal(cpuWantsNoTradeClause(scrub, scrub.contract, CAP, 2026), false);
  assert.equal(cpuWantsNoTradeClause(oldStar, oldStar.contract, CAP, 2026), false);
  // At least one of five seasons grants it to an eligible star.
  assert.ok(results.some(Boolean));
});

test('executeTrade: NTC veto blocks the deal end-to-end', async () => {
  const { executeTrade } = await import('../src/engine/gmActions');
  const { teams, players } = world();
  const star = withNTC({ ...players[0], ratings: { ...players[0].ratings, overall: 88 } });
  const pool = players.map((p) => (p.id === star.id ? star : p));
  const weakPlayer = pool.find((p) => p.teamId === 'weak')!;

  const res = executeTrade(
    'strong',
    'weak',
    [star.id],
    [weakPlayer.id],
    pool,
    teams,
    [],
    [],
    [],
    2026,
    CAP
  );
  assert.equal(res.ok, false);
  assert.match(res.error ?? '', /veto/i);
});
