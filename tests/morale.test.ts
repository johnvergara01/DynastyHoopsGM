/// <reference types="node" />
/**
 * Morale and chemistry tests (src/engine/morale.ts).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyMoraleDay,
  CHEMISTRY_SIM_SWING,
  chemistrySimModifier,
  getMorale,
  MORALE_BASELINE,
  MORALE_DAILY_STEP,
  MORALE_REFUSAL_THRESHOLD,
  moraleAskFactor,
  moraleTarget,
  refusesContract,
  teamChemistryFromRoster,
} from '../src/engine/morale';
import { simulateGame } from '../src/engine/simulateGame';
import type { Player, Team } from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam, withSeededRandom } from './helpers';

test('getMorale: absent reads as 70 and values clamp to 0-100', () => {
  const base = makePlayer({ id: 'p1', teamId: 'T1', ovr: 75 });
  assert.equal(getMorale(base), MORALE_BASELINE);
  assert.equal(getMorale({ ...base, morale: 85 }), 85);
  assert.equal(getMorale({ ...base, morale: 140 }), 100);
  assert.equal(getMorale({ ...base, morale: -10 }), 0);
  assert.equal(getMorale({ ...base, morale: Number.NaN }), MORALE_BASELINE);
});

test('teamChemistryFromRoster: average of the rotation, top 8 fallback, empty baseline', () => {
  const p = (id: string, morale: number | undefined, minutes: number): Player => ({
    ...makePlayer({ id, teamId: 'T1', ovr: 75 }),
    morale,
    rotationMinutes: minutes,
  });
  assert.equal(teamChemistryFromRoster([]), MORALE_BASELINE);
  assert.equal(
    teamChemistryFromRoster([p('a', undefined, 30), p('b', undefined, 20)]),
    MORALE_BASELINE
  );
  // Only rotation players (minutes > 0) count.
  const withBench = [
    p('star', 90, 35),
    p('starter', 80, 30),
    p('bench', 20, 0),
    p('bench2', 10, 0),
  ];
  assert.equal(teamChemistryFromRoster(withBench), 85);
  // Nobody has rotation minutes: top 8 by minutes (all zero here) are averaged.
  const noRotation = [
    p('a', 60, 0),
    p('b', 80, 0),
    p('c', 100, 0),
  ];
  assert.equal(teamChemistryFromRoster(noRotation), 80);
});

test('chemistrySimModifier: exactly 1 at baseline and clamped to ±1.5%', () => {
  assert.equal(chemistrySimModifier(MORALE_BASELINE), 1);
  assert.equal(chemistrySimModifier(100), 1 + CHEMISTRY_SIM_SWING);
  assert.ok(Math.abs(chemistrySimModifier(40) - (1 - CHEMISTRY_SIM_SWING)) < 1e-12);
  assert.equal(chemistrySimModifier(0), 1 - CHEMISTRY_SIM_SWING);
  assert.equal(chemistrySimModifier(120), 1 + CHEMISTRY_SIM_SWING);
  assert.ok(chemistrySimModifier(85) > 1);
  assert.ok(chemistrySimModifier(55) < 1);
});

test('moraleAskFactor: 1 at baseline, at most ±30%, low morale asks more', () => {
  const base = makePlayer({ id: 'p1', teamId: 'T1', ovr: 75 });
  assert.equal(moraleAskFactor(base), 1);
  assert.equal(moraleAskFactor({ ...base, morale: 100 }), 0.82);
  assert.equal(moraleAskFactor({ ...base, morale: 20 }), 1.3);
  assert.equal(moraleAskFactor({ ...base, morale: 0 }), 1.3);
  assert.ok(moraleAskFactor({ ...base, morale: 85 }) < 1);
  assert.ok(moraleAskFactor({ ...base, morale: 55 }) > 1);
  // The penalty grows as morale falls: 40 asks more than 55, 25 more than 40.
  assert.ok(moraleAskFactor({ ...base, morale: 40 }) > moraleAskFactor({ ...base, morale: 55 }));
  assert.ok(moraleAskFactor({ ...base, morale: 25 }) > moraleAskFactor({ ...base, morale: 40 }));
});

test('refusesContract: true at or below the threshold, false above it', () => {
  const base = makePlayer({ id: 'p1', teamId: 'T1', ovr: 75 });
  assert.equal(refusesContract(base), false);
  assert.equal(refusesContract({ ...base, morale: MORALE_REFUSAL_THRESHOLD + 1 }), false);
  assert.equal(refusesContract({ ...base, morale: MORALE_REFUSAL_THRESHOLD }), true);
  assert.equal(refusesContract({ ...base, morale: MORALE_REFUSAL_THRESHOLD - 1 }), true);
  assert.equal(refusesContract({ ...base, morale: 0 }), true);
});

test('moraleTarget: winning helps, losing hurts, zero minutes hurts, free agents neutral', () => {
  const player: Player = { ...makePlayer({ id: 'p1', teamId: 'T1', ovr: 75 }), rotationMinutes: 30 };
  const winner: Team = { ...makeTeam('T1'), wins: 55, losses: 27 };
  const loser: Team = { ...makeTeam('T1'), wins: 20, losses: 62 };
  assert.ok(moraleTarget(player, winner) > MORALE_BASELINE);
  assert.ok(moraleTarget(player, loser) < MORALE_BASELINE);
  assert.equal(moraleTarget(player, undefined), MORALE_BASELINE);

  const benched: Player = { ...player, rotationMinutes: 0 };
  assert.ok(moraleTarget(benched, winner) < moraleTarget(player, winner));
  assert.ok(moraleTarget(benched, { ...makeTeam('T1'), wins: 0, losses: 0 }) < MORALE_BASELINE);
});

test('applyMoraleDay: winning raises morale, losing lowers it, changes are small and bound', () => {
  const young = { ...makePlayer({ id: 'p1', teamId: 'T1', ovr: 75 }), rotationMinutes: 30, morale: 70 };
  const winnerTeam: Team = { ...makeTeam('T1'), wins: 55, losses: 27 };
  const winSnap = makeSnapshotShell([winnerTeam], [young]);
  const winNext = applyMoraleDay(winSnap);
  const winMorale = getMorale(winNext.players[0]);
  assert.ok(winMorale > 70, `winning team morale rises (got ${winMorale})`);
  assert.ok(winMorale - 70 <= MORALE_DAILY_STEP);

  const loserTeam: Team = { ...makeTeam('T1'), wins: 20, losses: 62 };
  const loseSnap = makeSnapshotShell([loserTeam], [{ ...young, morale: 70 }]);
  const loseNext = applyMoraleDay(loseSnap);
  assert.ok(getMorale(loseNext.players[0]) < 70, 'losing team morale falls');

  // Zero rotation minutes is worse than heavy minutes on the same team.
  // Morale moves at most 2 points a day, so give it several days to separate.
  const bench = { ...young, id: 'p2', rotationMinutes: 0 };
  let twoSnap = makeSnapshotShell([loserTeam], [{ ...young, morale: 70 }, bench]);
  for (let day = 0; day < 10; day++) twoSnap = applyMoraleDay(twoSnap);
  assert.ok(getMorale(twoSnap.players[1]) < getMorale(twoSnap.players[0]));

  // Morale stays inside 0-100 even from extremes.
  const extremeSnap = makeSnapshotShell([loserTeam], [{ ...young, morale: 1 }]);
  const extreme = applyMoraleDay(extremeSnap);
  assert.ok(getMorale(extreme.players[0]) >= 0);
});

test('applyMoraleDay: free agents drift to 70 and the input is not mutated', () => {
  const fa: Player = { ...makePlayer({ id: 'fa1', teamId: null, ovr: 75, age: 28 }), morale: 40 };
  const team = makeTeam('T1');
  const snap = makeSnapshotShell([team], [fa]);
  const before = JSON.stringify(snap);
  const next = applyMoraleDay(snap);
  assert.equal(JSON.stringify(snap), before, 'input snapshot is not mutated');
  const morale = getMorale(next.players[0]);
  assert.ok(morale > 40 && morale <= 42, `free agent drifts up by at most 2 (got ${morale})`);

  // Deterministic: the same input gives the same output.
  assert.deepEqual(applyMoraleDay(snap), next);

  // Running repeatedly reaches the baseline, never past it.
  let cur = next;
  for (let i = 0; i < 40; i++) cur = applyMoraleDay(cur);
  assert.equal(getMorale(cur.players[0]), MORALE_BASELINE);
});

test('players without a morale value keep the baseline when their target is neutral', () => {
  const p = { ...makePlayer({ id: 'p1', teamId: 'T1', ovr: 75 }), rotationMinutes: 30 };
  // 0-0 team: neutral record; 75 OVR expects ~10.5 minutes, so 30 minutes is a plus.
  const neutral = makeSnapshotShell([makeTeam('T1')], [p]);
  const out = applyMoraleDay(neutral);
  assert.ok(getMorale(out.players[0]) >= MORALE_BASELINE);
});

test('simulateGame: high chemistry gives a small, repeatable edge over low chemistry', () => {
  const build = (morale: number) => {
    const team = makeTeam(morale > 70 ? 'HOM' : 'AWY', { city: 'Test', name: 'Town' });
    const roster: Player[] = [];
    for (let i = 0; i < 8; i++) {
      const base = makePlayer({
        id: `${team.id.toLowerCase()}-p${i + 1}`,
        teamId: team.id,
        pos: (['PG', 'SG', 'SF', 'PF', 'C'] as const)[i % 5],
        ovr: 75,
        age: 26,
        jersey: i + 1,
      });
      roster.push({
        ...base,
        rotationMinutes: i < 5 ? 34 - i * 2 : Math.max(4, 18 - (i - 5) * 3),
        morale,
      });
    }
    team.startingLineupIds = [...roster]
      .sort((a, b) => b.rotationMinutes - a.rotationMinutes)
      .slice(0, 5)
      .map((x) => x.id);
    return { team, roster };
  };
  const home = build(95);
  const away = build(45);

  let homeWins = 0;
  const games = 80;
  for (let seed = 1; seed <= games; seed++) {
    const sim = withSeededRandom(seed, () =>
      simulateGame(home.team, away.team, home.roster, away.roster)
    );
    if (sim.homeScore > sim.awayScore) homeWins += 1;
  }
  assert.ok(homeWins > games * 0.5, `happy team should win more often (won ${homeWins}/${games})`);

  // Same seed, same result with morale set.
  const a = withSeededRandom(7, () => simulateGame(home.team, away.team, home.roster, away.roster));
  const b = withSeededRandom(7, () => simulateGame(home.team, away.team, home.roster, away.roster));
  assert.deepEqual(a, b);
});
