/// <reference types="node" />
/**
 * Attribute impact tests for the possession game sim (src/engine/simulateGame.ts).
 *
 * Every test plays one fixed series of seeded games twice: once with a control
 * home roster (all ratings at BASELINE) and once with the same roster where one
 * attribute is changed. Both series use the same seeds, so the difference shows
 * what that attribute does. The test then checks that the attribute moves the
 * stat it is supposed to move, in the right direction.
 *
 *  - shooting ratings raise points and shooting percentages (and shot diet)
 *  - passing raises assists; ball handling cuts turnovers; offense IQ raises FG%
 *  - rebounding ratings win rebounds; steals/blocks/defense cut opponent output
 *  - speed adds possessions; stamina/hustle change fatigue; durability cuts injuries
 *
 * Seeds are fixed, so these tests are deterministic. Sample counts are kept
 * small (a few dozen games per attribute, more for noisy or rare events such
 * as rebounds and injuries); thresholds sit well below the measured effect so
 * normal balance tuning does not break the test.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { simulateGame } from '../src/engine/simulateGame';
import type { Player, PlayerRatings, Position } from '../src/engine/types';
import { makePlayer, makeTeam, withSeededRandom } from './helpers';

const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];
/** Control rating for every attribute (a below-average player). */
const BASELINE = 60;
/** Rating used to boost one attribute. */
const ELITE = 99;
const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

function buildRoster(
  teamId: string,
  patch: Partial<PlayerRatings> = {},
  durability = 70
): Player[] {
  const out: Player[] = [];
  for (let i = 0; i < 8; i++) {
    const p = makePlayer({
      id: `${teamId.toLowerCase()}-p${i + 1}`,
      teamId,
      pos: POSITIONS[i % POSITIONS.length],
      ovr: BASELINE,
      durability,
      jersey: i + 1,
    });
    out.push({
      ...p,
      rotationMinutes: i < 5 ? 36 - i * 2 : Math.max(4, 18 - (i - 5) * 3),
      ratings: { ...p.ratings, ...patch },
    });
  }
  return out;
}

/** Average per-game team stats for the home team over one seeded series. */
interface SeriesStats {
  pts: number;
  oppPts: number;
  fgPct: number;
  threeRate: number;
  threePct: number;
  ftPct: number;
  nonThreeRate: number;
  ast: number;
  tov: number;
  oreb: number;
  dreb: number;
  reb: number;
  stl: number;
  blk: number;
  poss: number;
  fat: number;
  oppFgPct: number;
  oppThreePct: number;
  oppOreb: number;
  /** Total home injuries across the series (not a per-game average). */
  injuries: number;
}

function playSeries(
  seeds: number[],
  homePatch: Partial<PlayerRatings> = {},
  homeDurability = 70
): SeriesStats {
  const total: SeriesStats = {
    pts: 0, oppPts: 0, fgPct: 0, threeRate: 0, threePct: 0, ftPct: 0,
    nonThreeRate: 0, ast: 0, tov: 0, oreb: 0, dreb: 0, reb: 0, stl: 0,
    blk: 0, poss: 0, fat: 0, oppFgPct: 0, oppThreePct: 0, oppOreb: 0,
    injuries: 0,
  };
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  for (const seed of seeds) {
    const homeTeam = makeTeam('HOM', { city: 'Home', name: 'Town' });
    const awayTeam = makeTeam('AWY', { city: 'Away', name: 'Town' });
    const homeRoster = buildRoster('HOM', homePatch, homeDurability);
    const awayRoster = buildRoster('AWY');
    homeTeam.startingLineupIds = homeRoster.slice(0, 5).map((p) => p.id);
    awayTeam.startingLineupIds = awayRoster.slice(0, 5).map((p) => p.id);

    const sim = withSeededRandom(seed, () =>
      simulateGame(homeTeam, awayTeam, homeRoster, awayRoster)
    );
    const home = Object.values(sim.boxScores).filter((b) => b.teamId === 'HOM');
    const away = Object.values(sim.boxScores).filter((b) => b.teamId === 'AWY');
    const fga = sum(home.map((b) => b.fgAttempted));
    const tpa = sum(home.map((b) => b.threePtAttempted));

    total.pts += sim.homeScore;
    total.oppPts += sim.awayScore;
    total.fgPct += sum(home.map((b) => b.fgMade)) / Math.max(1, fga);
    total.threeRate += tpa / Math.max(1, fga);
    total.threePct +=
      sum(home.map((b) => b.threePtMade)) / Math.max(1, tpa);
    total.ftPct +=
      sum(home.map((b) => b.ftMade)) / Math.max(1, sum(home.map((b) => b.ftAttempted)));
    total.nonThreeRate += (fga - tpa) / Math.max(1, fga);
    total.ast += sum(home.map((b) => b.assists));
    total.tov += sum(home.map((b) => b.turnovers));
    total.oreb += sum(home.map((b) => b.offensiveRebounds));
    total.dreb += sum(home.map((b) => b.defensiveRebounds));
    total.reb += sum(home.map((b) => b.rebounds));
    total.stl += sum(home.map((b) => b.steals));
    total.blk += sum(home.map((b) => b.blocks));
    total.poss += sim.possessions;
    // End-of-game fatigue of the heavy-minute players.
    total.fat += sum(home.filter((b) => b.minutes > 20).map((b) => b.fatigueEnd));
    total.oppFgPct +=
      sum(away.map((b) => b.fgMade)) / Math.max(1, sum(away.map((b) => b.fgAttempted)));
    total.oppThreePct +=
      sum(away.map((b) => b.threePtMade)) / Math.max(1, sum(away.map((b) => b.threePtAttempted)));
    total.oppOreb += sum(away.map((b) => b.offensiveRebounds));
    total.injuries += (sim.injuries ?? []).filter((i) => i.playerId.startsWith('hom-')).length;
  }

  const n = seeds.length;
  for (const key of Object.keys(total) as (keyof SeriesStats)[]) {
    if (key !== 'injuries') total[key] /= n;
  }
  return total;
}

