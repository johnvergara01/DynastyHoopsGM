/// <reference types="node" />
/**
 * Salary-floor health of generated leagues: rookies/young players earn at
 * least half their market ask (or their rookie-scale slot), which keeps fresh
 * rosters close to the 90% salary floor without pushing the median over the
 * cap. Seeded so the numbers are reproducible.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { dealLeaguePlayers, generateLeagueTeams } from '../src/engine/generateLeague';
import {
  estimateFreeAgentSalary,
  getSalaryFloor,
  getTeamPayroll,
  getYearsInLeague,
  MIN_SALARY,
  VETERAN_MINIMUM_YEARS,
} from '../src/engine/gmActions';
import { withSeededRandom } from './helpers';

const CAP = 140_000_000;
const SEEDS = [20261226, 20261227, 20261228, 20261229, 20261230];

test('generated leagues: young contracts cover at least half their market ask', () => {
  for (const seed of SEEDS) {
    const players = withSeededRandom(seed, () => {
      const teams = generateLeagueTeams(30);
      return dealLeaguePlayers(teams, 14, 50, { capScale: 1 });
    });
    const young = players.filter((p) => getYearsInLeague(p) < VETERAN_MINIMUM_YEARS);
    assert.ok(young.length > 0, `seed ${seed}: no young players`);
    for (const p of young) {
      const halfAsk = Math.round((0.5 * estimateFreeAgentSalary(p, 1)) / 100_000) * 100_000;
      assert.ok(
        p.contract.annualSalary >= halfAsk,
        `seed ${seed} ${p.id}: salary ${p.contract.annualSalary} below half ask ${halfAsk}`
      );
      assert.ok(
        p.contract.annualSalary >= MIN_SALARY,
        `seed ${seed} ${p.id}: salary ${p.contract.annualSalary} below the minimum`
      );
    }
  }
});

test('generated leagues: most teams sit near or above the salary floor', () => {
  // Five-seed reference (14-man rosters, capScale 1): median payroll ~135M
  // (96% of the 140M cap), ~10.4/30 teams below the 126M floor and ~2.8/30
  // below 85% of it. Before half-ask young pricing: 123.5M median, 16.8/30
  // below the floor and 7.4/30 below 85%.
  let belowFloor = 0;
  const medians: number[] = [];
  for (const seed of SEEDS) {
    const payrolls = withSeededRandom(seed, () => {
      const teams = generateLeagueTeams(30);
      const players = dealLeaguePlayers(teams, 14, 50, { capScale: 1 });
      return teams.map((t) => getTeamPayroll(t.id, players, teams));
    });
    const floor = getSalaryFloor(CAP);
    belowFloor += payrolls.filter((p) => p < floor).length;
    const sorted = [...payrolls].sort((a, b) => a - b);
    medians.push(sorted[Math.floor(sorted.length / 2)]);
  }
  const avgBelow = belowFloor / SEEDS.length;
  assert.ok(avgBelow <= 12, `below-floor average ${avgBelow.toFixed(1)}/30`);
  const avgMedian = medians.reduce((s, m) => s + m, 0) / medians.length;
  assert.ok(avgMedian >= 130_000_000, `median payroll ${(avgMedian / 1e6).toFixed(1)}M`);
  assert.ok(avgMedian <= 142_000_000, `median payroll ${(avgMedian / 1e6).toFixed(1)}M over cap`);
});
