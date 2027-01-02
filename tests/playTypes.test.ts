/// <reference types="node" />
/**
 * Unit tests for the chain-of-events building blocks in
 * src/engine/simulation/playTypes.ts: play-type weights, transition odds,
 * zone shares and shot-quality judging.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BASE_HALF_COURT_WEIGHT,
  HALF_COURT_PLAY_TYPES,
  PLAY_TYPES,
  PLAY_TYPE_ZONE_SHARES,
  SHOT_ZONES,
  halfCourtPlayTypeWeights,
  judgeShot,
  shotQualityModifier,
  transitionChance,
  type PlayTypeContext,
  type ShotQualityContext,
  type TransitionContext,
} from '../src/engine/simulation/playTypes';

function baseCtx(over: Partial<PlayTypeContext> = {}): PlayTypeContext {
  return {
    offStyle: 'pace-space',
    defStyle: 'drop',
    threeRate: 50,
    perimeterShooting: 0.5,
    interiorScoring: 0.5,
    ballHandling: 0.5,
    passing: 0.5,
    speed: 0.5,
    postThreat: 0.5,
    rollThreat: 0.5,
    cutThreat: 0.5,
    screenThreat: 0.5,
    isoThreat: 0.5,
    ...over,
  };
}

function shotCtx(over: Partial<ShotQualityContext> = {}): ShotQualityContext {
  return {
    playType: 'spotUp',
    zone: 'three',
    passerRating: null,
    playmakerIQ: 0.5,
    helpDefense: 0.5,
    mismatch: 0,
    closeout: 0,
    clockPressure: 0,
    transitionDefense: 0.5,
    secondChance: false,
    heave: false,
    defStyle: 'drop',
    ...over,
  };
}

function transCtx(over: Partial<TransitionContext> = {}): TransitionContext {
  return {
    previousEnd: 'liveRebound',
    reboundZone: 'three',
    offPace: 50,
    offStyle: 'pace-space',
    speedFit: 0.5,
    defTransitionDefense: 0.5,
    defStyle: 'drop',
    playoff: false,
    ...over,
  };
}

test('play-type module exposes every play type and zone', () => {
  assert.equal(PLAY_TYPES.length, 11);
  assert.deepEqual(SHOT_ZONES, ['inside', 'close', 'mid', 'three']);
  assert.equal(HALF_COURT_PLAY_TYPES.length, 9);
  assert.ok(!(HALF_COURT_PLAY_TYPES as string[]).includes('transition'));
  assert.ok(!(HALF_COURT_PLAY_TYPES as string[]).includes('putback'));
  for (const type of HALF_COURT_PLAY_TYPES) {
    assert.ok(BASE_HALF_COURT_WEIGHT[type] > 0, `${type} base weight is positive`);
  }
});

test('half-court weights are positive, finite and react to style and roster', () => {
  const base = halfCourtPlayTypeWeights(baseCtx());
  for (const type of HALF_COURT_PLAY_TYPES) {
    assert.ok(Number.isFinite(base[type]), `${type} finite`);
    assert.ok(base[type] >= 0.05, `${type} positive`);
  }
  const iso = halfCourtPlayTypeWeights(baseCtx({ offStyle: 'heliocentric' }));
  const motion = halfCourtPlayTypeWeights(baseCtx({ offStyle: 'motion' }));
  assert.ok(iso.isolation > motion.isolation, 'heliocentric ball raises isolation');
  assert.ok(motion.cut > iso.cut, 'motion offense raises cuts');
  assert.ok(motion.offScreen > iso.offScreen, 'motion offense raises off-screen plays');
  const post = halfCourtPlayTypeWeights(baseCtx({ postThreat: 0.95 }));
  const noPost = halfCourtPlayTypeWeights(baseCtx({ postThreat: 0.05 }));
  assert.ok(post.postUp > noPost.postUp, 'a post threat raises post-ups');
  const zone = halfCourtPlayTypeWeights(baseCtx({ defStyle: 'zone' }));
  const drop = halfCourtPlayTypeWeights(baseCtx({ defStyle: 'drop' }));
  assert.ok(zone.spotUp > drop.spotUp, 'a zone gives up more spot-ups');
  assert.ok(zone.isolation < drop.isolation, 'a zone takes away isolation');
});

test('zone shares for every play type sum to one', () => {
  for (const type of PLAY_TYPES) {
    const shares = PLAY_TYPE_ZONE_SHARES[type];
    for (const zone of SHOT_ZONES) {
      assert.ok(shares[zone] >= 0 && shares[zone] <= 1, `${type}.${zone} in range`);
    }
    const sum = SHOT_ZONES.reduce((acc, zone) => acc + shares[zone], 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, `${type} zone shares sum to ${sum}`);
  }
  assert.ok(
    PLAY_TYPE_ZONE_SHARES.spotUp.three > PLAY_TYPE_ZONE_SHARES.spotUp.inside,
    'spot-ups are mostly threes'
  );
  assert.ok(
    PLAY_TYPE_ZONE_SHARES.putback.inside > PLAY_TYPE_ZONE_SHARES.putback.three,
    'putbacks are mostly at the rim'
  );
});

test('transition chance follows the chain of events', () => {
  const steal = transitionChance(transCtx({ previousEnd: 'steal' }));
  const longRebound = transitionChance(transCtx({ reboundZone: 'three' }));
  const shortRebound = transitionChance(transCtx({ reboundZone: 'inside' }));
  const make = transitionChance(transCtx({ previousEnd: 'make' }));
  const dead = transitionChance(transCtx({ previousEnd: 'deadBall' }));
  assert.ok(steal > longRebound, 'steals push more fast breaks than long rebounds');
  assert.ok(longRebound > shortRebound, 'long rebounds start more breaks than short ones');
  assert.ok(shortRebound > make, 'live rebounds beat made baskets');
  assert.ok(make < 0.05, 'made baskets almost never start a fast break');
  assert.equal(dead, 0, 'a dead ball starts no transition');
  for (const value of [steal, longRebound, shortRebound, make]) {
    assert.ok(value >= 0 && value <= 0.95, `chance ${value} in 0..0.95`);
  }

  const fast = transitionChance(transCtx({ offPace: 95, speedFit: 0.95 }));
  const slow = transitionChance(transCtx({ offPace: 10, offStyle: 'heliocentric', speedFit: 0.1 }));
  assert.ok(fast > slow, 'pace and speed raise transition chances');

  const goodDef = transitionChance(transCtx({ defTransitionDefense: 0.95 }));
  const badDef = transitionChance(transCtx({ defTransitionDefense: 0.05 }));
  assert.ok(badDef > goodDef, 'weak transition defense gives up more breaks');

  const playoff = transitionChance(transCtx({ playoff: true }));
  const regular = transitionChance(transCtx({ playoff: false }));
  assert.ok(playoff < regular, 'playoff defenses slow the break');
  assert.ok(playoff > 0.05, 'playoffs still have some transition');
});

test('shot quality ranks looks and stays bounded', () => {
  const openCut = judgeShot(
    shotCtx({ playType: 'cut', zone: 'inside', passerRating: 90, helpDefense: 0.2, mismatch: 0.6 })
  );
  const badIso = judgeShot(
    shotCtx({
      playType: 'isolation',
      zone: 'close',
      helpDefense: 0.9,
      mismatch: -0.6,
      clockPressure: 0.9,
    })
  );
  assert.equal(openCut.tag, 'open');
  assert.equal(badIso.tag, 'contested');
  assert.ok(openCut.quality > 0.6, `open cut ${openCut.quality}`);
  assert.ok(badIso.quality < 0.4, `bad iso ${badIso.quality}`);
  assert.ok(openCut.quality > badIso.quality);

  const heave = judgeShot(
    shotCtx({ playType: 'spotUp', zone: 'three', passerRating: 99, closeout: 1, clockPressure: 1, heave: true })
  );
  assert.ok(heave.quality <= 0.12, `heave ${heave.quality} is capped`);
  assert.equal(heave.tag, 'contested');

  const neutral = judgeShot(shotCtx({ playType: 'handoff', zone: 'three' }));
  assert.ok(neutral.quality >= 0.05 && neutral.quality <= 0.95);
  assert.equal(neutral.tag, 'average');

  const goodPasser = judgeShot(shotCtx({ playType: 'spotUp', passerRating: 95 }));
  const weakPasser = judgeShot(shotCtx({ playType: 'spotUp', passerRating: 45 }));
  assert.ok(goodPasser.quality > weakPasser.quality, 'better passers create better looks');

  const tightHelp = judgeShot(shotCtx({ playType: 'pnrRollMan', zone: 'inside', helpDefense: 0.95 }));
  const softHelp = judgeShot(shotCtx({ playType: 'pnrRollMan', zone: 'inside', helpDefense: 0.05 }));
  assert.ok(softHelp.quality > tightHelp.quality, 'rim protection lowers interior quality');

  const lucky = judgeShot(shotCtx({ playType: 'spotUp', closeout: 0.8 }));
  const crowded = judgeShot(shotCtx({ playType: 'spotUp', closeout: -0.8 }));
  assert.ok(lucky.quality > crowded.quality, 'a scrambling defense gives up cleaner looks');

  for (const type of PLAY_TYPES) {
    const q = judgeShot(shotCtx({ playType: type }));
    assert.ok(q.quality >= 0.05 && q.quality <= 0.95, `${type} quality in bounds`);
    assert.ok(['open', 'average', 'contested'].includes(q.tag));
  }
});

test('shot quality modifier is centered, monotonic and capped', () => {
  assert.equal(shotQualityModifier(0.5), 0);
  assert.ok(shotQualityModifier(0.7) > 0);
  assert.ok(shotQualityModifier(0.3) < 0);
  assert.ok(shotQualityModifier(0.6) > shotQualityModifier(0.55));
  assert.equal(shotQualityModifier(0.0), -0.05);
  assert.equal(shotQualityModifier(1.0), 0.05);
  // Quality is clamped to 0.05..0.95 inside judgeShot, so the sharpest shift
  // is 90% of the 0.05 cap.
  assert.ok(Math.abs(shotQualityModifier(0.05) + 0.045) < 1e-9);
  assert.ok(Math.abs(shotQualityModifier(0.95) - 0.045) < 1e-9);
  assert.equal(shotQualityModifier(-1), -0.05);
  assert.equal(shotQualityModifier(2), 0.05);
});