// Control series (all ratings at BASELINE) and a low-durability control series,
// both shared by the tests below.
const control = playSeries(SEEDS);
const controlLowDurability = playSeries(
  Array.from({ length: 300 }, (_, i) => i + 1),
  {},
  35
);

/** Runs one attribute series and returns its stat deltas against the control. */
function deltas(patch: Partial<PlayerRatings>): SeriesStats {
  const t = playSeries(SEEDS, patch);
  const out = {} as SeriesStats;
  for (const key of Object.keys(t) as (keyof SeriesStats)[]) {
    out[key] = t[key] - control[key];
  }
  return out;
}

const fmt = (v: number) => (Number.isInteger(v) ? `${v}` : v.toFixed(3));

test('finishing, close range and mid range turn shooting into points and a better FG%', () => {
  for (const [attr, minPts, minFg] of [
    ['finishing', 8, 0.05],
    ['closeRange', 5, 0.04],
    ['midRange', 5, 0.04],
  ] as const) {
    const d = deltas({ [attr]: ELITE });
    assert.ok(d.pts >= minPts, `${attr}: points delta ${fmt(d.pts)} (want >= ${minPts})`);
    assert.ok(d.fgPct >= minFg, `${attr}: FG% delta ${fmt(d.fgPct)} (want >= ${minFg})`);
  }
});

test('three-point rating raises 3PT accuracy, 3PT shot share and scoring', () => {
  const d = deltas({ threePoint: ELITE });
  assert.ok(d.threePct >= 0.05, `3PT% delta ${fmt(d.threePct)} (want >= 0.05)`);
  assert.ok(d.threeRate >= 0.08, `3PT share delta ${fmt(d.threeRate)} (want >= 0.08)`);
  assert.ok(d.pts >= 8, `points delta ${fmt(d.pts)} (want >= 8)`);
});

test('free throw rating raises free-throw accuracy', () => {
  const d = deltas({ freeThrow: ELITE });
  assert.ok(d.ftPct >= 0.1, `FT% delta ${fmt(d.ftPct)} (want >= 0.1)`);
});

test('passing creates assists and ball handling cuts turnovers', () => {
  const pass = deltas({ passing: ELITE });
  assert.ok(pass.ast >= 5, `assists delta ${fmt(pass.ast)} (want >= 5)`);
  const handle = deltas({ ballHandling: ELITE });
  assert.ok(handle.tov <= -2, `turnovers delta ${fmt(handle.tov)} (want <= -2)`);
});

test('offense IQ raises FG% at the same rating level', () => {
  // Compare a low-IQ roster with a high-IQ roster directly, so the IQ effect
  // is not mixed with the control's own IQ.
  const low = playSeries(SEEDS, { offenseIQ: 35 });
  const high = playSeries(SEEDS, { offenseIQ: ELITE });
  const diff = high.fgPct - low.fgPct;
  assert.ok(diff >= 0.008, `FG% high-IQ minus low-IQ ${fmt(diff)} (want >= 0.008)`);
});

