/// <reference types="node" />
/**
 * In-season training focus tests (src/engine/training.ts).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyTrainingProgress,
  DEFAULT_TRAINING_INTENSITY,
  suggestedTraining,
  isRestingTeam,
  isTrainingFocus,
  isTrainingIntensity,
  normalizeTrainingFocus,
  normalizeTrainingIntensity,
  TRAINING_FOCUSES,
  TRAINING_FATIGUE_COST,
  TRAINING_FOCUS_RATINGS,
  TRAINING_INTENSITIES,
  TRAINING_INTENSITY_CONFIG,
  TRAINING_TICK_GAIN,
  trainingGapChanceFactor,
  trainingGapGainCap,
} from '../src/engine/training';
import type { LeagueSnapshot, Player, PlayerRatings, Team } from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

const RATING_KEYS = Object.keys(
  makePlayer({ id: 'x', teamId: 'T1', ovr: 70 }).ratings
) as (keyof PlayerRatings)[];

function snapAt(teams: Team[], players: Player[], day: number, seasonYear = 2026): LeagueSnapshot {
  const shell = makeSnapshotShell(teams, players);
  return { ...shell, league: { ...shell.league, currentGameDay: day, seasonYear } };
}

test('training focus metadata: Balanced plus three area focuses and a validator', () => {
  assert.deepEqual(
    TRAINING_FOCUSES.map((f) => f.value),
    ['balanced', 'offense', 'defense', 'athleticism']
  );
  for (const f of TRAINING_FOCUSES) {
    assert.ok(f.label.length > 0 && f.description.length > 0);
    assert.equal(isTrainingFocus(f.value), true);
  }
  assert.equal(TRAINING_FOCUSES.find((f) => f.value === 'balanced')?.label, 'Balanced');
  assert.equal(isTrainingFocus('balanced'), true, 'balanced is a real focus now');
  assert.equal(isTrainingFocus('none'), false, 'no-focus is internal, not a selectable focus');
  assert.equal(isTrainingFocus('conditioning'), false, 'conditioning was merged into athleticism');
  assert.equal(isTrainingFocus('shooting'), false);
  assert.equal(isTrainingFocus(undefined), false);
  assert.equal(isTrainingFocus(42), false);
});

test('training intensity metadata: Rest plus three intensities, medium default, ordered cost', () => {
  assert.deepEqual(
    TRAINING_INTENSITIES.map((i) => i.value),
    ['rest', 'low', 'medium', 'high']
  );
  for (const i of TRAINING_INTENSITIES) {
    assert.ok(i.label.length > 0 && i.description.length > 0);
    assert.equal(isTrainingIntensity(i.value), true);
  }
  assert.equal(TRAINING_INTENSITIES.find((i) => i.value === 'rest')?.label, 'Rest');
  assert.equal(isTrainingIntensity('extreme'), false);
  assert.equal(isTrainingIntensity(undefined), false);
  assert.equal(DEFAULT_TRAINING_INTENSITY, 'medium');
  const team = makeTeam('T1');
  assert.equal(normalizeTrainingIntensity(team), 'medium');
  assert.equal(normalizeTrainingIntensity({ ...team, trainingIntensity: 'high' }), 'high');
  assert.equal(
    normalizeTrainingIntensity({ ...team, trainingIntensity: 'bogus' as Team['trainingIntensity'] }),
    'medium'
  );
  const c = TRAINING_INTENSITY_CONFIG;
  assert.ok(c.low.chancePercent < c.medium.chancePercent && c.medium.chancePercent < c.high.chancePercent);
  assert.ok(c.low.maxGain < c.medium.maxGain && c.medium.maxGain < c.high.maxGain);
  assert.ok(c.low.fatigueCost < c.medium.fatigueCost && c.medium.fatigueCost < c.high.fatigueCost);
  assert.equal(TRAINING_TICK_GAIN, c.medium.maxGain);
  assert.equal(TRAINING_FATIGUE_COST, c.medium.fatigueCost);
  // High is the big-gain option (up to +5); every rostered player takes the
  // block's fatigue cost, and High has the largest cost.
  assert.equal(c.high.maxGain, 5);
  assert.deepEqual(
    [c.low.fatigueCost, c.medium.fatigueCost, c.high.fatigueCost],
    [2, 7, 18]
  );
  assert.equal(c.rest.chancePercent, 0);
  assert.equal(c.rest.maxGain, 0);
  assert.equal(c.rest.fatigueCost, 0);
});

test('isRestingTeam: absent focus or rest intensity rests; a real focus with Medium does not', () => {
  const team = makeTeam('T1');
  assert.equal(isRestingTeam(team), true, 'absent focus is no focus (Rest)');
  assert.equal(
    isRestingTeam({ ...team, trainingFocus: 'none' as const, trainingIntensity: 'medium' as const }),
    true
  );
  assert.equal(
    isRestingTeam({ ...team, trainingFocus: 'offense' as const, trainingIntensity: 'rest' as const }),
    true
  );
  assert.equal(
    isRestingTeam({ ...team, trainingFocus: 'offense' as const, trainingIntensity: 'medium' as const }),
    false
  );
  assert.equal(
    isRestingTeam({ ...team, trainingFocus: 'balanced' as const, trainingIntensity: 'medium' as const }),
    false,
    'Balanced is a real focus now, so Medium trains it'
  );
});

test('Rest intensity turns training off even when a focus is set', () => {
  const team: Team = {
    ...makeTeam('T1'),
    trainingFocus: 'offense',
    trainingIntensity: 'rest',
  };
  const player: Player = {
    ...makePlayer({ id: 'rest-1', teamId: 'T1', ovr: 66, pot: 95, age: 20, yearsPro: 1 }),
    fatigue: 10,
    rotationMinutes: 24,
  };
  const snap = snapAt([team], [player], 10);
  const out = applyTrainingProgress(snap);
  assert.equal(out, snap, 'Rest returns the snapshot unchanged');
  assert.equal(out.players[0].fatigue, 10);
});

test('gap helpers: gain chance and gain cap shrink as the gap to potential shrinks', () => {
  assert.equal(trainingGapChanceFactor(0), 0);
  assert.equal(trainingGapChanceFactor(1), 0.2);
  assert.equal(trainingGapChanceFactor(2), 0.2);
  assert.ok(Math.abs(trainingGapChanceFactor(6) - 0.5) < 1e-9);
  assert.equal(trainingGapChanceFactor(12), 1);
  assert.equal(trainingGapChanceFactor(25), 1);
  assert.equal(trainingGapGainCap(0), 0);
  assert.equal(trainingGapGainCap(1), 1);
  assert.equal(trainingGapGainCap(2), 1);
  assert.equal(trainingGapGainCap(3), 2);
  assert.equal(trainingGapGainCap(9), 5);
  assert.equal(trainingGapGainCap(14), 7);
});

test('normalizeTrainingFocus: absent or invalid values fall back to none; legacy conditioning maps to athleticism', () => {
  const team = makeTeam('T1');
  assert.equal(normalizeTrainingFocus(team), 'none');
  assert.equal(normalizeTrainingFocus({ ...team, trainingFocus: 'defense' }), 'defense');
  assert.equal(normalizeTrainingFocus({ ...team, trainingFocus: 'balanced' }), 'balanced');
  assert.equal(
    normalizeTrainingFocus({ ...team, trainingFocus: 'bogus' as Team['trainingFocus'] }),
    'none'
  );
  assert.equal(
    normalizeTrainingFocus({ ...team, trainingFocus: 'conditioning' as Team['trainingFocus'] }),
    'athleticism'
  );
});

test('teams with no focus get no training gains', () => {
  const team = makeTeam('T1');
  const player: Player = {
    ...makePlayer({ id: 'young-1', teamId: 'T1', ovr: 70, pot: 90, age: 20, yearsPro: 1 }),
    rotationMinutes: 24,
  };
  const snap = snapAt([team], [player], 10);
  const out = applyTrainingProgress(snap);
  assert.equal(out, snap, 'no-focus snapshot is returned unchanged');
  assert.deepEqual(out.players[0].ratings, player.ratings);
});

test('focused training raises only the focus group for any player below his potential', () => {
  const focus = 'offense' as const;
  const team: Team = { ...makeTeam('T1'), trainingFocus: focus };
  const young: Player = {
    ...makePlayer({ id: 'young-1', teamId: 'T1', ovr: 70, pot: 90, age: 20, yearsPro: 1 }),
    rotationMinutes: 24,
  };
  const veteran: Player = {
    ...makePlayer({ id: 'vet-1', teamId: 'T1', ovr: 68, pot: 78, age: 33, yearsPro: 13 }),
    rotationMinutes: 24,
  };
  const atCeiling: Player = {
    ...makePlayer({ id: 'max-1', teamId: 'T1', ovr: 80, pot: 80, age: 20, yearsPro: 1 }),
    rotationMinutes: 24,
  };
  const freeAgent: Player = {
    ...makePlayer({ id: 'fa-1', teamId: null, ovr: 70, pot: 90, age: 22, yearsPro: 1 }),
    rotationMinutes: 0,
  };

  const allowed = new Set<string>(TRAINING_FOCUS_RATINGS[focus]);
  let cur = snapAt([team], [young, veteran, atCeiling, freeAgent], 10);
  const startRatings = cur.players.map((p) => ({ ...p.ratings }));
  let totalYoungGain = 0;
  let totalVeteranGain = 0;

  for (let day = 10; day <= 120; day += 10) {
    const before = cur;
    const next = applyTrainingProgress(snapAt([team], cur.players, day));
    for (let i = 0; i < next.players.length; i++) {
      const prev = before.players[i].ratings;
      const now = next.players[i].ratings;
      const id = next.players[i].id;
      let gained = 0;
      for (const key of RATING_KEYS) {
        if (key === 'overall') continue;
        const delta = now[key] - prev[key];
        assert.ok(delta >= 0, `${id}.${key} never decreases`);
        if (delta > 0) {
          assert.ok(allowed.has(key), `only ${focus} ratings change (saw ${key})`);
          assert.equal(delta, 1, `each rating gains at most 1 per tick (${key})`);
          gained += delta;
        }
      }
      assert.ok(
        gained <= TRAINING_TICK_GAIN,
        `${id} gains at most ${TRAINING_TICK_GAIN} per tick (got ${gained})`
      );
      // Eligible players (young or veteran) develop until they reach their
      // ceiling. At-ceiling players never improve but still take the team's
      // practice fatigue; free agents (no team) change in no way at all.
      if (id === 'fa-1') {
        assert.equal(gained, 0, `${id} should not develop`);
        assert.deepEqual(now, prev);
        assert.deepEqual(next.players[i], before.players[i], 'free agents do not train or tire');
      } else if (id === 'max-1') {
        assert.equal(gained, 0, `${id} should not develop`);
        assert.deepEqual(now, prev);
        assert.equal(
          next.players[i].fatigue,
          before.players[i].fatigue + TRAINING_FATIGUE_COST,
          'at-ceiling players still take the team practice fatigue'
        );
      } else {
        assert.ok(now.overall >= prev.overall, 'overall never decreases');
        assert.ok(
          now.overall <= before.players[i].ratings.potential,
          'overall stays at or under potential'
        );
        if (id === 'young-1') totalYoungGain += gained;
        else totalVeteranGain += gained;
      }
      assert.ok(now.overall >= startRatings[i].overall, 'overall never drops below start');
    }
    cur = next;
  }

  assert.ok(totalYoungGain > 0, 'the young player develops below his potential');
  assert.ok(totalVeteranGain > 0, 'a veteran below his potential also develops');
  assert.ok(
    cur.players[0].ratings.overall <= young.ratings.potential &&
      cur.players[1].ratings.overall <= veteran.ratings.potential,
    'overall is capped at potential'
  );
});

test('athleticism trains speed, strength, vertical, hustle and stamina; durability never trains', () => {
  assert.deepEqual(
    [...TRAINING_FOCUS_RATINGS.athleticism].sort(),
    ['hustle', 'speed', 'stamina', 'strength', 'vertical']
  );
  for (const focus of Object.keys(TRAINING_FOCUS_RATINGS) as (keyof typeof TRAINING_FOCUS_RATINGS)[]) {
    assert.ok(
      !TRAINING_FOCUS_RATINGS[focus].includes('durability'),
      `${focus} must not improve durability`
    );
  }
});

test('training intensity: higher intensity gives more gains and more fatigue', () => {
  const base: Player = {
    ...makePlayer({ id: 'inten-1', teamId: 'T1', ovr: 66, pot: 99, age: 20, yearsPro: 1 }),
    fatigue: 0,
    rotationMinutes: 24,
  };
  const run = (intensity: 'low' | 'medium' | 'high') => {
    const team: Team = {
      ...makeTeam('T1'),
      trainingFocus: 'offense',
      trainingIntensity: intensity,
    };
    let snap = snapAt([team], [base], 10, 2026);
    let gains = 0;
    let fatigueAdded = 0;
    for (let day = 10; day <= 200; day += 10) {
      const next = applyTrainingProgress({
        ...snap,
        league: { ...snap.league, currentGameDay: day },
      });
      const before = snap.players[0];
      const after = next.players[0];
      for (const key of RATING_KEYS) {
        if (key === 'overall' || key === 'potential') continue;
        gains += after.ratings[key] - before.ratings[key];
      }
      fatigueAdded += after.fatigue - before.fatigue;
      // Reset fatigue so the 100 cap cannot hide the cost difference.
      snap = { ...next, players: [{ ...after, fatigue: 0 }] };
    }
    return { gains, fatigueAdded };
  };
  const low = run('low');
  const medium = run('medium');
  const high = run('high');
  assert.ok(low.gains > 0, 'low intensity still develops players');
  assert.ok(low.gains <= medium.gains, `low ${low.gains} <= medium ${medium.gains}`);
  assert.ok(medium.gains <= high.gains, `medium ${medium.gains} <= high ${high.gains}`);
  assert.ok(high.gains > low.gains, `high ${high.gains} > low ${low.gains}`);
  assert.ok(low.fatigueAdded < medium.fatigueAdded, 'medium costs more fatigue than low');
  assert.ok(medium.fatigueAdded < high.fatigueAdded, 'high costs more fatigue than medium');
});

test('high intensity gives every rostered player +18 fatigue per block, including at-ceiling players', () => {
  const highTeam: Team = {
    ...makeTeam('T1'),
    trainingFocus: 'offense',
    trainingIntensity: 'high',
  };
  const eligible = (id: string): Player => ({
    ...makePlayer({ id, teamId: 'T1', ovr: 66, pot: 99, age: 20, yearsPro: 1 }),
    fatigue: 0,
    rotationMinutes: 24,
  });
  const atCeiling = (id: string): Player => ({
    ...makePlayer({ id, teamId: 'T1', ovr: 80, pot: 80, age: 20, yearsPro: 1 }),
    fatigue: 0,
    rotationMinutes: 24,
  });
  let snap = snapAt([highTeam], [eligible('high-1'), atCeiling('high-max')], 10);
  let sawNoGain = false;
  const gainedAny = (a: Player, b: Player) =>
    RATING_KEYS.some((k) => k !== 'potential' && a.ratings[k] !== b.ratings[k]);

  for (let day = 10; day <= 200; day += 10) {
    const before = snap;
    const next = applyTrainingProgress({
      ...snap,
      league: { ...snap.league, currentGameDay: day },
    });
    const highBefore = before.players[0];
    const highAfter = next.players[0];
    const maxedBefore = before.players[1];
    const maxedAfter = next.players[1];

    if (!gainedAny(highBefore, highAfter)) sawNoGain = true;
    assert.equal(highAfter.fatigue, highBefore.fatigue + 18, 'high costs +18 every block');
    assert.equal(maxedAfter.fatigue, maxedBefore.fatigue + 18, 'at-ceiling players still get +18');
    assert.deepEqual(maxedAfter.ratings, maxedBefore.ratings, 'at-ceiling players never gain ratings');

    // Reset fatigue so the 100 cap cannot hide the per-block cost.
    snap = { ...next, players: next.players.map((p) => ({ ...p, fatigue: 0 })) };
  }
  assert.ok(sawNoGain, 'at least one high block gains nothing');
});

test('all three focuses stay inside their own rating groups', () => {
  for (const focus of ['offense', 'defense', 'athleticism'] as const) {
    const team: Team = { ...makeTeam('T1'), trainingFocus: focus };
    const player: Player = {
      ...makePlayer({ id: `${focus}-young`, teamId: 'T1', ovr: 68, pot: 95, age: 21, yearsPro: 1 }),
      rotationMinutes: 28,
    };
    const allowed = new Set<string>(TRAINING_FOCUS_RATINGS[focus]);
    const initial = { ...player.ratings };
    let sawGain = false;
    for (let day = 10; day <= 80; day += 10) {
      const next = applyTrainingProgress(snapAt([team], [player], day, 2027));
      for (const key of RATING_KEYS) {
        if (key === 'overall' || key === 'potential') continue;
        if (next.players[0].ratings[key] !== initial[key]) {
          sawGain = true;
          assert.ok(allowed.has(key), `${focus} must not change ${key}`);
          assert.ok(next.players[0].ratings[key] > initial[key], 'only increases');
        }
      }
      assert.ok(next.players[0].ratings.overall <= player.ratings.potential);
    }
    // Across 8 ticks a low-rated young player on a focused team should gain
    // something (deterministic seeds; if this ever flakes, the hash gate is
    // too strict).
    assert.ok(sawGain, `${focus} focus produces at least some gain`);
  }
});

test('focused training tires every rostered player, even with no rating gain; no-focus teams do not', () => {
  const team: Team = { ...makeTeam('T1'), trainingFocus: 'defense' };
  const young: Player = {
    ...makePlayer({ id: 'fatigue-1', teamId: 'T1', ovr: 70, pot: 90, age: 20, yearsPro: 1 }),
    fatigue: 10,
    rotationMinutes: 24,
  };
  const atCeiling: Player = {
    ...makePlayer({ id: 'fatigue-max', teamId: 'T1', ovr: 80, pot: 80, age: 29, yearsPro: 8 }),
    fatigue: 0,
    rotationMinutes: 0,
  };
  let sawGainBlock = false;
  let sawNoGainBlock = false;
  let cur = snapAt([team], [young, atCeiling], 10);
  for (let day = 10; day <= 80; day += 10) {
    const next = applyTrainingProgress({ ...cur, league: { ...cur.league, currentGameDay: day } });
    const yBefore = cur.players[0];
    const yAfter = next.players[0];
    assert.equal(yAfter.fatigue, yBefore.fatigue + TRAINING_FATIGUE_COST);
    assert.ok(yAfter.fatigue <= 100, 'fatigue is capped at 100');
    const gained = RATING_KEYS.some(
      (k) => k !== 'overall' && k !== 'potential' && yAfter.ratings[k] !== yBefore.ratings[k]
    );
    if (gained) sawGainBlock = true;
    else sawNoGainBlock = true;

    // At-ceiling players gain nothing but still practice with the team.
    const mBefore = cur.players[1];
    const mAfter = next.players[1];
    assert.deepEqual(mAfter.ratings, mBefore.ratings);
    assert.equal(mAfter.fatigue, mBefore.fatigue + TRAINING_FATIGUE_COST);
    cur = next;
  }
  assert.ok(sawGainBlock, 'a developing player gains in some blocks');
  assert.ok(sawNoGainBlock, 'some blocks give no gain but still cost fatigue');

  const noFocusSnap = snapAt(
    [makeTeam('T2')],
    [
      { ...young, id: 'no-focus-1', teamId: 'T2' },
      { ...atCeiling, id: 'no-focus-2', teamId: 'T2' },
    ],
    10
  );
  const noFocus = applyTrainingProgress(noFocusSnap);
  assert.equal(noFocus, noFocusSnap, 'no-focus teams train no one and add no fatigue');
  assert.equal(noFocus.players[0].fatigue, 10);
});

test('near-ceiling players gain far less than players far from their potential', () => {
  const team: Team = {
    ...makeTeam('T1'),
    trainingFocus: 'offense',
    trainingIntensity: 'high',
  };
  const mk = (id: string, gap: number): Player => ({
    ...makePlayer({ id, teamId: 'T1', ovr: 66, pot: 66 + gap, age: 22, yearsPro: 1 }),
    rotationMinutes: 28,
  });
  const near = Array.from({ length: 12 }, (_, i) => mk(`near-${i}`, 2));
  const far = Array.from({ length: 12 }, (_, i) => mk(`far-${i}`, 15));
  let cur = snapAt([team], [...near, ...far], 10, 2026);
  for (let day = 10; day <= 170; day += 10) {
    cur = applyTrainingProgress({
      ...cur,
      league: { ...cur.league, currentGameDay: day },
    });
  }
  let nearGain = 0;
  let farGain = 0;
  const base = new Map([...near, ...far].map((p) => [p.id, p.ratings]));
  for (const p of cur.players) {
    const start = base.get(p.id);
    if (!start) continue;
    let gained = 0;
    for (const key of RATING_KEYS) {
      if (key === 'overall' || key === 'potential') continue;
      gained += p.ratings[key] - start[key];
    }
    if (p.id.startsWith('near-')) nearGain += gained;
    else farGain += gained;
  }
  assert.ok(farGain > 0, 'players far from their ceiling still develop');
  assert.ok(
    nearGain * 2 < farGain,
    `near-ceiling gains (${nearGain}) should be much lower than high-gap gains (${farGain})`
  );
});

test('balanced focus spreads gains across offense, defense and athleticism', () => {
  const team: Team = {
    ...makeTeam('T1'),
    trainingFocus: 'balanced',
    trainingIntensity: 'high',
  };
  const player: Player = {
    ...makePlayer({ id: 'balanced-focus-1', teamId: 'T1', ovr: 66, pot: 95, age: 22, yearsPro: 1 }),
    rotationMinutes: 28,
  };
  const areas: Record<'offense' | 'defense' | 'athleticism', Set<string>> = {
    offense: new Set(TRAINING_FOCUS_RATINGS.offense),
    defense: new Set(TRAINING_FOCUS_RATINGS.defense),
    athleticism: new Set(TRAINING_FOCUS_RATINGS.athleticism),
  };
  const seenAreas = new Set<string>();
  const startDurability = player.ratings.durability;
  let cur = snapAt([team], [player], 10, 2028);
  for (let day = 10; day <= 120; day += 10) {
    const next = applyTrainingProgress({
      ...cur,
      league: { ...cur.league, currentGameDay: day },
    });
    const before = cur.players[0].ratings;
    const after = next.players[0].ratings;
    let gained = 0;
    for (const key of RATING_KEYS) {
      if (key === 'overall' || key === 'potential') continue;
      const delta = after[key] - before[key];
      assert.ok(delta >= 0, `${key} never decreases`);
      if (delta > 0) {
        assert.equal(delta, 1, `each rating gains at most 1 per block (${key})`);
        gained += delta;
        const area = (Object.keys(areas) as (keyof typeof areas)[]).find((a) =>
          areas[a].has(key)
        );
        assert.ok(area, `${key} is a trainable rating`);
        seenAreas.add(area);
      }
    }
    assert.ok(
      gained <= TRAINING_INTENSITY_CONFIG.high.maxGain,
      `balanced block gains stay within the intensity cap (got ${gained})`
    );
    assert.ok(after.overall <= player.ratings.potential, 'overall stays at or under potential');
    cur = next;
  }
  assert.ok(
    seenAreas.has('offense') && seenAreas.has('defense') && seenAreas.has('athleticism'),
    `balanced training reached every area (saw ${[...seenAreas].join(', ')})`
  );
  assert.equal(cur.players[0].ratings.durability, startDurability, 'durability never trains');
});

test('training is deterministic for the same snapshot', () => {
  const team: Team = { ...makeTeam('T1'), trainingFocus: 'defense' };
  const player: Player = {
    ...makePlayer({ id: 'det-1', teamId: 'T1', ovr: 70, pot: 90, age: 20, yearsPro: 1 }),
    rotationMinutes: 24,
  };
  const snap = snapAt([team], [player], 30);
  const a = applyTrainingProgress(snap);
  const b = applyTrainingProgress(snap);
  assert.deepEqual(a, b);
});

test('training never mutates its input', () => {
  const team: Team = { ...makeTeam('T1'), trainingFocus: 'athleticism' };
  const player: Player = {
    ...makePlayer({ id: 'mut-1', teamId: 'T1', ovr: 70, pot: 90, age: 20, yearsPro: 1 }),
    rotationMinutes: 24,
  };
  const snap = snapAt([team], [player], 40);
  const before = JSON.stringify(snap);
  applyTrainingProgress(snap);
  assert.equal(JSON.stringify(snap), before);
});

test('suggestedTraining: picks intensity from roster quality and age, focus from the weakest rating group', () => {
  const mk = (
    id: string,
    ovr: number,
    age: number,
    skills: Partial<PlayerRatings>
  ): Player => {
    const p = makePlayer({ id, teamId: 'T1', ovr, age, pot: ovr + 10 });
    return { ...p, ratings: { ...p.ratings, ...skills } };
  };
  const lowDefense = {
    perimeterDefense: 40,
    interiorDefense: 40,
    steals: 40,
    blocks: 40,
    defensiveRebounding: 40,
    defenseIQ: 40,
  };
  const lowOffense = {
    finishing: 40,
    closeRange: 40,
    midRange: 40,
    threePoint: 40,
    passing: 40,
    ballHandling: 40,
    offenseIQ: 40,
  };
  const lowAthleticism = { speed: 40, strength: 40, vertical: 40, hustle: 40, stamina: 40 };

  // Young, weak roster: High intensity; Defense is the lowest group.
  assert.deepEqual(suggestedTraining([mk('y1', 70, 22, lowDefense), mk('y2', 68, 23, lowDefense)]), {
    focus: 'defense',
    intensity: 'high',
  });
  // Old, strong roster: Low intensity; Offense is the lowest group.
  assert.deepEqual(suggestedTraining([mk('o1', 80, 30, lowOffense), mk('o2', 78, 29, lowOffense)]), {
    focus: 'offense',
    intensity: 'low',
  });
  // Average roster: Medium intensity; Athleticism is the lowest group.
  assert.deepEqual(
    suggestedTraining([mk('a1', 74, 26, lowAthleticism), mk('a2', 74, 26, lowAthleticism)]),
    { focus: 'athleticism', intensity: 'medium' }
  );
  // Weak even though not young: still High.
  assert.equal(suggestedTraining([mk('w1', 72, 27, {})]).intensity, 'high');
  // Empty roster falls back to Offense / Medium.
  assert.deepEqual(suggestedTraining([]), { focus: 'offense', intensity: 'medium' });
});
