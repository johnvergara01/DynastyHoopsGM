/// <reference types="node" />
/**
 * Engine tests for roster-dependent team styles:
 *  - profileForRoster averages and safety on an empty roster
 *  - adjustedSkill removes overall talent; paceFit rewards legs and clamps
 *  - skillFit normalization bounds
 *  - style presets, labels and details cover all four offenses and defenses
 *  - offStyleOf/defStyleOf explicit vs legacy dial mapping
 *  - suggestedStrategy picks the identity that fits crafted rosters
 *  - coachNudge moves 20% per step, is deterministic and converges
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEF_PRESETS,
  DEF_STYLE_DETAILS,
  DEF_STYLE_LABELS,
  LEAGUE_MEAN_OVR,
  OFF_PRESETS,
  OFF_STYLE_DETAILS,
  OFF_STYLE_LABELS,
  adjustedSkill,
  coachNudge,
  defStyleOf,
  offStyleOf,
  paceFit,
  profileForRoster,
  profileForRotation,
  skillFit,
  strategyForStyles,
  suggestedStrategy,
} from '../src/engine/teamStyle';
import type { DefStyle, OffStyle } from '../src/engine/teamStyle';
import type { Player, PlayerRatings, TeamStrategy } from '../src/engine/types';
import { makePlayer } from './helpers';

const close = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) < eps, `${a} is not close to ${b}`);

test('rotation profile weights minutes and excludes injured players', () => {
  const starter = { ...makePlayer({ id: 'starter', teamId: 'T', ovr: 90 }), rotationMinutes: 30 };
  const bench = { ...makePlayer({ id: 'bench', teamId: 'T', ovr: 60 }), rotationMinutes: 10 };
  const hurt = { ...makePlayer({ id: 'hurt', teamId: 'T', ovr: 99,
    injury: { description: 'Sprain', daysRemaining: 4 } }), rotationMinutes: 40 };
  close(profileForRotation([starter, bench, hurt]).avgOvr, 82.5);
});

interface Spec {
  ovr: number;
  age?: number;
  skills?: Partial<PlayerRatings>;
}

function rosterOf(specs: Spec[]): Player[] {
  return specs.map((s, i) => {
    const p = makePlayer({ id: `p${i}`, teamId: 'T', pos: 'SG', ovr: s.ovr, age: s.age ?? 26 });
    return { ...p, ratings: { ...p.ratings, ...(s.skills ?? {}) } };
  });
}

const flatRoster = (
  n: number,
  ovr: number,
  skills: Partial<PlayerRatings> = {},
  age = 26
): Player[] => rosterOf(Array.from({ length: n }, () => ({ ovr, age, skills })));

test('profileForRoster: averages ratings, age, talent and star gap; empty roster is finite', () => {
  const players = rosterOf([
    { ovr: 60, age: 20, skills: { speed: 70 } },
    { ovr: 80, age: 32, skills: { speed: 80 } },
  ]);
  const p = profileForRoster(players);
  close(p.avgAge, 26);
  close(p.avgSpeed, 75);
  close(p.avgOvr, 70);
  // Top creator score (80) minus the roster mean overall (70).
  close(p.starGap, 10);
  // A low-creation star can score below the roster mean: starGap clamps at 0.
  const lowGap = profileForRoster(
    rosterOf([
      { ovr: 80, age: 26, skills: { ballHandling: 40, passing: 40 } },
      { ovr: 60, age: 26 },
    ])
  );
  assert.equal(lowGap.starGap, 0);

  // Empty roster: neutral profile (avg speed 76, stamina 72, age 27, skills at
  // the league mean), never NaN or Infinity and not an extreme style fit.
  const empty = profileForRoster([]);
  for (const [key, value] of Object.entries(empty)) {
    assert.ok(Number.isFinite(value), `${key} = ${value}`);
  }
  close(empty.avgSpeed, 76);
  close(empty.avgStamina, 72);
  close(empty.avgAge, 27);
  close(empty.starGap, 0);
  close(empty.avgOvr, LEAGUE_MEAN_OVR);
  close(empty.perimeterOff, LEAGUE_MEAN_OVR);
});

test('adjustedSkill removes overall talent; paceFit rewards legs and clamps; skillFit maps 60-86', () => {
  // Same skill edge over roster overall at two talent levels -> same adjusted value.
  const low = profileForRoster(flatRoster(10, 70, { speed: 80, stamina: 72 }));
  const high = profileForRoster(flatRoster(10, 80, { speed: 90, stamina: 82 }));
  close(adjustedSkill(low, 'avgSpeed'), 80 - 70 + LEAGUE_MEAN_OVR);
  close(adjustedSkill(high, 'avgSpeed'), adjustedSkill(low, 'avgSpeed'));
  close(adjustedSkill(high, 'avgStamina'), adjustedSkill(low, 'avgStamina'));

  // A roster with average skills at its overall level anchors on the league mean.
  const average = profileForRoster(flatRoster(10, 72));
  close(adjustedSkill(average, 'avgPassing'), LEAGUE_MEAN_OVR);

  // Young, fast legs score above 1; old, slow legs score below 1.
  const youngFast = profileForRoster(
    rosterOf(Array.from({ length: 10 }, () => ({ ovr: 75, age: 22, skills: { speed: 90, stamina: 88 } })))
  );
  const oldSlow = profileForRoster(
    rosterOf(Array.from({ length: 10 }, () => ({ ovr: 75, age: 36, skills: { speed: 68, stamina: 66 } })))
  );
  assert.ok(paceFit(youngFast) > 1);
  assert.ok(paceFit(oldSlow) < 1);
  assert.ok(paceFit(youngFast) <= 1.45 && paceFit(oldSlow) >= 0.55);

  // Extreme rosters clamp to the documented [0.55, 1.45] range.
  const rockets = profileForRoster(flatRoster(10, 60, { speed: 99, stamina: 99 }, 19));
  const anchors = profileForRoster(flatRoster(10, 90, { speed: 50, stamina: 50 }, 40));
  assert.equal(paceFit(rockets), 1.45);
  assert.equal(paceFit(anchors), 0.55);

  assert.equal(skillFit(60), 0);
  assert.equal(skillFit(73), 0.5);
  assert.equal(skillFit(86), 1);
  assert.equal(skillFit(40), 0);
  assert.equal(skillFit(99), 1);
});

test('style presets, labels and details cover all four offenses and defenses', () => {
  const offs = Object.keys(OFF_STYLE_DETAILS) as OffStyle[];
  const defs = Object.keys(DEF_STYLE_DETAILS) as DefStyle[];
  assert.deepEqual([...offs].sort(), ['heliocentric', 'motion', 'pace-space', 'pnr']);
  assert.deepEqual([...defs].sort(), ['blitz', 'drop', 'switch', 'zone']);

  for (const off of offs) {
    const d = OFF_STYLE_DETAILS[off];
    assert.ok(d.label.trim().length > 0, `${off} label`);
    for (const text of [d.pros, d.cons, d.idealFor]) {
      assert.ok(text.trim().length >= 10, `${off}: ${text}`);
    }
    assert.equal(OFF_STYLE_LABELS[off], d.label);
    assert.ok(OFF_PRESETS[off].pace >= 0 && OFF_PRESETS[off].pace <= 100);
    assert.ok(OFF_PRESETS[off].threePointRate >= 0 && OFF_PRESETS[off].threePointRate <= 100);
  }
  for (const def of defs) {
    const d = DEF_STYLE_DETAILS[def];
    assert.ok(d.label.trim().length > 0, `${def} label`);
    for (const text of [d.pros, d.cons, d.idealFor]) {
      assert.ok(text.trim().length >= 10, `${def}: ${text}`);
    }
    assert.equal(DEF_STYLE_LABELS[def], d.label);
    assert.ok(DEF_PRESETS[def].scheme >= 0 && DEF_PRESETS[def].scheme <= 100);
  }
  assert.equal(new Set(Object.values(OFF_STYLE_LABELS)).size, offs.length, 'offense labels are unique');
  assert.equal(new Set(Object.values(DEF_STYLE_LABELS)).size, defs.length, 'defense labels are unique');
  assert.deepEqual(Object.keys(DEF_PRESETS).sort(), [...defs].sort());

  // Strategy builder copies the exact preset values and both named identities.
  assert.deepEqual(strategyForStyles('pnr', 'zone'), {
    pace: OFF_PRESETS.pnr.pace,
    threePointRate: OFF_PRESETS.pnr.threePointRate,
    defensiveScheme: DEF_PRESETS.zone.scheme,
    offStyle: 'pnr',
    defStyle: 'zone',
  });
});

test('offStyleOf/defStyleOf honor explicit styles and map legacy dials to the nearest preset', () => {
  const explicit: TeamStrategy = {
    pace: OFF_PRESETS.motion.pace,
    threePointRate: OFF_PRESETS.motion.threePointRate,
    defensiveScheme: DEF_PRESETS.drop.scheme,
    offStyle: 'motion',
    defStyle: 'drop',
  };
  assert.equal(offStyleOf(explicit), 'motion');
  assert.equal(defStyleOf({ strategy: explicit }), 'drop');
  // Explicit identity wins even when the dials point at another preset.
  const mixed: TeamStrategy = {
    ...explicit,
    pace: OFF_PRESETS['pace-space'].pace,
    threePointRate: OFF_PRESETS['pace-space'].threePointRate,
  };
  assert.equal(offStyleOf(mixed), 'motion');

  // Legacy saves carry only dials: nearest preset wins.
  assert.equal(offStyleOf({ pace: 64, threePointRate: 52, defensiveScheme: 22 }), 'pnr');
  assert.equal(offStyleOf({ pace: 76, threePointRate: 74, defensiveScheme: 22 }), 'pace-space');
  assert.equal(defStyleOf({ strategy: { pace: 50, threePointRate: 50, defensiveScheme: 78 } }), 'switch');
  assert.equal(defStyleOf({ strategy: { pace: 50, threePointRate: 50, defensiveScheme: 87 } }), 'blitz');
  assert.equal(defStyleOf({ strategy: { pace: 50, threePointRate: 50, defensiveScheme: 34 } }), 'zone');
  assert.equal(defStyleOf({ strategy: { pace: 50, threePointRate: 50, defensiveScheme: 22 } }), 'drop');

  // No strategy at all still yields a valid identity.
  assert.ok(Object.keys(OFF_PRESETS).includes(offStyleOf(undefined)));
  assert.ok(Object.keys(DEF_PRESETS).includes(defStyleOf({})));
});

test('suggestedStrategy: crafted rosters get pace-space, motion and heliocentric plus a valid defense', () => {
  const expectValidDefense = (s: TeamStrategy) => {
    assert.ok(s.defStyle && Object.keys(DEF_PRESETS).includes(s.defStyle), `bad defStyle ${s.defStyle}`);
    assert.equal(s.defensiveScheme, DEF_PRESETS[s.defStyle as DefStyle].scheme);
  };

  // Fast legs + perimeter shooting + weak interior scoring.
  const paceProfile = profileForRoster(
    flatRoster(10, 72, {
      speed: 92,
      stamina: 90,
      threePoint: 95,
      finishing: 65,
      closeRange: 65,
      midRange: 65,
    })
  );
  const paceStrategy = suggestedStrategy(paceProfile);
  assert.equal(paceStrategy.offStyle, 'pace-space');
  assert.equal(paceStrategy.pace, OFF_PRESETS['pace-space'].pace);
  assert.equal(paceStrategy.threePointRate, OFF_PRESETS['pace-space'].threePointRate);
  expectValidDefense(paceStrategy);
  assert.deepEqual(suggestedStrategy(paceProfile), paceStrategy, 'same profile gives the same strategy');

  // High IQ, passing, modest legs and shooting -> Motion.
  const motionProfile = profileForRoster(
    flatRoster(10, 72, {
      passing: 95,
      offenseIQ: 95,
      defenseIQ: 95,
      threePoint: 78,
      speed: 68,
      stamina: 68,
      finishing: 68,
      closeRange: 68,
      midRange: 68,
    })
  );
  assert.equal(suggestedStrategy(motionProfile).offStyle, 'motion');

  // One elite creator over a league-average supporting cast -> Heliocentric.
  const helioProfile = profileForRoster([...flatRoster(9, 70), ...rosterOf([{ ovr: 95 }])]);
  const helioStrategy = suggestedStrategy(helioProfile);
  assert.equal(helioStrategy.offStyle, 'heliocentric');
  expectValidDefense(helioStrategy);

  // A plain roster still returns a complete strategy.
  const plain = suggestedStrategy(profileForRoster(flatRoster(10, 72)));
  assert.ok(plain.offStyle && Object.keys(OFF_PRESETS).includes(plain.offStyle));
  expectValidDefense(plain);
});

test('coachNudge moves each dial 20% toward the suggestion, is deterministic and converges', () => {
  const suggested = strategyForStyles('pace-space', 'blitz');
  const current: TeamStrategy = {
    pace: 50,
    threePointRate: 50,
    defensiveScheme: 50,
    offStyle: 'motion',
    defStyle: 'drop',
  };
  const before = JSON.stringify(current);
  const nudged = coachNudge(current, suggested);

  assert.equal(nudged.pace, 55);
  assert.equal(nudged.threePointRate, 55);
  assert.equal(nudged.defensiveScheme, 58);
  assert.equal(nudged.offStyle, 'pace-space');
  assert.equal(nudged.defStyle, 'blitz');
  assert.equal(JSON.stringify(current), before, 'input strategy is not mutated');
  assert.deepEqual(coachNudge(current, suggested), nudged, 'same result every run');

  // No starting strategy: starts from the neutral 50s and adopts the identities.
  const fresh = coachNudge(undefined, suggested);
  assert.equal(fresh.pace, 55);
  assert.equal(fresh.offStyle, 'pace-space');
  assert.equal(fresh.defStyle, 'blitz');

  // Repeated nudges approach the suggestion without overshooting; rounding can
  // stop within 2 points of the target dial.
  let s: TeamStrategy = { ...current };
  for (let i = 0; i < 100; i++) {
    const next = coachNudge(s, suggested);
    assert.ok(next.pace >= Math.min(s.pace, suggested.pace) && next.pace <= Math.max(s.pace, suggested.pace));
    assert.ok(
      next.threePointRate >= Math.min(s.threePointRate, suggested.threePointRate) &&
        next.threePointRate <= Math.max(s.threePointRate, suggested.threePointRate)
    );
    assert.ok(
      next.defensiveScheme >= Math.min(s.defensiveScheme, suggested.defensiveScheme) &&
        next.defensiveScheme <= Math.max(s.defensiveScheme, suggested.defensiveScheme)
    );
    s = next;
  }
  assert.ok(Math.abs(s.pace - suggested.pace) <= 2, `pace ${s.pace}`);
  assert.ok(Math.abs(s.threePointRate - suggested.threePointRate) <= 2, `three ${s.threePointRate}`);
  assert.ok(Math.abs(s.defensiveScheme - suggested.defensiveScheme) <= 2, `scheme ${s.defensiveScheme}`);
  assert.equal(s.offStyle, 'pace-space');
  assert.equal(s.defStyle, 'blitz');
});