test('rebounding ratings win more rebounds', () => {
  const off = deltas({ offensiveRebounding: ELITE });
  assert.ok(off.oreb >= 0.7, `offensive rebounds delta ${fmt(off.oreb)} (want >= 0.7)`);

  const def = deltas({ defensiveRebounding: ELITE });
  assert.ok(def.dreb >= 0.5, `defensive rebounds delta ${fmt(def.dreb)} (want >= 0.5)`);
  assert.ok(def.oppOreb <= -0.5, `opponent offensive rebounds delta ${fmt(def.oppOreb)} (want <= -0.5)`);
});

test('perimeter defense and interior defense cut opponent shooting', () => {
  const perim = deltas({ perimeterDefense: ELITE });
  assert.ok(perim.oppThreePct <= -0.04, `opponent 3PT% delta ${fmt(perim.oppThreePct)} (want <= -0.04)`);
  assert.ok(perim.oppPts <= -4, `opponent points delta ${fmt(perim.oppPts)} (want <= -4)`);

  const interior = deltas({ interiorDefense: ELITE });
  assert.ok(interior.oppFgPct <= -0.02, `opponent FG% delta ${fmt(interior.oppFgPct)} (want <= -0.02)`);
  assert.ok(interior.oppPts <= -4, `opponent points delta ${fmt(interior.oppPts)} (want <= -4)`);
});

test('defense IQ and blocks cut opponent shooting, steals and blocks create events', () => {
  const iq = deltas({ defenseIQ: ELITE });
  assert.ok(iq.oppFgPct <= -0.015, `opponent FG% delta ${fmt(iq.oppFgPct)} (want <= -0.015)`);
  assert.ok(iq.oppPts <= -3, `opponent points delta ${fmt(iq.oppPts)} (want <= -3)`);

  const steals = deltas({ steals: ELITE });
  assert.ok(steals.stl >= 2, `steals delta ${fmt(steals.stl)} (want >= 2)`);

  const blocks = deltas({ blocks: ELITE });
  assert.ok(blocks.blk >= 1.5, `blocks delta ${fmt(blocks.blk)} (want >= 1.5)`);
  assert.ok(blocks.oppFgPct <= -0.005, `opponent FG% delta ${fmt(blocks.oppFgPct)} (want <= -0.005)`);
});

test('speed adds possessions', () => {
  const d = deltas({ speed: ELITE });
  assert.ok(d.poss >= 2, `possessions delta ${fmt(d.poss)} (want >= 2)`);
});

test('strength and vertical help on the glass; vertical pushes shots inside', () => {
  const strength = deltas({ strength: ELITE });
  assert.ok(strength.reb >= 0.2, `rebounds delta ${fmt(strength.reb)} (want >= 0.2)`);
  assert.ok(strength.dreb >= 0.1, `defensive rebounds delta ${fmt(strength.dreb)} (want >= 0.1)`);

  const vertical = deltas({ vertical: ELITE });
  assert.ok(vertical.dreb >= 0.3, `defensive rebounds delta ${fmt(vertical.dreb)} (want >= 0.3)`);
  assert.ok(vertical.nonThreeRate >= 0.01, `two-point shot share delta ${fmt(vertical.nonThreeRate)} (want >= 0.01)`);
});

test('hustle wins rebounds but costs more fatigue; stamina cuts fatigue', () => {
  // Hustle's rebound gain is small next to game-to-game rebound noise, so use
  // a larger seed sample than the other attributes.
  const hustleSeeds = Array.from({ length: 120 }, (_, i) => i + 1);
  const base = playSeries(hustleSeeds);
  const boosted = playSeries(hustleSeeds, { hustle: ELITE });
  assert.ok(boosted.reb - base.reb >= 0.3, `rebounds delta ${fmt(boosted.reb - base.reb)} (want >= 0.3)`);
  assert.ok(boosted.fat - base.fat >= 10, `fatigue delta ${fmt(boosted.fat - base.fat)} (want >= 10)`);

  const stamina = deltas({ stamina: ELITE });
  assert.ok(stamina.fat <= -20, `fatigue delta ${fmt(stamina.fat)} (want <= -20)`);
});

test('durability cuts injuries', () => {
  // Low-durability control (35) against the same roster at 99 durability.
  // Injuries are rare, so use a larger seed sample for a stable ratio.
  const treat = playSeries(
    Array.from({ length: 300 }, (_, i) => i + 1),
    { durability: ELITE },
    35
  );
  assert.ok(
    controlLowDurability.injuries >= 2,
    `control injuries ${controlLowDurability.injuries} (need enough to compare)`
  );
  assert.ok(
    treat.injuries <= controlLowDurability.injuries / 3,
    `injuries ${treat.injuries} vs control ${controlLowDurability.injuries} (want <= a third)`
  );
});
