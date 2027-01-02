/// <reference types="node" />
/**
 * Engine tests for the cap/roster/contract actions in src/engine/gmActions.ts:
 *  - cap math (salary floor, mid-level exception, cap scaling, payroll, market salary)
 *  - signFreeAgent (validation, apron, MLE, TPE, offerSalary override, contract years)
 *  - waivePlayer (minimum roster, contract clearing, starter replacement)
 *  - getExtensionOffer / extendPlayerContract (length, 5-year cap, apron, eligibility, horizon cap)
 *  - updatePlayerMinutes clamp, toggleStarter
 *  - getContractAsk length premium and contract-length preferences (career horizon)
 *  - over-36 rule (buildContract / cap hit / payroll / signing / waivers)
 *  - retirement helpers: shouldRetire / retirementChance / shouldPlayerRetire / career horizon
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BASE_SALARY_CAP,
  MAX_ROSTER_SIZE,
  apronTierLabel,
  getApronTier,
  secondApronLine,
  MID_LEVEL_EXCEPTION_RATIO,
  MAX_SALARY,
  MIN_ROSTER_SIZE,
  MIN_SALARY,
  MIN_VETERAN_SALARY,
  SALARY_FLOOR_RATIO,
  VETERAN_MINIMUM_YEARS,
  advanceContractAtSeasonEnd,
  buildContract,
  capScaleFor,
  estimateFreeAgentSalary,
  extendPlayerContract,
  firstYearCapHit,
  getCareerHorizonYears,
  getContractAsk,
  getContractCapHit,
  getContractLengthPreference,
  getExtensionAsk,
  getExtensionMaxYearsToAdd,
  getExtensionOffer,
  getSalaryFloor,
  getTeamPayroll,
  getYearsInLeague,
  maxAgeForOverall,
  midLevelExceptionAmount,
  rolloverContractToNextSeason,
  startSeasonContract,
  minimumSalaryFor,
  minOverallForAge,
  retirementChance,
  shouldPlayerRetire,
  shouldRetire,
  signFreeAgent,
  toggleStarter,
  updatePlayerMinutes,
  waivePlayer,
} from '../src/engine/gmActions';
import {
  generateBellCurveLeague,
  rookieSalary,
  rookieScalePickForOverall,
} from '../src/engine/generateLeague';
import type { Player, Position, Team } from '../src/engine/types';
import { makePlayer, makeTeam, withSeededRandom } from './helpers';

const CAP = 140_000_000;
const NO_CONTRACT = { annualSalary: 0, yearsRemaining: 0, playerOption: false };
const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];

function makeRoster(
  teamId: string,
  count: number,
  opts: { ovr?: number; salaryM?: number; years?: number; age?: number; prefix?: string } = {}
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

function freeAgent(id: string, ovr: number, age = 27): Player {
  return makePlayer({ id, teamId: null, pos: 'SF', ovr, age, salaryM: 0, years: 0 });
}

// ---------------------------------------------------------------------------
// Cap math
// ---------------------------------------------------------------------------

test('cap math: salary floor, mid-level exception, cap scaling, payroll and market salary', () => {
  assert.equal(BASE_SALARY_CAP, 140_000_000);
  assert.equal(getSalaryFloor(CAP), Math.round(CAP * SALARY_FLOOR_RATIO));
  assert.equal(getSalaryFloor(CAP), 126_000_000);
  assert.ok(getSalaryFloor(200_000_000) > getSalaryFloor(CAP));
  assert.equal(midLevelExceptionAmount(CAP), Math.round(CAP * MID_LEVEL_EXCEPTION_RATIO));
  assert.equal(midLevelExceptionAmount(CAP), 12_600_000);
  assert.equal(capScaleFor(CAP), 1);
  assert.equal(capScaleFor(CAP * 2), 2);

  const players = [
    ...makeRoster('AA', 3, { salaryM: 10 }),
    ...makeRoster('BB', 2, { salaryM: 4 }),
  ];
  assert.equal(getTeamPayroll('AA', players), 30_000_000);
  assert.equal(getTeamPayroll('BB', players), 8_000_000);
  assert.equal(getTeamPayroll('NOPE', players), 0);
  // Dead money (waived contracts) counts against the cap when teams are passed.
  const withDeadMoney: Team[] = [
    {
      ...makeTeam('AA'),
      deadMoney: [{ playerId: 'x', annualSalary: 4_000_000, yearsRemaining: 1 }],
    },
  ];
  assert.equal(getTeamPayroll('AA', players, withDeadMoney), 34_000_000);
  assert.equal(getTeamPayroll('BB', players, withDeadMoney), 8_000_000);

  // Market salary: veteran minimum at the low end, rounds to $100K, rises with
  // OVR and with the cap, and pays for young upside.
  const low = makePlayer({ id: 'low', teamId: null, ovr: 62, pot: 62, age: 30, salaryM: 0, years: 0 });
  assert.equal(estimateFreeAgentSalary(low), MIN_VETERAN_SALARY);
  const mid = makePlayer({ id: 'mid', teamId: null, ovr: 76, pot: 76, age: 30, salaryM: 0, years: 0 });
  const high = makePlayer({ id: 'high', teamId: null, ovr: 88, pot: 88, age: 30, salaryM: 0, years: 0 });
  const midSalary = estimateFreeAgentSalary(mid);
  const highSalary = estimateFreeAgentSalary(high);
  assert.ok(midSalary > MIN_VETERAN_SALARY);
  assert.ok(highSalary > midSalary);
  assert.equal(midSalary % 100_000, 0);
  assert.ok(estimateFreeAgentSalary(high, capScaleFor(CAP * 1.5)) > highSalary);

  const youngFlat = makePlayer({ id: 'y1', teamId: null, ovr: 75, pot: 75, age: 22, salaryM: 0, years: 0 });
  const youngUpside = makePlayer({ id: 'y2', teamId: null, ovr: 75, pot: 90, age: 22, salaryM: 0, years: 0 });
  assert.ok(estimateFreeAgentSalary(youngUpside) > estimateFreeAgentSalary(youngFlat));
});

test('minimum salary: $1M for players under 3 years in the league, veteran minimum $2.1M at 3+ years', () => {
  const youngMin = makePlayer({ id: 'young-min', teamId: null, pos: 'SG', ovr: 64, age: 21, salaryM: 0, years: 0, yearsPro: 2 });
  const veteranMin = makePlayer({ id: 'vet-min', teamId: null, pos: 'SG', ovr: 64, age: 23, salaryM: 0, years: 0, yearsPro: 3 });
  assert.equal(minimumSalaryFor(youngMin), MIN_SALARY);
  assert.equal(minimumSalaryFor(veteranMin), MIN_VETERAN_SALARY);
  assert.equal(estimateFreeAgentSalary(youngMin), MIN_SALARY);
  assert.equal(estimateFreeAgentSalary(veteranMin), MIN_VETERAN_SALARY);
  assert.equal(getContractAsk(youngMin), MIN_SALARY);
  assert.equal(getContractAsk(veteranMin), MIN_VETERAN_SALARY);

  // 12 players x $15M = $180M: over 115% of the $140M cap ($161M), under the 130% apron.
  const roster = makeRoster('AA', 12, { salaryM: 15 });
  const teams = [makeTeam('AA')];
  const pool = [...roster, youngMin, veteranMin];

  // Each player's own minimum deal fits over the apron without an exception.
  const signedYoung = signFreeAgent('young-min', 'AA', pool, teams, CAP);
  assert.ok(signedYoung.ok && signedYoung.data, signedYoung.error);
  assert.equal(signedYoung.data.players.find((p) => p.id === 'young-min')?.contract.annualSalary, MIN_SALARY);
  const signedVet = signFreeAgent('vet-min', 'AA', pool, teams, CAP);
  assert.ok(signedVet.ok && signedVet.data, signedVet.error);
  assert.equal(signedVet.data.players.find((p) => p.id === 'vet-min')?.contract.annualSalary, MIN_VETERAN_SALARY);

  // A veteran cannot be signed below the $2.1M veteran minimum.
  const lowVet = signFreeAgent('vet-min', 'AA', pool, teams, CAP, 2, false, MIN_SALARY);
  assert.equal(lowVet.ok, false);
  assert.match(lowVet.error ?? '', /veteran minimum \(\$2\.1M\/yr\)/);
  // Nobody can be signed below the $1M minimum.
  const lowYoung = signFreeAgent('young-min', 'AA', pool, teams, CAP, 2, false, 500_000);
  assert.equal(lowYoung.ok, false);
  assert.match(lowYoung.error ?? '', /minimum \(\$1\.0M\/yr\)/);
  // Above a non-veteran's minimum is not a minimum deal: over the apron it needs cap room.
  const overMinYoung = signFreeAgent('young-min', 'AA', pool, teams, CAP, 2, false, MIN_VETERAN_SALARY);
  assert.equal(overMinYoung.ok, false);
  assert.match(overMinYoung.error ?? '', /cap space/i);
});

test('generated league contracts: young players get the rookie scale or half their market ask, low-rated veterans get the $2.1M veteran minimum', () => {
  const { teams, players } = withSeededRandom(424242, () => generateBellCurveLeague(30, 15, 50));
  assert.equal(teams.length, 30);
  let young = 0;
  let youngAboveMinimum = 0;
  let vetMinimum = 0;
  for (const p of players) {
    const salary = p.contract.annualSalary;
    if (getYearsInLeague(p) < VETERAN_MINIMUM_YEARS) {
      young += 1;
      // Rookie-scale years: the draft-slot scale (from overall) sets the floor
      // and the player earns at least half his market ask, which credits young
      // upside so high-ceiling prospects are not all parked on the $1M minimum.
      const scale = rookieSalary(rookieScalePickForOverall(p.ratings.overall));
      const halfAsk = Math.round((0.5 * estimateFreeAgentSalary(p, 1)) / 100_000) * 100_000;
      // The generated salary-floor top-up can raise a deal above the rookie
      // floor/half-ask on below-floor teams, so this is a lower bound only.
      assert.ok(
        salary >= Math.max(scale, halfAsk),
        `${p.id} young salary ${salary} below ${Math.max(scale, halfAsk)}`
      );
      assert.ok(
        salary >= MIN_SALARY && salary <= MAX_SALARY,
        `${p.id} young salary ${salary} out of range`
      );
      if (salary > MIN_SALARY) youngAboveMinimum += 1;
    } else {
      assert.ok(salary >= MIN_VETERAN_SALARY, `${p.id} veteran salary ${salary} below veteran minimum`);
      if (p.ratings.overall <= 72) {
        // The floor top-up can lift a minimum deal on a below-floor team.
        assert.ok(salary >= MIN_VETERAN_SALARY, `${p.id} low-rated veteran salary ${salary}`);
        vetMinimum += 1;
      }
      if (p.ratings.overall >= 86) {
        // Stars all get max or close-to-max contracts: $38M at 86 up to $44M at 90+.
        assert.ok(salary >= 38_000_000 && salary <= MAX_SALARY, `${p.id} star salary ${salary}`);
      }
    }
  }
  assert.ok(young > 0 && youngAboveMinimum > 0, `young ${young}, above minimum ${youngAboveMinimum}`);
  assert.ok(vetMinimum > 0, 'some older players get the veteran minimum');
});

test('generated league age curve: high overalls sit in prime and veteran years, very few young standouts', () => {
  const { players } = withSeededRandom(424242, () => generateBellCurveLeague(30, 15, 50));
  const roster = players.filter((p) => p.teamId !== null);
  const avgOvr = (list: Player[]) =>
    list.reduce((s, p) => s + p.ratings.overall, 0) / Math.max(1, list.length);
  const young = roster.filter((p) => p.age <= 23);
  const prime = roster.filter((p) => p.age >= 26 && p.age <= 31);
  const vets = roster.filter((p) => p.age >= 32);
  // Young players start below their prime: age 23 or lower averages several
  // points under the 26-31 prime group.
  assert.ok(
    avgOvr(young) <= avgOvr(prime) - 4,
    `young ${avgOvr(young).toFixed(1)} vs prime ${avgOvr(prime).toFixed(1)}`
  );
  // Very few young standouts: no 85+ player aged 23 or lower, and at most a
  // handful at 80+.
  assert.equal(young.filter((p) => p.ratings.overall >= 85).length, 0, 'no 85+ young players');
  const young80 = young.filter((p) => p.ratings.overall >= 80).length;
  assert.ok(young80 <= 6, `young 80+ count ${young80}`);
  // Almost all 80+ players are in prime or veteran years (25-34).
  const stars = roster.filter((p) => p.ratings.overall >= 80);
  const starsPrimeVet = stars.filter((p) => p.age >= 25 && p.age <= 34).length;
  assert.ok(starsPrimeVet / stars.length >= 0.85, `${starsPrimeVet}/${stars.length} in 25-34`);
  // Veteran stars still exist, and young players keep high ceilings.
  assert.ok(vets.some((p) => p.ratings.overall >= 85), 'expected a veteran star');
  const youngGap =
    young.reduce((s, p) => s + (p.ratings.potential - p.ratings.overall), 0) / young.length;
  assert.ok(youngGap >= 8, `young potential gap ${youngGap.toFixed(1)}`);
});

test('generated league always has at least one MVP-caliber (97+ OVR) player', () => {
  for (const seed of [1, 2, 3, 4, 5, 9, 11, 17, 23, 42]) {
    const { players } = withSeededRandom(seed, () => generateBellCurveLeague(30, 14, 50));
    const mvpCaliber = players.filter((p) => p.ratings.overall >= 97);
    assert.ok(mvpCaliber.length >= 1, `seed ${seed}: no 97+ player`);
    for (const p of mvpCaliber) {
      assert.ok(p.ratings.potential >= p.ratings.overall, `${p.id} potential below overall`);
      assert.ok(p.age <= 31, `${p.id} MVP-caliber player age ${p.age}`);
    }
  }
});

test('star salaries: 86+ OVR all get max or close-to-max contracts', () => {
  const star = (ovr: number) =>
    makePlayer({ id: `star-${ovr}`, teamId: null, pos: 'SF', ovr, pot: ovr, age: 27, salaryM: 0, years: 0 });
  assert.ok(estimateFreeAgentSalary(star(85)) < 25_000_000);
  const asks = [86, 87, 88, 89, 90, 92, 95, 99].map((o) => estimateFreeAgentSalary(star(o)));
  for (const ask of asks) assert.ok(ask >= 38_000_000 && ask <= MAX_SALARY, `star ask ${ask}`);
  assert.equal(estimateFreeAgentSalary(star(90)), MAX_SALARY);
  assert.equal(estimateFreeAgentSalary(star(92)), MAX_SALARY);
  assert.equal(estimateFreeAgentSalary(star(95)), MAX_SALARY);
  // The max scales with the cap; no ask can go above it.
  assert.equal(estimateFreeAgentSalary(star(99), capScaleFor(CAP * 1.5)), MAX_SALARY * 1.5);
});

// ---------------------------------------------------------------------------
// signFreeAgent
// ---------------------------------------------------------------------------

test('signFreeAgent: rejects invalid targets and full rosters; signs a priced deal without mutating inputs', () => {
  const teams: Team[] = [makeTeam('AA'), makeTeam('BB')];
  const players: Player[] = [
    ...makeRoster('AA', 10).map((p) => ({ ...p, rotationMinutes: 0 })),
    makePlayer({ id: 'owned', teamId: 'BB', pos: 'SG', ovr: 75, salaryM: 5, years: 2 }),
    { ...makePlayer({ id: 'wired', teamId: null, ovr: 75, salaryM: 0, years: 0 }), onWaivers: true },
    makePlayer({ id: 'fa1', teamId: null, pos: 'SG', ovr: 75, age: 27, salaryM: 0, years: 0 }),
    makePlayer({ id: 'fa2', teamId: null, pos: 'SG', ovr: 75, age: 27, salaryM: 0, years: 0 }),
  ];
  const before = JSON.stringify({ players, teams });
  const fa1 = players.find((p) => p.id === 'fa1') as Player;

  const missing = signFreeAgent('ghost', 'AA', players, teams, CAP);
  assert.equal(missing.ok, false);
  assert.match(missing.error ?? '', /not found/i);

  const taken = signFreeAgent('owned', 'AA', players, teams, CAP);
  assert.equal(taken.ok, false);
  assert.match(taken.error ?? '', /already on a roster/i);

  const onWire = signFreeAgent('wired', 'AA', players, teams, CAP);
  assert.equal(onWire.ok, false);
  assert.match(onWire.error ?? '', /waivers/i);

  // Roster full at 15 players.
  const fullPlayers = [...makeRoster('AA', MAX_ROSTER_SIZE), ...players.slice(10)];
  const full = signFreeAgent('fa1', 'AA', fullPlayers, teams, CAP);
  assert.equal(full.ok, false);
  assert.match(full.error ?? '', /Roster full/);

  // Under-cap signing: the salary is the market estimate; years clamp to 1-4.
  const res = signFreeAgent('fa1', 'AA', players, teams, CAP, 9);
  assert.ok(res.ok && res.data, res.error);
  const signed = res.data.players.find((p) => p.id === 'fa1');
  assert.ok(signed);
  assert.equal(signed.teamId, 'AA');
  assert.equal(signed.rotationMinutes, 8);
  assert.equal(signed.contract.annualSalary, estimateFreeAgentSalary(fa1, capScaleFor(CAP)));
  assert.equal(signed.contract.yearsRemaining, 4);
  assert.equal(signed.contract.playerOption, false);

  // Years below 1 clamp to 1.
  const oneYear = signFreeAgent('fa2', 'AA', players, teams, CAP, 0);
  assert.ok(oneYear.ok && oneYear.data, oneYear.error);
  assert.equal(oneYear.data.players.find((p) => p.id === 'fa2')?.contract.yearsRemaining, 1);

  // Inputs untouched.
  assert.equal(JSON.stringify({ players, teams }), before);
});

test('signFreeAgent: injured free agents cannot be signed until they recover', () => {
  const teams: Team[] = [makeTeam('AA'), makeTeam('BB')];
  const hurt: Player = {
    ...makePlayer({ id: 'hurt', teamId: null, pos: 'SG', ovr: 75, age: 27, salaryM: 0, years: 0 }),
    injury: { description: 'Sore ankle', daysRemaining: 3, seasonEnding: false },
  };
  const players: Player[] = [...makeRoster('AA', 10), hurt];

  const blocked = signFreeAgent('hurt', 'AA', players, teams, CAP);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error ?? '', /injured/i);

  // Once the injury clears, the same player can sign.
  const healed = players.map((p) => (p.id === 'hurt' ? { ...p, injury: null } : p));
  const ok = signFreeAgent('hurt', 'AA', healed, teams, CAP);
  assert.ok(ok.ok && ok.data, ok.error);
});

test('signFreeAgent: over-apron teams can still sign a veteran minimum deal; other deals need an exception', () => {
  // 12 players x $15M = $180M: over 115% of the $140M cap ($161M).
  const players: Player[] = [
    ...makeRoster('AA', 12, { salaryM: 15 }),
    freeAgent('vetmin', 64, 30),
    freeAgent('mid', 73, 27),
  ];
  const teams: Team[] = [makeTeam('AA')];
  assert.ok(getTeamPayroll('AA', players) > CAP * 1.15);

  const minDeal = signFreeAgent('vetmin', 'AA', players, teams, CAP);
  assert.ok(minDeal.ok && minDeal.data, minDeal.error);
  const signed = minDeal.data.players.find((p) => p.id === 'vetmin');
  assert.equal(signed?.teamId, 'AA');
  assert.equal(signed?.contract.annualSalary, MIN_VETERAN_SALARY);
  assert.equal(signed?.contract.yearsRemaining, 2);
  // A minimum deal uses no exception.
  assert.equal(minDeal.data.teams.find((t) => t.id === 'AA')?.usedMidLevelException ?? false, false);
  assert.equal(minDeal.data.teams.find((t) => t.id === 'AA')?.tradeExceptionAmount ?? 0, 0);

  // A normal market deal above the apron needs cap room, a TPE or the MLE.
  const blocked = signFreeAgent('mid', 'AA', players, teams, CAP);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error ?? '', /cap space/i);
});

test('signFreeAgent: mid-level exception is one per season, capped at the MLE amount, and only spent when needed', () => {
  // 12 x $14M = $168M: over the first apron ($161M) but under the second apron ($182M).
  const basePlayers: Player[] = [
    ...makeRoster('AA', 12, { salaryM: 14 }),
    freeAgent('mid', 73, 27),
    freeAgent('mid2', 73, 27),
    freeAgent('star', 88, 27),
  ];
  const teams: Team[] = [makeTeam('AA')];
  const ask = estimateFreeAgentSalary(
    basePlayers.find((p) => p.id === 'mid') as Player,
    capScaleFor(CAP)
  );
  const mle = midLevelExceptionAmount(CAP);
  assert.ok(ask <= mle);

  const viaMle = signFreeAgent('mid', 'AA', basePlayers, teams, CAP, 3, true);
  assert.ok(viaMle.ok && viaMle.data, viaMle.error);
  assert.equal(viaMle.data.teams.find((t) => t.id === 'AA')?.usedMidLevelException, true);
  assert.equal(viaMle.data.players.find((p) => p.id === 'mid')?.contract.annualSalary, ask);
  assert.equal(viaMle.data.players.find((p) => p.id === 'mid')?.contract.yearsRemaining, 3);

  // A second MLE signing in the same season is rejected.
  const usedTeams = viaMle.data.teams;
  const again = signFreeAgent('mid2', 'AA', viaMle.data.players, usedTeams, CAP, 2, true);
  assert.equal(again.ok, false);
  assert.match(again.error ?? '', /already used/i);

  // A salary above the MLE with the exception unused is rejected.
  const tooBig = signFreeAgent('star', 'AA', basePlayers, teams, CAP, 2, true);
  assert.equal(tooBig.ok, false);
  assert.match(tooBig.error ?? '', /exceeds the mid-level exception/i);

  // Without requesting the exception, a non-fitting deal is rejected.
  const noFlag = signFreeAgent('mid2', 'AA', basePlayers, teams, CAP, 2, false);
  assert.equal(noFlag.ok, false);
  assert.match(noFlag.error ?? '', /cap space/i);

  // The MLE is not consumed when the signing already fits under the apron.
  const underCapPlayers: Player[] = [
    ...makeRoster('AA', 10, { salaryM: 8 }), // $80M payroll
    freeAgent('mid', 73, 27),
  ];
  const fits = signFreeAgent('mid', 'AA', underCapPlayers, teams, CAP, 2, true);
  assert.ok(fits.ok && fits.data, fits.error);
  assert.equal(fits.data.teams.find((t) => t.id === 'AA')?.usedMidLevelException ?? false, false);
});

test('signFreeAgent: uses a requested MLE first, otherwise a TPE reduced by the salary used', () => {
  const makePlayers = (): Player[] => [
    ...makeRoster('AA', 12, { salaryM: 15 }), // $180M, over the apron
    freeAgent('mid', 73, 27),
    freeAgent('big', 88, 27),
  ];
  const ask = estimateFreeAgentSalary(
    makePlayers().find((p) => p.id === 'mid') as Player,
    capScaleFor(CAP)
  );

  // A TPE that is too small to cover the salary does not help.
  const smallTeams: Team[] = [
    { ...makeTeam('AA'), tradeExceptionAmount: ask - 100_000, usedMidLevelException: false },
  ];
  const tooSmall = signFreeAgent('mid', 'AA', makePlayers(), smallTeams, CAP, 2, false);
  assert.equal(tooSmall.ok, false);
  assert.match(tooSmall.error ?? '', /cap space/i);

  // Without an MLE request, a TPE that covers the deal is spent part-way: the
  // exception drops by the salary used.
  const tpeTeams: Team[] = [
    { ...makeTeam('AA'), tradeExceptionAmount: 15_000_000, usedMidLevelException: false },
  ];
  const viaTpe = signFreeAgent('mid', 'AA', makePlayers(), tpeTeams, CAP, 2, false);
  assert.ok(viaTpe.ok && viaTpe.data, viaTpe.error);
  assert.equal(viaTpe.data.players.find((p) => p.id === 'mid')?.contract.annualSalary, ask);
  assert.equal(
    viaTpe.data.teams.find((t) => t.id === 'AA')?.tradeExceptionAmount,
    15_000_000 - ask
  );
  assert.equal(viaTpe.data.teams.find((t) => t.id === 'AA')?.usedMidLevelException, false);

  // A requested MLE is used first, so the TPE stays untouched.
  const viaMle = signFreeAgent('mid', 'AA', makePlayers(), tpeTeams, CAP, 2, true);
  assert.ok(viaMle.ok && viaMle.data, viaMle.error);
  assert.equal(viaMle.data.teams.find((t) => t.id === 'AA')?.usedMidLevelException, true);
  assert.equal(viaMle.data.teams.find((t) => t.id === 'AA')?.tradeExceptionAmount, 15_000_000);

  // If the MLE is already used, the TPE still covers the signing.
  const mleUsedTeams: Team[] = [
    { ...makeTeam('AA'), tradeExceptionAmount: 15_000_000, usedMidLevelException: true },
  ];
  const fallback = signFreeAgent('mid', 'AA', makePlayers(), mleUsedTeams, CAP, 2, true);
  assert.ok(fallback.ok && fallback.data, fallback.error);
  assert.equal(
    fallback.data.teams.find((t) => t.id === 'AA')?.tradeExceptionAmount,
    15_000_000 - ask
  );

  // A TPE that cannot cover the salary leaves the MLE amount check in place.
  const bigTooBig = signFreeAgent('big', 'AA', makePlayers(), tpeTeams, CAP, 2, true);
  assert.equal(bigTooBig.ok, false);
  assert.match(bigTooBig.error ?? '', /exceeds the mid-level exception/i);
});

test('signFreeAgent: offerSalary override sets the contract; zero or negative falls back to market price', () => {
  const players: Player[] = [
    ...makeRoster('AA', 10, { salaryM: 8 }),
    freeAgent('fa', 72, 27),
  ];
  const teams: Team[] = [makeTeam('AA')];
  const ask = estimateFreeAgentSalary(
    players.find((p) => p.id === 'fa') as Player,
    capScaleFor(CAP)
  );

  const override = signFreeAgent('fa', 'AA', players, teams, CAP, 3, false, 6_250_000);
  assert.ok(override.ok && override.data, override.error);
  const signed = override.data.players.find((p) => p.id === 'fa');
  assert.equal(signed?.contract.annualSalary, 6_250_000);
  assert.equal(signed?.contract.yearsRemaining, 3);

  const zero = signFreeAgent('fa', 'AA', players, teams, CAP, 2, false, 0);
  assert.ok(zero.ok && zero.data, zero.error);
  assert.equal(zero.data.players.find((p) => p.id === 'fa')?.contract.annualSalary, ask);

  const negative = signFreeAgent('fa', 'AA', players, teams, CAP, 2, false, -1);
  assert.ok(negative.ok && negative.data, negative.error);
  assert.equal(negative.data.players.find((p) => p.id === 'fa')?.contract.annualSalary, ask);
});

// ---------------------------------------------------------------------------
// waivePlayer
// ---------------------------------------------------------------------------

test('waivePlayer: keeps the contract as dead money and waiver-flags the player; a waived starter is replaced by the best bench player', () => {
  const players: Player[] = [];
  for (let i = 0; i < 5; i++) {
    players.push(
      makePlayer({
        id: `s${i}`,
        teamId: 'AA',
        pos: POSITIONS[i],
        ovr: 80 - i,
        age: 27,
        salaryM: 10,
        years: 2,
        jersey: i + 1,
      })
    );
  }
  // Bench: b1 (OVR 75) is the best non-starter.
  [70, 75, 65, 64, 63].forEach((ovr, i) => {
    players.push(
      makePlayer({ id: `b${i}`, teamId: 'AA', pos: 'SG', ovr, age: 27, salaryM: 3, years: 2, jersey: 6 + i })
    );
  });
  const teams: Team[] = [
    { ...makeTeam('AA'), startingLineupIds: ['s0', 's1', 's2', 's3', 's4'] },
    makeTeam('BB'),
  ];
  const before = JSON.stringify({ players, teams });

  // Waive a starter (s0): roster 10 -> 9, starters stay at 5 and b1 replaces s0.
  const res = waivePlayer('s0', 'AA', players, teams);
  assert.ok(res.ok && res.data, res.error);
  const waived = res.data.players.find((p) => p.id === 's0');
  assert.ok(waived);
  assert.equal(waived.teamId, null);
  assert.equal(waived.onWaivers, true);
  assert.equal(waived.rotationMinutes, 0);
  // The contract stays on the player and on the team's cap as dead money.
  assert.deepEqual(waived.contract, {
    annualSalary: 10_000_000,
    yearsRemaining: 2,
    playerOption: false,
  });
  assert.deepEqual(res.data.teams.find((t) => t.id === 'AA')?.deadMoney, [
    { playerId: 's0', annualSalary: 10_000_000, yearsRemaining: 2 },
  ]);
  // Payroll includes dead money, so waiving creates no cap space this season.
  assert.equal(
    getTeamPayroll('AA', res.data.players, res.data.teams),
    getTeamPayroll('AA', players, teams)
  );
  // Active payroll (players only) drops by the waived salary.
  assert.equal(
    getTeamPayroll('AA', res.data.players),
    getTeamPayroll('AA', players) - 10_000_000
  );
  const startersAfter = res.data.teams.find((t) => t.id === 'AA')?.startingLineupIds ?? [];
  assert.equal(startersAfter.length, 5);
  assert.ok(!startersAfter.includes('s0'));
  assert.ok(startersAfter.includes('b1'));
  assert.equal(JSON.stringify({ players, teams }), before, 'inputs are not mutated');

  // Waiving a bench player leaves the starting five alone.
  const bench = waivePlayer('b2', 'AA', players, teams);
  assert.ok(bench.ok && bench.data, bench.error);
  assert.deepEqual(bench.data.teams.find((t) => t.id === 'AA')?.startingLineupIds, [
    's0',
    's1',
    's2',
    's3',
    's4',
  ]);

  // Player who is not on the team.
  const otherPlayers = [...makeRoster('BB', 10), ...players];
  const wrong = waivePlayer('s0', 'BB', otherPlayers, teams);
  assert.equal(wrong.ok, false);
  assert.match(wrong.error ?? '', /not on your roster/i);

  // Roster minimum: cannot waive at 8 players; allowed at 9.
  const eight = makeRoster('AA', MIN_ROSTER_SIZE);
  const blocked = waivePlayer(eight[0].id, 'AA', eight, [makeTeam('AA')]);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error ?? '', /at least 8/);
  const nine = makeRoster('AA', MIN_ROSTER_SIZE + 1);
  assert.equal(waivePlayer(nine[0].id, 'AA', nine, [makeTeam('AA')]).ok, true);
});

// ---------------------------------------------------------------------------
// Extensions
// ---------------------------------------------------------------------------

test('low morale blocks free-agent signings and contract extensions', () => {
  const teams = [makeTeam('AA')];
  const fa = {
    ...makePlayer({ id: 'fa-low', teamId: null, ovr: 75, salaryM: 0, years: 0 }),
    morale: 10,
  };
  const signing = signFreeAgent('fa-low', 'AA', [fa], teams, CAP, 2);
  assert.equal(signing.ok, false);
  assert.match(signing.error ?? '', /refuses to sign/i);

  const ext = {
    ...makePlayer({ id: 'ext-low', teamId: 'AA', ovr: 82, age: 27, salaryM: 10, years: 2 }),
    morale: 10,
  };
  const players = [...makeRoster('AA', 10), ext];
  const extension = extendPlayerContract('ext-low', 'AA', players, CAP);
  assert.equal(extension.ok, false);
  assert.match(extension.error ?? '', /refuses to re-sign/i);
});

test('getExtensionOffer: preferred length, discount from the ask, and the 5-year total cap', () => {
  const p = makePlayer({ id: 'ext', teamId: 'AA', pos: 'SG', ovr: 82, age: 27, salaryM: 20, years: 1 });
  const pref = getContractLengthPreference(p);
  const ask = getContractAsk(p, 1, pref.preferredYears);
  const offer = getExtensionOffer(p, 1);
  assert.equal(offer.yearsToAdd, pref.preferredYears);
  assert.ok(offer.annualSalary >= MIN_VETERAN_SALARY);
  assert.ok(offer.annualSalary <= ask, 'extension ask is discounted');
  assert.ok(offer.annualSalary > ask * 0.9, 'discount is small');
  assert.equal(offer.annualSalary % 100_000, 0);
  assert.equal(offer.newTotalYears, Math.min(5, 1 + offer.yearsToAdd));

  const long = makePlayer({ id: 'long', teamId: 'AA', pos: 'SG', ovr: 82, age: 27, salaryM: 20, years: 3 });
  assert.equal(getExtensionOffer(long, 1).newTotalYears, 5);
});

test('extendPlayerContract: only 2-or-fewer-year deals are eligible and the apron blocks large raises', () => {
  const target = makePlayer({ id: 'ext', teamId: 'AA', pos: 'SG', ovr: 82, age: 27, salaryM: 2, years: 2 });
  const filler = makeRoster('AA', 10, { salaryM: 16.5 }); // $165M + $2M = $167M
  const players = [...filler, target];
  const offer = getExtensionOffer(target, capScaleFor(CAP));
  const projected = getTeamPayroll('AA', players) - target.contract.annualSalary + offer.annualSalary;
  assert.ok(projected <= CAP * 1.3, `projected ${projected}`);

  const before = JSON.stringify(players);
  const ok = extendPlayerContract('ext', 'AA', players, CAP);
  assert.ok(ok.ok && ok.data, ok.error);
  const updated = ok.data.find((p) => p.id === 'ext');
  assert.equal(updated?.contract.annualSalary, target.contract.annualSalary);
  assert.equal(updated?.contract.yearsRemaining, offer.newTotalYears);
  assert.deepEqual(updated?.contract.salaryByYear, [
    target.contract.annualSalary,
    target.contract.annualSalary,
    ...Array.from({ length: offer.newTotalYears - target.contract.yearsRemaining }, () => offer.annualSalary),
  ]);
  assert.equal(updated?.contract.playerOption, target.contract.playerOption);
  assert.equal(JSON.stringify(players), before, 'inputs are not mutated');

  // Over the 130% apron with a non-minimum raise -> blocked.
  const overPlayers = [...makeRoster('AA', 10, { salaryM: 17 }), target]; // $170M + $2M
  const over = extendPlayerContract('ext', 'AA', overPlayers, CAP);
  assert.equal(over.ok, false);
  assert.match(over.error ?? '', /apron|130%/i);

  // More than 2 years remaining -> not extension-eligible.
  const longDeal = makePlayer({ id: 'long', teamId: 'AA', pos: 'SG', ovr: 82, age: 27, salaryM: 10, years: 3 });
  const ineligible = extendPlayerContract('long', 'AA', [...filler, longDeal], CAP);
  assert.equal(ineligible.ok, false);
  assert.match(ineligible.error ?? '', /2 or fewer years/i);

  // Not on the team.
  const wrong = extendPlayerContract('ext', 'BB', players, CAP);
  assert.equal(wrong.ok, false);
  assert.match(wrong.error ?? '', /not on your roster/i);

  // A veteran-minimum extension is exempt from the apron check.
  const low = makePlayer({ id: 'low', teamId: 'AA', pos: 'SG', ovr: 64, age: 30, salaryM: 2.1, years: 1 });
  const lowOffer = getExtensionOffer(low, capScaleFor(CAP));
  assert.ok(lowOffer.annualSalary <= MIN_VETERAN_SALARY);
  const lowPlayers = [...makeRoster('AA', 12, { salaryM: 17 }), low];
  assert.ok(
    getTeamPayroll('AA', lowPlayers) - low.contract.annualSalary + lowOffer.annualSalary >
      CAP * 1.3
  );
  const minOk = extendPlayerContract('low', 'AA', lowPlayers, CAP);
  assert.ok(minOk.ok && minOk.data, minOk.error);

  // No fixed age cap: a 37-year-old star who still intends to play several more
  // years (far above the age floor) can extend.
  const oldLong = makePlayer({ id: 'vet-long', teamId: 'AA', pos: 'SG', ovr: 88, age: 37, salaryM: 2, years: 2 });
  const oldHorizon = getCareerHorizonYears(oldLong);
  assert.ok(oldHorizon >= 3, `horizon ${oldHorizon}`);
  const oldPref = getContractLengthPreference(oldLong);
  const oldOffer = getExtensionOffer(oldLong, capScaleFor(CAP));
  assert.ok(oldPref.preferredYears >= 2, `preferred ${oldPref.preferredYears}`);
  assert.equal(oldOffer.newTotalYears, Math.min(5, oldHorizon, 2 + oldPref.preferredYears));
  assert.ok(oldOffer.yearsToAdd >= 1, 'veteran with a long horizon can add years');
  // Keep enough apron room for the over-36 cap hit on the star's new deal.
  const cheap = makeRoster('AA', 10, { salaryM: 1 });
  const oldOk = extendPlayerContract(oldLong.id, 'AA', [...cheap, oldLong], CAP);
  assert.ok(oldOk.ok && oldOk.data, oldOk.error);
  assert.equal(oldOk.data.find((p) => p.id === oldLong.id)?.contract.yearsRemaining, oldOffer.newTotalYears);
  assert.ok(oldOffer.newTotalYears > 2, 'a 37-year-old star can extend past 2 total years');

  // A borderline 37-year-old near the age floor intends only 1-2 more years,
  // so a 2-year deal cannot be extended.
  const nearFloor = makePlayer({ id: 'vet-short', teamId: 'AA', pos: 'SG', ovr: 75, age: 37, salaryM: 2, years: 2 });
  assert.ok(getCareerHorizonYears(nearFloor) <= 2);
  assert.equal(getExtensionOffer(nearFloor, capScaleFor(CAP)).yearsToAdd, 0);
  const rejected = extendPlayerContract(nearFloor.id, 'AA', [...cheap, nearFloor], CAP);
  assert.equal(rejected.ok, false);
  assert.match(rejected.error ?? '', /does not plan to play/i);

  // An extension that reaches 4+ total years past age 36 carries over-36 terms.
  const oldOver = makePlayer({ id: 'vet-over', teamId: 'AA', pos: 'SG', ovr: 88, age: 36, salaryM: 2, years: 1, durability: 85 });
  assert.ok(getCareerHorizonYears(oldOver) >= 4);
  const overOffer = getExtensionOffer(oldOver, capScaleFor(CAP));
  assert.ok(overOffer.newTotalYears >= 4, `total ${overOffer.newTotalYears}`);
  const overOk = extendPlayerContract(oldOver.id, 'AA', [...cheap, oldOver], CAP);
  assert.ok(overOk.ok && overOk.data, overOk.error);
  const overContract = overOk.data.find((p) => p.id === oldOver.id)?.contract;
  assert.ok(overContract?.over36, 'over-36 terms are stored');
  assert.ok((overContract?.over36?.capHit ?? 0) > (overContract?.annualSalary ?? 0));
});

test('extendPlayerContract: current deal keeps its price and the extension starts after it', () => {
  const target = makePlayer({ id: 'ext-sched', teamId: 'AA', pos: 'SG', ovr: 72, age: 25, salaryM: 5, years: 2 });
  const players = [...makeRoster('AA', 10, { salaryM: 8 }), target];
  const offer = 20_000_000;
  assert.ok(offer >= getExtensionAsk(target, capScaleFor(CAP), 3), 'the $20M offer is accepted');
  const res = extendPlayerContract('ext-sched', 'AA', players, CAP, undefined, {
    years: 3,
    salary: offer,
  });
  assert.ok(res.ok && res.data, res.error);
  const signed = res.data.find((p) => p.id === 'ext-sched');
  assert.equal(signed?.contract.annualSalary, 5_000_000);
  assert.equal(signed?.contract.yearsRemaining, 5);
  assert.deepEqual(signed?.contract.salaryByYear, [
    5_000_000,
    5_000_000,
    20_000_000,
    20_000_000,
    20_000_000,
  ]);
});

test('per-year salary schedules roll over without applying the escalator', () => {
  const scheduled = {
    annualSalary: 5_000_000,
    yearsRemaining: 5,
    playerOption: false,
    salaryByYear: [5_000_000, 5_000_000, 20_000_000, 20_000_000, 20_000_000],
  };
  const afterSeason = advanceContractAtSeasonEnd(scheduled);
  assert.equal(afterSeason.annualSalary, 5_000_000);
  assert.equal(afterSeason.yearsRemaining, 4);
  assert.deepEqual(afterSeason.salaryByYear, [5_000_000, 20_000_000, 20_000_000, 20_000_000]);

  const started = startSeasonContract(
    { ...afterSeason, signedThisOffseason: true },
    2_100_000
  );
  assert.equal(started.signedThisOffseason, undefined);
  assert.equal(started.annualSalary, 5_000_000);
  assert.deepEqual(started.salaryByYear, [5_000_000, 20_000_000, 20_000_000, 20_000_000]);

  const nextSeason = startSeasonContract(advanceContractAtSeasonEnd(started), 2_100_000);
  assert.equal(nextSeason.annualSalary, 20_000_000);
  assert.equal(nextSeason.yearsRemaining, 3);
  assert.deepEqual(nextSeason.salaryByYear, [20_000_000, 20_000_000, 20_000_000]);

  const future = rolloverContractToNextSeason(scheduled, 2_100_000);
  assert.equal(future.annualSalary, 5_000_000);
  assert.deepEqual(future.salaryByYear, [5_000_000, 20_000_000, 20_000_000, 20_000_000]);
});

test('extendPlayerContract: negotiated offers are rejected below the ask and accepted at or above it', () => {
  const target = makePlayer({ id: 'ext', teamId: 'AA', pos: 'SG', ovr: 82, age: 27, salaryM: 2, years: 2 });
  const filler = makeRoster('AA', 10, { salaryM: 8 });
  const players = [...filler, target];
  const capScale = capScaleFor(CAP);
  const maxAdded = getExtensionMaxYearsToAdd(target);
  assert.ok(maxAdded >= 1, `maxAdded ${maxAdded}`);

  const ask1 = getExtensionAsk(target, capScale, 1);
  assert.ok(ask1 > MIN_VETERAN_SALARY, `ask ${ask1}`);
  assert.ok(ask1 <= getContractAsk(target, capScale, 1), 'extension ask is discounted');

  // Below the extension ask: rejected, roster unchanged.
  const low = extendPlayerContract('ext', 'AA', players, CAP, undefined, {
    years: 1,
    salary: ask1 - 100_000,
  });
  assert.equal(low.ok, false);
  assert.match(low.error ?? '', /rejected/i);

  // At or above the ask: accepted with the offered salary and added years.
  const offer = ask1 + 1_000_000;
  const ok = extendPlayerContract('ext', 'AA', players, CAP, undefined, {
    years: 1,
    salary: offer,
  });
  assert.ok(ok.ok && ok.data, ok.error);
  const signed = ok.data.find((p) => p.id === 'ext');
  assert.equal(signed?.contract.annualSalary, target.contract.annualSalary);
  assert.deepEqual(signed?.contract.salaryByYear, [
    target.contract.annualSalary,
    target.contract.annualSalary,
    offer,
  ]);
  assert.equal(signed?.contract.yearsRemaining, target.contract.yearsRemaining + 1);

  // The ask depends on the added length; the max added length signs at its ask.
  const askMax = getExtensionAsk(target, capScale, maxAdded);
  const maxDeal = extendPlayerContract('ext', 'AA', players, CAP, undefined, {
    years: maxAdded,
    salary: askMax,
  });
  assert.ok(maxDeal.ok && maxDeal.data, maxDeal.error);
  assert.equal(
    maxDeal.data.find((p) => p.id === 'ext')?.contract.yearsRemaining,
    target.contract.yearsRemaining + maxAdded
  );

  // Out-of-range length is rejected.
  const tooMany = extendPlayerContract('ext', 'AA', players, CAP, undefined, {
    years: maxAdded + 1,
    salary: offer,
  });
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.error ?? '', /can add/i);
  const zero = extendPlayerContract('ext', 'AA', players, CAP, undefined, {
    years: 0,
    salary: offer,
  });
  assert.equal(zero.ok, false);

  // Player and team options are mutually exclusive in buildContract.
  const opt = buildContract(27, 5_000_000, 3, true, true);
  assert.equal(opt.playerOption, false);
  assert.equal(opt.teamOption, true);
  const plain = buildContract(27, 5_000_000, 3);
  assert.equal(plain.teamOption, undefined);
});

// ---------------------------------------------------------------------------
// Lineup actions
// ---------------------------------------------------------------------------

test('updatePlayerMinutes: rounds and clamps to 0-42 without touching other players or the input array', () => {
  const players = [
    makePlayer({ id: 'a', teamId: 'AA', ovr: 75, salaryM: 3, years: 2 }),
    makePlayer({ id: 'b', teamId: 'AA', ovr: 75, salaryM: 3, years: 2 }),
  ];
  const before = JSON.stringify(players);
  const minutesFor = (m: number) =>
    updatePlayerMinutes('a', m, players).find((p) => p.id === 'a')?.rotationMinutes;

  assert.equal(minutesFor(-5), 0);
  assert.equal(minutesFor(0), 0);
  assert.equal(minutesFor(42), 42);
  assert.equal(minutesFor(99), 42);
  assert.equal(minutesFor(30.4), 30);
  assert.equal(minutesFor(30.6), 31);

  const updated = updatePlayerMinutes('a', 36, players);
  assert.equal(updated.find((p) => p.id === 'a')?.rotationMinutes, 36);
  assert.equal(updated.find((p) => p.id === 'b')?.rotationMinutes, 30);

  // Unknown id leaves every player's minutes unchanged.
  const same = updatePlayerMinutes('ghost', 10, players);
  assert.deepEqual(same, players);
  assert.equal(JSON.stringify(players), before);
});

test('toggleStarter: adds or removes a starter up to five and rejects a sixth', () => {
  const teams: Team[] = [
    { ...makeTeam('AA'), startingLineupIds: ['p1', 'p2', 'p3', 'p4'] },
    { ...makeTeam('BB'), startingLineupIds: ['q1', 'q2', 'q3', 'q4', 'q5'] },
  ];
  const before = JSON.stringify(teams);

  const added = toggleStarter('p5', 'AA', teams);
  assert.ok(added.ok && added.data, added.error);
  assert.deepEqual(added.data.find((t) => t.id === 'AA')?.startingLineupIds, [
    'p1',
    'p2',
    'p3',
    'p4',
    'p5',
  ]);
  // Other teams are untouched.
  assert.deepEqual(added.data.find((t) => t.id === 'BB')?.startingLineupIds, [
    'q1',
    'q2',
    'q3',
    'q4',
    'q5',
  ]);

  const full: Team[] = [
    { ...makeTeam('AA'), startingLineupIds: ['p1', 'p2', 'p3', 'p4', 'p5'] },
  ];
  // A sixth starter is rejected.
  const sixth = toggleStarter('p6', 'AA', full);
  assert.equal(sixth.ok, false);
  assert.match(sixth.error ?? '', /already has 5/i);

  // Toggling an existing starter removes him.
  const dropped = toggleStarter('p2', 'AA', full);
  assert.ok(dropped.ok && dropped.data, dropped.error);
  assert.deepEqual(dropped.data[0].startingLineupIds, ['p1', 'p3', 'p4', 'p5']);

  const missing = toggleStarter('p1', 'NOPE', full);
  assert.equal(missing.ok, false);
  assert.match(missing.error ?? '', /Team not found/i);

  assert.equal(JSON.stringify(teams), before, 'inputs are not mutated');
});

// ---------------------------------------------------------------------------
// Contract length ask and preferences
// ---------------------------------------------------------------------------

test('getContractAsk: preferred length is cheapest; every year away adds a premium', () => {
  const p = makePlayer({ id: 'ask', teamId: 'AA', pos: 'SG', ovr: 82, age: 27, salaryM: 10, years: 2 });
  const pref = getContractLengthPreference(p);
  assert.ok(pref.preferredYears >= pref.minYears && pref.preferredYears <= pref.maxYears);
  assert.ok(pref.maxYears <= 4);

  const base = getContractAsk(p, 1);
  const atPref = getContractAsk(p, 1, pref.preferredYears);
  assert.equal(atPref, base, 'no premium at the preferred length');

  const altYears = pref.preferredYears === 1 ? 2 : pref.preferredYears - 1;
  const alt = getContractAsk(p, 1, altYears);
  assert.ok(alt > atPref, 'one year away from preferred costs more');
  assert.ok(alt <= atPref * 1.08, 'one-year premium is small (about 6%)');

  const farYears = pref.preferredYears >= 3 ? 1 : 4;
  const far = getContractAsk(p, 1, farYears);
  assert.ok(far > alt, 'further away from preferred costs even more');

  // Years are clamped to 1-4 (so 0 matches 1 and 9 matches 4).
  assert.equal(getContractAsk(p, 1, 0), getContractAsk(p, 1, 1));
  assert.equal(getContractAsk(p, 1, 9), getContractAsk(p, 1, 4));
  assert.ok(getContractAsk(p, 1, 1) >= MIN_VETERAN_SALARY);

  // Preferences vary per player and follow his current career horizon (age,
  // overall above the age floor, durability, per-player roll); no fixed age
  // bracket caps a deal.
  const prefs: { horizon: number; pref: ReturnType<typeof getContractLengthPreference> }[] = [];
  for (let i = 0; i < 40; i++) {
    for (const ovr of [75, 88]) {
      const p = makePlayer({ id: `v37-${i}`, teamId: 'AA', pos: 'SG', ovr, age: 37, salaryM: 2, years: 1 });
      prefs.push({ horizon: getCareerHorizonYears(p), pref: getContractLengthPreference(p) });
    }
  }
  const seenMax = new Set(prefs.map((x) => x.pref.maxYears));
  assert.ok(seenMax.has(1), 'a 37-year-old near the age floor only gets a 1-year max');
  assert.ok([...seenMax].some((m) => m >= 3), 'a 37-year-old star can get 3+ years');
  for (const { horizon, pref } of prefs) {
    assert.equal(pref.maxYears, Math.max(1, Math.min(4, horizon)));
    assert.ok(pref.preferredYears >= pref.minYears && pref.preferredYears <= pref.maxYears);
    assert.ok(pref.minYears >= 1);
  }
  // A young player is far from retirement and keeps the full 4-year max.
  const young = makePlayer({ id: 'young-horizon', teamId: 'AA', pos: 'SG', ovr: 80, age: 24, salaryM: 5, years: 1 });
  assert.equal(getCareerHorizonYears(young), 8);
  assert.equal(getContractLengthPreference(young).maxYears, 4);
});

// ---------------------------------------------------------------------------
// Over-36 rule
// ---------------------------------------------------------------------------

test('over-36 rule: 4+ year deals with seasons at age 37+ charge late salary early', () => {
  // 35-year-old, 4 years, $10M: seasons at ages 35, 36, 37, 38 -> 2 early, 2 late.
  const deal = buildContract(35, 10_000_000, 4);
  assert.deepEqual(deal.over36, { capHit: 20_000_000, zeroYears: 2 });
  assert.equal(getContractCapHit(deal), 20_000_000);
  assert.equal(getContractCapHit({ ...deal, yearsRemaining: 3 }), 20_000_000);
  assert.equal(getContractCapHit({ ...deal, yearsRemaining: 2 }), 0);
  assert.equal(getContractCapHit({ ...deal, yearsRemaining: 1 }), 0);
  assert.equal(20_000_000 * 2, 40_000_000, 'the full salary is still charged');

  // 34-year-old, 4 years: only the age-37 season is late.
  const young = buildContract(34, 9_000_000, 4);
  assert.equal(young.over36?.zeroYears, 1);
  assert.equal(young.over36?.capHit, 12_000_000);

  // 3 years never triggers the rule, even for an old player.
  assert.equal(buildContract(38, 10_000_000, 3).over36, undefined);
  assert.equal(getContractCapHit(buildContract(38, 10_000_000, 3)), 10_000_000);

  // A 38-year-old signing 4 years: every season is after age 36, so the whole
  // $40M counts in season one, then nothing.
  const allLate = buildContract(38, 10_000_000, 4);
  assert.equal(allLate.over36?.zeroYears, 3);
  assert.equal(allLate.over36?.capHit, 40_000_000);
  assert.equal(getContractCapHit(allLate), 40_000_000);
  assert.equal(getContractCapHit({ ...allLate, yearsRemaining: 3 }), 0);

  assert.equal(firstYearCapHit(27, 10_000_000, 4), 10_000_000);
});

test('over-36 rule: payroll, signings and waivers use the cap charge', () => {
  const vet = makePlayer({ id: 'vet36', teamId: null, pos: 'SG', ovr: 80, age: 35, salaryM: 0, years: 0 });
  // A team one million under the 115% apron cannot fit the over-36 charge.
  const roster = makeRoster('AA', 10, { salaryM: 15 }); // $150M
  const long = signFreeAgent('vet36', 'AA', [...roster, vet], [makeTeam('AA')], CAP, 4, false, 10_000_000);
  assert.equal(long.ok, false, 'first-year over-36 charge exceeds the 115% apron');

  // The same deal for 3 years is not over-36 and fits ($160M <= $161M).
  const short = signFreeAgent('vet36', 'AA', [...roster, vet], [makeTeam('AA')], CAP, 3, false, 10_000_000);
  assert.ok(short.ok && short.data, short.error);
  const shorted = short.data.players.find((p) => p.id === 'vet36');
  assert.equal(shorted?.contract.over36, undefined);
  assert.equal(getTeamPayroll('AA', short.data.players), 160_000_000);

  // On a team with room, the 4-year deal gets over-36 terms and payroll uses the charge.
  const roomRoster = makeRoster('BB', 10, { salaryM: 5 }); // $50M
  const signedRes = signFreeAgent('vet36', 'BB', [...roomRoster, vet], [makeTeam('BB')], CAP, 4, false, 10_000_000);
  assert.ok(signedRes.ok && signedRes.data, signedRes.error);
  const signed = signedRes.data.players.find((p) => p.id === 'vet36') as Player;
  assert.equal(signed.contract.annualSalary, 10_000_000);
  assert.deepEqual(signed.contract.over36, { capHit: 20_000_000, zeroYears: 2 });
  assert.equal(getTeamPayroll('BB', signedRes.data.players), 50_000_000 + 20_000_000);

  // Waiving him books dead money for the charged seasons only (2 x $20M).
  const waived = waivePlayer('vet36', 'BB', signedRes.data.players, signedRes.data.teams);
  assert.ok(waived.ok && waived.data, waived.error);
  assert.deepEqual(waived.data.teams.find((t) => t.id === 'BB')?.deadMoney, [
    { playerId: 'vet36', annualSalary: 20_000_000, yearsRemaining: 2 },
  ]);
});

// ---------------------------------------------------------------------------
// Yearly retirement roll and career horizon
// ---------------------------------------------------------------------------

test('retirement roll: yearly chance rises with age and nearness to the rating floor', () => {
  // Hard rating floor is an automatic retirement.
  assert.equal(retirementChance(38, 77), 1);
  assert.equal(retirementChance(24, 60), 1);
  // Young healthy players are safe; veterans roll each year.
  assert.equal(retirementChance(28, 85), 0);
  assert.ok(retirementChance(34, 80) > 0);
  assert.ok(retirementChance(40, 85) > retirementChance(34, 80), 'older players are more likely to retire');
  assert.ok(
    retirementChance(37, 75) > retirementChance(37, 90),
    'at the same age, a player near the floor is more likely to retire than a star'
  );
  assert.ok(retirementChance(37, 75) > 0 && retirementChance(37, 75) < 1);

  // The roll decides: below the chance retires, above it keeps playing.
  const age = 37;
  const overall = 90;
  const chance = retirementChance(age, overall);
  assert.ok(chance > 0 && chance < 1);
  assert.equal(shouldPlayerRetire(age, overall, chance - 0.001), true);
  assert.equal(shouldPlayerRetire(age, overall, chance + 0.001), false);
  // Hard floor retires regardless of the roll.
  assert.equal(shouldPlayerRetire(38, 77, 0.999), true);

  // Deterministic sweep: some 37-year-old stars retire at 37, most keep
  // playing - retirement is not a fixed age.
  let retired = 0;
  let stayed = 0;
  for (let i = 0; i < 200; i++) {
    const roll = (i + 0.5) / 200;
    if (shouldPlayerRetire(age, overall, roll)) retired += 1;
    else stayed += 1;
  }
  assert.ok(retired > 0 && stayed > 0, `retired ${retired}, stayed ${stayed}`);

  // Career horizon: dynamic intention used by length preferences and extensions.
  const young = makePlayer({ id: 'h-young', teamId: 'AA', pos: 'SG', ovr: 80, age: 24, salaryM: 5, years: 1 });
  assert.equal(getCareerHorizonYears(young), 8, 'young players intend the full horizon');
  const nearFloor = makePlayer({ id: 'h-near', teamId: 'AA', pos: 'SG', ovr: 75, age: 37, salaryM: 2, years: 1 });
  const star = makePlayer({ id: 'h-star', teamId: 'AA', pos: 'SG', ovr: 90, age: 37, salaryM: 2, years: 1 });
  assert.ok(getCareerHorizonYears(nearFloor) <= 2);
  assert.ok(getCareerHorizonYears(star) >= 3);
  assert.ok(getCareerHorizonYears(star) > getCareerHorizonYears(nearFloor));
  // Updates with the player: the same id gets a shorter horizon as he ages.
  const aging = makePlayer({ id: 'h-star', teamId: 'AA', pos: 'SG', ovr: 84, age: 40, salaryM: 2, years: 1 });
  assert.ok(getCareerHorizonYears(aging) < getCareerHorizonYears(star));
});

// ---------------------------------------------------------------------------
// Retirement rules
// ---------------------------------------------------------------------------

test('retirement rules: age/overall boundaries agree across all three helpers', () => {
  const expected: [number, number][] = [
    [20, 0],
    [21, 60],
    [23, 60],
    [24, 63],
    [26, 63],
    [27, 65],
    [29, 65],
    [30, 68],
    [32, 68],
    [33, 70],
    [34, 70],
    [35, 72],
    [36, 74],
    [37, 74],
    [38, 78],
    [45, 78],
  ];
  for (const [age, minOvr] of expected) {
    assert.equal(minOverallForAge(age), minOvr, `min overall at age ${age}`);
    assert.equal(shouldRetire(age, minOvr), false, `age ${age} at ${minOvr} stays`);
    if (minOvr > 0) {
      assert.equal(shouldRetire(age, minOvr - 1), true, `age ${age} below ${minOvr} retires`);
    }
  }
  assert.equal(shouldRetire(20, 1), false, 'under 21 there is no overall floor');

  assert.equal(maxAgeForOverall(78), 99);
  assert.equal(maxAgeForOverall(99), 99);
  assert.equal(maxAgeForOverall(59), 20);
  assert.equal(maxAgeForOverall(74), 37);
  assert.equal(maxAgeForOverall(77), 37);

  // Consistency: maxAgeForOverall(o) is the oldest age that stays, and one age more retires.
  for (let ovr = 40; ovr <= 85; ovr++) {
    const maxAge = maxAgeForOverall(ovr);
    if (maxAge >= 21) {
      assert.equal(shouldRetire(maxAge, ovr), false, `ovr ${ovr} at age ${maxAge}`);
    }
    if (maxAge < 99) {
      assert.equal(shouldRetire(maxAge + 1, ovr), true, `ovr ${ovr} at age ${maxAge + 1}`);
    }
  }
});

// ---------------------------------------------------------------------------
// Apron tiers
// ---------------------------------------------------------------------------

test('second apron: teams over 130% of the cap can only sign veteran-minimum deals', () => {
  // 13 players x $15M = $195M: over the second apron (130% of $140M = $182M).
  const players: Player[] = [
    ...makeRoster('AA', 13, { salaryM: 15 }),
    freeAgent('vetmin', 64, 30),
    freeAgent('mid', 73, 27),
  ];
  const tpeTeams: Team[] = [
    { ...makeTeam('AA'), tradeExceptionAmount: 20_000_000, usedMidLevelException: false },
  ];
  assert.ok(getTeamPayroll('AA', players) > secondApronLine(CAP));
  assert.equal(apronTierLabel(getTeamPayroll('AA', players), CAP), '2nd apron');
  assert.equal(getApronTier(getTeamPayroll('AA', players), CAP), 'second-apron');
  assert.equal(getApronTier(CAP * 1.20, CAP), 'first-apron');
  assert.equal(getApronTier(CAP * 1.05, CAP), 'over-cap');
  assert.equal(getApronTier(CAP * 0.95, CAP), 'under-cap');

  // A veteran-minimum deal is still allowed and uses no exception.
  const minDeal = signFreeAgent('vetmin', 'AA', players, tpeTeams, CAP);
  assert.ok(minDeal.ok && minDeal.data, minDeal.error);
  assert.equal(minDeal.data.teams.find((t) => t.id === 'AA')?.tradeExceptionAmount, 20_000_000);

  // A market deal is blocked even with an MLE request or a covering TPE.
  const viaMle = signFreeAgent('mid', 'AA', players, tpeTeams, CAP, 2, true);
  assert.equal(viaMle.ok, false);
  assert.match(viaMle.error ?? '', /second apron/i);
  const viaTpe = signFreeAgent('mid', 'AA', players, tpeTeams, CAP, 2, false);
  assert.equal(viaTpe.ok, false);
  assert.match(viaTpe.error ?? '', /second apron/i);
});
