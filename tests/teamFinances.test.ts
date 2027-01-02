/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContract, MIN_VETERAN_SALARY } from '../src/engine/gmActions';
import { projectTeamFinances } from '../src/engine/finances';
import { makePlayer, makeTeam } from './helpers';

test('projects five future seasons with cap growth and contract escalators', () => {
  const team = makeTeam('T1');
  const other = makeTeam('T2');
  const star = makePlayer({ id: 'T1-p1', teamId: 'T1', ovr: 90, salaryM: 20, years: 3 });
  const vetMin = makePlayer({
    id: 'T1-p2',
    teamId: 'T1',
    ovr: 72,
    salaryM: MIN_VETERAN_SALARY / 1_000_000,
    years: 4,
  });
  const recent = makePlayer({ id: 'T1-p3', teamId: 'T1', ovr: 80, salaryM: 10, years: 3 });
  recent.contract = { ...recent.contract, signedThisOffseason: true };
  const otherTeam = makePlayer({ id: 'T2-p1', teamId: 'T2', ovr: 85, salaryM: 30, years: 3 });
  const teams = [
    { ...team, deadMoney: [{ playerId: 'T1-p1', annualSalary: 3_000_000, yearsRemaining: 2 }] },
    other,
  ];

  const seasons = projectTeamFinances('T1', [star, vetMin, recent, otherTeam], teams, 2026, 140_000_000);

  assert.equal(seasons.length, 6);
  assert.deepEqual(
    seasons.map((s) => s.seasonYear),
    [2026, 2027, 2028, 2029, 2030, 2031]
  );
  // Cap grows 3% per year, rounded to whole dollars.
  assert.equal(seasons[0].salaryCap, 140_000_000);
  assert.equal(seasons[1].salaryCap, 144_200_000);
  assert.equal(seasons[2].salaryCap, 148_526_000);
  // Standard deals escalate 3% (rounded to $10K), minimum deals stay flat,
  // and deals signed this offseason skip one escalator.
  assert.equal(seasons[0].payroll, 35_100_000);
  assert.equal(seasons[1].payroll, 20_600_000 + 2_100_000 + 10_000_000 + 3_000_000);
  assert.equal(seasons[2].payroll, 21_220_000 + 2_100_000 + 10_300_000);
  assert.equal(seasons[3].payroll, 2_100_000);
  assert.equal(seasons[4].payroll, 0);
  // Contract rows exclude other teams and expire after the last year.
  assert.deepEqual(
    seasons[0].contracts.map((c) => c.playerId),
    ['T1-p1', 'T1-p3', 'T1-p2']
  );
  assert.equal(seasons[0].contracts[0].capHit, 20_000_000);
  assert.equal(seasons[2].contracts.find((c) => c.playerId === 'T1-p1')?.expiring, true);
  assert.equal(seasons[3].contracts.some((c) => c.playerId === 'T1-p1'), false);
  assert.equal(seasons[2].expiringCount, 2);
  // Dead money ticks down one season at a time without escalating.
  assert.equal(seasons[0].deadMoney, 3_000_000);
  assert.equal(seasons[1].deadMoney, 3_000_000);
  assert.equal(seasons[2].deadMoney, 0);
  assert.equal(seasons[1].deadMoneyRows[0].yearsRemaining, 1);
  // Cap space, floor and apron lines follow the projected cap.
  assert.equal(seasons[0].capSpace, 104_900_000);
  assert.equal(seasons[0].tier, 'under-cap');
  assert.equal(seasons[0].salaryFloor, 126_000_000);
  assert.equal(seasons[0].firstApron, 161_000_000);
  assert.equal(seasons[0].secondApron, 182_000_000);
});

test('per-year salary schedules keep exact amounts and dead money shifts by season', () => {
  const team = makeTeam('T1');
  const p = makePlayer({ id: 'T1-p1', teamId: 'T1', ovr: 85, salaryM: 5, years: 5 });
  p.contract = {
    ...p.contract,
    annualSalary: 5_000_000,
    yearsRemaining: 5,
    salaryByYear: [5_000_000, 5_000_000, 20_000_000, 20_000_000, 20_000_000],
  };
  const teams = [
    {
      ...team,
      deadMoney: [
        {
          playerId: 'T1-p1',
          annualSalary: 10_000_000,
          yearsRemaining: 2,
          salaryByYear: [10_000_000, 4_000_000],
        },
      ],
    },
  ];
  const seasons = projectTeamFinances('T1', [p], teams, 2026, 140_000_000);
  assert.deepEqual(
    seasons.map((s) => s.activePayroll),
    [5_000_000, 5_000_000, 20_000_000, 20_000_000, 20_000_000, 0]
  );
  assert.deepEqual(
    seasons.slice(0, 3).map((s) => s.deadMoney),
    [10_000_000, 4_000_000, 0]
  );
});

test('over-36 cap hits drop off after the zero seasons and flag the row', () => {
  const team = makeTeam('T1');
  const contract = buildContract(35, 20_000_000, 4);
  assert.ok(contract.over36);
  const p = makePlayer({ id: 'T1-p1', teamId: 'T1', ovr: 88, salaryM: 20, years: 4 });
  p.contract = contract;

  const seasons = projectTeamFinances('T1', [p], [team], 2026, 140_000_000);
  assert.equal(seasons[0].payroll, contract.over36.capHit);
  assert.equal(seasons[0].contracts[0].over36, true);
  // Later seasons stay charged until only the zero seasons remain.
  assert.equal(seasons[1].payroll, Math.round((contract.over36.capHit * 1.03) / 10_000) * 10_000);
  assert.equal(seasons[2].payroll, 0);
  assert.equal(seasons[3].payroll, 0);
});

test('reports the apron tier for over-cap and second-apron payrolls', () => {
  const team = makeTeam('T1');
  const big = makePlayer({ id: 'T1-p1', teamId: 'T1', ovr: 92, salaryM: 44, years: 2 });
  const big2 = makePlayer({ id: 'T1-p2', teamId: 'T1', ovr: 92, salaryM: 40, years: 2 });
  const big3 = makePlayer({ id: 'T1-p3', teamId: 'T1', ovr: 90, salaryM: 40, years: 2 });
  const big4 = makePlayer({ id: 'T1-p4', teamId: 'T1', ovr: 88, salaryM: 35, years: 2 });
  const big5 = makePlayer({ id: 'T1-p5', teamId: 'T1', ovr: 86, salaryM: 30, years: 2 });
  // Current payroll $189M on a $140M cap = second apron ($182M line).
  const seasons = projectTeamFinances('T1', [big, big2, big3, big4, big5], [team], 2026, 140_000_000);
  assert.equal(seasons[0].payroll, 189_000_000);
  assert.equal(seasons[0].tier, 'second-apron');
  assert.equal(seasons[0].capSpace, -49_000_000);
  // Escalating salaries keep pace with the growing cap.
  assert.equal(seasons[1].salaryCap, 144_200_000);
  assert.equal(seasons[1].tier, 'second-apron');
});
