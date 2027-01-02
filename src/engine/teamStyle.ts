import {
  DefensiveSchemeStyle,
  OffensiveSchemeStyle,
  Player,
  TeamStrategy,
} from './types';

const clamp = (val: number, min: number, max: number) =>
  Math.max(min, Math.min(max, val));

/**
 * Roster-derived attributes that determine how well a team executes its
 * coaching style. Computed from the full roster (not just the rotation).
 */
export interface TeamStyleProfile {
  avgSpeed: number;
  avgStamina: number;
  avgAge: number;
  /** Avg threePoint rating — perimeter shooting talent */
  perimeterOff: number;
  /** Avg of finishing/closeRange/midRange — interior scoring talent */
  interiorOff: number;
  /** Avg perimeterDefense rating */
  perimeterDef: number;
  /** Avg interiorDefense rating */
  interiorDef: number;
  avgOffIQ: number;
  avgDefIQ: number;
  avgPassing: number;
  avgBallHandling: number;
  avgSteals: number;
  avgBlocks: number;
  avgRebounding: number;
  /** Gap between best creator and roster mean — drives Heliocentric vs Motion */
  starGap: number;
  /** Gap between the best scorer's shot gravity and roster mean — drives heliocentric shot volume */
  topOffenseGap: number;
  /** Mean overall rating of the full roster (used to talent-adjust skill fits) */
  avgOvr: number;
}

/**
 * Offensive scoring gravity (0..99): how strongly a player's shot-making pulls
 * shots toward him. Weighted mix of the shot-creation and shooting ratings
 * (not defense or rebounding), so a two-way star and a pure scorer both rank
 * above role players of the same overall.
 */
export function scoringGravity(player: Player): number {
  const r = player.ratings;
  return (
    r.threePoint * 0.3 +
    r.finishing * 0.28 +
    r.closeRange * 0.14 +
    r.midRange * 0.13 +
    r.offenseIQ * 0.15
  );
}

export function profileForRoster(players: Player[], weightFor: (p: Player) => number = () => 1): TeamStyleProfile {
  const weighted = players.map((p) => ({ p, weight: Math.max(0, weightFor(p)) })).filter((x) => x.weight > 0);
  if (weighted.length === 0) {
    // Neutral profile for an empty roster (no extreme pace/skill bias).
    const m = LEAGUE_MEAN_OVR;
    return {
      avgSpeed: 76,
      avgStamina: 72,
      avgAge: 27,
      perimeterOff: m,
      interiorOff: m,
      perimeterDef: m,
      interiorDef: m,
      avgOffIQ: m,
      avgDefIQ: m,
      avgPassing: m,
      avgBallHandling: m,
      avgSteals: m,
      avgBlocks: m,
      avgRebounding: m,
      starGap: 0,
      topOffenseGap: 0,
      avgOvr: m,
    };
  }
  const n = weighted.reduce((sum, x) => sum + x.weight, 0);
  let speed = 0;
  let stamina = 0;
  let age = 0;
  let perOff = 0;
  let intOff = 0;
  let perDef = 0;
  let intDef = 0;
  let offIQ = 0;
  let defIQ = 0;
  let passing = 0;
  let ballHandling = 0;
  let steals = 0;
  let blocks = 0;
  let rebounding = 0;
  let topCreator = 0;
  let topGravity = 0;
  let sumOvr = 0;

  for (const { p, weight } of weighted) {
    const r = p.ratings;
    speed += (r.speed) * weight;
    stamina += (r.stamina) * weight;
    age += (p.age) * weight;
    perOff += (r.threePoint) * weight;
    intOff += ((r.finishing + r.closeRange + r.midRange) / 3) * weight;
    perDef += (r.perimeterDefense) * weight;
    intDef += (r.interiorDefense) * weight;
    offIQ += (r.offenseIQ) * weight;
    defIQ += (r.defenseIQ) * weight;
    passing += (r.passing) * weight;
    ballHandling += (r.ballHandling) * weight;
    steals += (r.steals) * weight;
    blocks += (r.blocks) * weight;
    rebounding += ((r.offensiveRebounding + r.defensiveRebounding) / 2) * weight;
    sumOvr += (r.overall) * weight;
    const creatorScore = r.overall * 0.5 + r.ballHandling * 0.3 + r.passing * 0.2;
    if (creatorScore > topCreator) topCreator = creatorScore;
    const gravity = scoringGravity(p);
    if (gravity > topGravity) topGravity = gravity;
  }
  const meanOvr = sumOvr / n;
  return {
    avgSpeed: speed / n,
    avgStamina: stamina / n,
    avgAge: age / n,
    perimeterOff: perOff / n,
    interiorOff: intOff / n,
    perimeterDef: perDef / n,
    interiorDef: intDef / n,
    avgOffIQ: offIQ / n,
    avgDefIQ: defIQ / n,
    avgPassing: passing / n,
    avgBallHandling: ballHandling / n,
    avgSteals: steals / n,
    avgBlocks: blocks / n,
    avgRebounding: rebounding / n,
    starGap: Math.max(0, topCreator - meanOvr),
    topOffenseGap: Math.max(0, topGravity - meanOvr),
    avgOvr: meanOvr,
  };
}

export type RosterSkill =
  | 'avgSpeed'
  | 'avgStamina'
  | 'perimeterOff'
  | 'interiorOff'
  | 'perimeterDef'
  | 'interiorDef'
  | 'avgOffIQ'
  | 'avgDefIQ'
  | 'avgPassing'
  | 'avgBallHandling'
  | 'avgSteals'
  | 'avgBlocks'
  | 'avgRebounding';

/**
 * Mean roster overall across 90 generated 15-player rosters (3 seeds); anchors
 * talent-adjusted skills on the original rating scale. If the league generator's
 * talent mean changes, refresh this constant so the style formula baselines
 * still describe an average-talent roster.
 */
export const LEAGUE_MEAN_OVR = 73.77;

/**
 * Skill rating with overall talent removed, kept on the normal rating scale
 * (an average-talent roster keeps its own skill ratings). Every skill rises
 * about 1:1 with roster mean OVR (measured 0.9-1.1, R² 0.45-0.65 across 90
 * generated rosters), so raw skill would reward talent twice (player ratings
 * already drive the shot model). `skill - avgOvr` isolates pure fit: how much
 * above or below its overall level a roster is at that skill. Uniform league
 * OVR inflation cancels out.
 */
/** Game-day profile based on available rotation minutes. */
export function profileForRotation(players: Player[]): TeamStyleProfile {
  const healthy = players.filter((p) => !p.injury || p.injury.daysRemaining <= 0);
  const hasMinutes = healthy.some((p) => p.rotationMinutes > 0);
  return profileForRoster(healthy, (p) => hasMinutes ? p.rotationMinutes : 1);
}

export function adjustedSkill(p: TeamStyleProfile, skill: RosterSkill): number {
  return p[skill] - p.avgOvr + LEAGUE_MEAN_OVR;
}

/**
 * How well this roster is built for high pace. >1 = young/fast/stamina-rich
 * ( thrives in transition), <1 = old/slow (paces them into turnovers).
 */
export function paceFit(p: TeamStyleProfile): number {
  // Talent-adjusted speed/stamina: pace fit is about young/fast legs relative to
  // the roster's overall level, not a second reward for being a good team.
  const raw =
    1 +
    (adjustedSkill(p, 'avgSpeed') - 76) * 0.022 +
    (adjustedSkill(p, 'avgStamina') - 72) * 0.012 +
    (27 - p.avgAge) * 0.028;
  return Math.max(0.55, Math.min(1.45, raw));
}

/** Normalizes a ~60-86 rating scale into 0..1 "has this skill" measure. */
export const skillFit = (v: number) => Math.max(0, Math.min(1, (v - 60) / 26));

// ---------------------------------------------------------------------------
// Named playstyles — NBA-flavored identities layered on top of the numeric
// dials. Offense styles are pure presets over pace/threePointRate (the sim
// only needs the numbers). Defense styles additionally carry defStyle, which
// picks scheme-specific modifiers the single paint/perimeter dial can't
// express (zone sag, trap pressure, etc.).
// ---------------------------------------------------------------------------

export type OffStyle = OffensiveSchemeStyle;
export type { DefensiveSchemeStyle as DefStyle };

export interface StyleDetails {
  label: string;
  pros: string;
  cons: string;
  idealFor: string;
}

export const OFF_STYLE_DETAILS: Record<OffStyle, StyleDetails> = {
  'pace-space': {
    label: 'Pace & Space',
    pros: 'Fastest pace, most transition chances, and the most 3PT shots; make bonus grows with pace and 3PT shooting',
    cons: 'More turnovers, fewer offensive rebounds, and weaker transition defense; needs pace and shooting',
    idealFor: 'Fast, high-stamina rosters with strong 3PT shooting',
  },
  motion: {
    label: 'Motion Offense',
    pros: 'Most assists and player movement (cuts, off-screens, handoffs); shot quality grows with team Offense IQ and passing',
    cons: 'Needs high IQ and passing; takes few isolation shots, and Switch Everything disrupts it',
    idealFor: 'High-IQ, strong-passing lineups',
  },
  pnr: {
    label: 'Pick & Roll',
    pros: 'Most pick-and-roll plays and a strong roll game; fewest turnovers; scales with ball handling and finishing',
    cons: 'Fewer assists and offensive rebounds; high-IQ defenses read the action',
    idealFor: 'Strong ball handlers, interior finishers, and shooters',
  },
  heliocentric: {
    label: 'Heliocentric',
    pros: 'Funnels creation to your top ball handler; most isolation plays and spot-up kickouts; bonus when one star stands out',
    cons: 'Slowest pace, more turnovers, and fewer assists; vulnerable to Blitz / Trap',
    idealFor: 'One elite creator surrounded by shooters and finishers',
  },
};

export const DEF_STYLE_DETAILS: Record<DefensiveSchemeStyle, StyleDetails> = {
  switch: {
    label: 'Switch Everything',
    pros: 'Versatile defenders cut 3PT and paint FG%; counters Motion Offense',
    cons: 'Forces few turnovers, gives up extra offensive rebounds, and one-way defenders get exposed',
    idealFor: 'Versatile defenders strong on both the perimeter and interior',
  },
  drop: {
    label: 'Drop Coverage',
    pros: 'Strong rim protectors cut inside and close-range FG% and protect the paint',
    cons: 'Concedes more 3PT shots and higher 3PT efficiency, more with weak perimeter defenders',
    idealFor: 'Teams with strong interior defenders and shot blockers',
  },
  blitz: {
    label: 'Blitz / Trap',
    pros: 'Forces extra turnovers and steals; adds star pressure against Heliocentric offenses',
    cons: 'Gives up paint shots and paint FG%; strong passers beat the trap',
    idealFor: 'High-steal, fast perimeter defenders',
  },
  zone: {
    label: 'Zone',
    pros: 'Protects the paint and blunts post-ups; masks weak interior defenders',
    cons: 'Concedes 3PT shots and 3PT%, extra offensive rebounds, and forces few turnovers; high-IQ passers pick it apart',
    idealFor: 'Rosters hiding weak interior defenders',
  },
};

export const OFF_STYLE_LABELS: Record<OffStyle, string> = {
  'pace-space': OFF_STYLE_DETAILS['pace-space'].label,
  motion: OFF_STYLE_DETAILS.motion.label,
  pnr: OFF_STYLE_DETAILS.pnr.label,
  heliocentric: OFF_STYLE_DETAILS.heliocentric.label,
};

export const DEF_STYLE_LABELS: Record<DefensiveSchemeStyle, string> = {
  switch: DEF_STYLE_DETAILS.switch.label,
  drop: DEF_STYLE_DETAILS.drop.label,
  blitz: DEF_STYLE_DETAILS.blitz.label,
  zone: DEF_STYLE_DETAILS.zone.label,
};

export const OFF_PRESETS: Record<OffStyle, { pace: number; threePointRate: number }> = {
  // Dials reflect the real 2024-25 team examples: fast 3-heavy pace-and-space
  // (CHI 102.8 pace, 45.7% of shots from 3), above-average 3PA for motion
  // (GSW 46.9%), a slightly above-average 3PA rate for PnR (IND 40.1%), and
  // below-average 3PA for heliocentric (LAC 38.7%, DAL 38.9% vs 42.1% league).
  'pace-space': { pace: 81, threePointRate: 73 },
  motion: { pace: 63, threePointRate: 63 },
  pnr: { pace: 68, threePointRate: 58 },
  heliocentric: { pace: 53, threePointRate: 52 },
};

export const DEF_PRESETS: Record<DefensiveSchemeStyle, { scheme: number }> = {
  switch: { scheme: 78 },
  drop: { scheme: 22 },
  blitz: { scheme: 88 },
  zone: { scheme: 34 },
};

/** Builds a TeamStrategy from named styles (exact preset values). */
export function strategyForStyles(
  off: OffStyle,
  def: DefensiveSchemeStyle
): TeamStrategy {
  return {
    pace: OFF_PRESETS[off].pace,
    threePointRate: OFF_PRESETS[off].threePointRate,
    defensiveScheme: DEF_PRESETS[def].scheme,
    offStyle: off,
    defStyle: def,
  };
}

/**
 * Preset dial values from before the 2024-25 style retune. Saves that only
 * carry dials and match an old preset keep their original style identity.
 */
const LEGACY_OFF_PRESETS: Array<{ pace: number; threePointRate: number; offStyle: OffStyle }> = [
  { pace: 76, threePointRate: 74, offStyle: 'pace-space' },
  { pace: 62, threePointRate: 60, offStyle: 'motion' },
  { pace: 64, threePointRate: 52, offStyle: 'pnr' },
  { pace: 58, threePointRate: 60, offStyle: 'heliocentric' },
];

/** Team's offensive identity — explicit offStyle wins, else nearest preset. */
export function offStyleOf(s: TeamStrategy | undefined): OffStyle {
  if (!s) return 'pnr';
  if (s.offStyle) return s.offStyle;
  const pace = s?.pace ?? 50;
  const three = s?.threePointRate ?? 50;
  const legacy = LEGACY_OFF_PRESETS.find(
    (p) => p.pace === pace && p.threePointRate === three
  );
  if (legacy) return legacy.offStyle;
  let best: OffStyle = 'motion';
  let bestDist = Infinity;
  for (const key of Object.keys(OFF_PRESETS) as OffStyle[]) {
    const p = OFF_PRESETS[key];
    const d = Math.abs(p.pace - pace) + Math.abs(p.threePointRate - three);
    if (d < bestDist) {
      bestDist = d;
      best = key;
    }
  }
  return best;
}

/** The team's defensive identity — explicit defStyle wins, else nearest scheme. */
export function defStyleOf(team: { strategy?: TeamStrategy }): DefensiveSchemeStyle {
  if (team.strategy?.defStyle) return team.strategy.defStyle;
  const scheme = team.strategy?.defensiveScheme ?? 50;
  let best: DefensiveSchemeStyle = 'drop';
  let bestDist = Infinity;
  for (const key of Object.keys(DEF_PRESETS) as DefensiveSchemeStyle[]) {
    const d = Math.abs(DEF_PRESETS[key].scheme - scheme);
    if (d < bestDist) {
      bestDist = d;
      best = key;
    }
  }
  return best;
}

/** The style a roster is best suited to run — argmax over fit scores so all
 *  four identities in each category are reachable (threshold heuristics
 *  collapsed most rosters onto zone/motion). */
export function suggestedStrategy(
  p: TeamStyleProfile,
  opponent?: { profile: TeamStyleProfile; strategy?: TeamStrategy }
): TeamStrategy {
  const rel = (skill: RosterSkill) => skillFit(adjustedSkill(p, skill));
  const spdF = rel('avgSpeed');
  const stmF = rel('avgStamina');
  const perOF = rel('perimeterOff');
  const intOF = rel('interiorOff');
  const perDF = rel('perimeterDef');
  const intDF = rel('interiorDef');
  const offIqF = rel('avgOffIQ');
  const passF = rel('avgPassing');
  const hdlF = rel('avgBallHandling');
  const stlF = rel('avgSteals');
  const blkF = rel('avgBlocks');
  // Only true superstar-gap rosters (topCreator >> roster mean) score high for Heliocentric
  const starF = clamp((p.starGap - 10) / 10, 0, 1);

  // Fit scores mirror the sim's own scheme bonuses (§82): pace-space needs
  // legs plus perimeter shooting over interior scoring; pnr needs a handler
  // and finisher; motion needs IQ and passing; heliocentric needs a star gap
  // and low pass reliance. Each weight is centered so all four stay reachable,
  // and every skill input is talent-adjusted (`adjustedSkill`) exactly like
  // the sim, so fit measures relative strengths rather than overall talent.
  const minDefF = Math.min(perDF, intDF);
  const versF = minDefF * 0.65 + ((perDF + intDF) / 2) * 0.35;
  const rimF = 0.5 * intDF + 0.5 * blkF;

  // Offense scores are expected margin points from the 60-roster calibration:
  // the fitted engine boost is converted at 85 points per make-multiplier unit,
  // and the intercept is each style's measured structural margin at zero fit.
  // The 150-game paired fit test checks that the suggested offense beats the
  // other three styles for each suggested roster group.
  const pnrFit = 0.45 * (hdlF - 0.45) + 0.55 * (intOF - 0.57) + 0.3 * (perOF - 0.46);
  const paceFitScore =
    0.5 * (spdF - 0.47) +
    0.3 * (stmF - 0.51) +
    0.7 * (perOF - 0.46) -
    0.25 * (intOF - 0.57);
  const motionFitScore =
    0.34 * (offIqF - 0.51) + 0.55 * (passF - 0.49) + 0.06 * (perOF - 0.46);
  const helioFitScore =
    (p.starGap - 14) * 0.013 +
    (p.topOffenseGap - 14) * 0.006 +
    0.25 * (perOF - 0.46) +
    0.15 * (intOF - 0.57) +
    0.15 * (hdlF - 0.45);
  const offScores: Record<OffStyle, number> = {
    pnr: -0.56 + 114.4 * pnrFit,
    'pace-space': -0.095 + 128.7 * paceFitScore,
    motion: 0.76 + 66.9 * motionFitScore,
    heliocentric: 0.684 + 67.12 * helioFitScore,
  };

  // Defense scores use fitted margin effects from the 60-roster calibration and
  // are checked by the 150-game paired fit test: switch rewards versatile
  // two-way defenders; drop rewards rim protection (interior defense + blocks)
  // and penalizes high perimeter versatility; blitz rewards steals; zone hides
  // weak interior defense, so it scores inversely with interior defense.
  const blitzFactor = clamp(1 + 100 * (stlF - 0.542), 0.15, 8);
  const defScores: Record<DefensiveSchemeStyle, number> = {
    switch: 0.2 + (versF - 0.484) * 36,
    drop: -0.2 + (rimF - 0.459) * 60 - (versF - 0.48) * 15,
    blitz: (blitzFactor - 3) * 0.5,
    zone: -0.15 - (intDF - 0.456) * 24,
  };
  if (opponent) {
    const enemyOff = offStyleOf(opponent.strategy);
    const enemyDef = defStyleOf({ strategy: opponent.strategy });
    const enemy = opponent.profile;
    // Small matchup adjustments reflect the counters used by the game model.
    if (enemyDef === 'switch') offScores.motion -= 3;
    if (enemyDef === 'blitz') offScores.motion += 2.5 * passF;
    if (enemyDef === 'zone') offScores.motion += 2 * offIqF;
    if (enemyDef === 'drop') offScores['pace-space'] += 2 * perOF;
    if (enemyOff === 'motion') defScores.switch += 1.5;
    if (enemyOff === 'heliocentric') defScores.blitz += 2 * stlF;
    if (enemyOff === 'pnr') defScores.drop += 1.5 * rimF;
    if (enemy.perimeterOff > enemy.interiorOff + 5) defScores.zone -= 1;
  }
  const argmax = <K extends string>(scores: Record<K, number>): K =>
    (Object.keys(scores) as K[]).reduce((a, b) => (scores[b] > scores[a] ? b : a));

  return strategyForStyles(argmax(offScores), argmax(defScores));
}

/**
 * One-game plan for a CPU team against a specific opponent: nudges the
 * persistent team style toward the matchup-adjusted suggestion. The caller
 * uses this for the game only, so the stored strategy does not swing daily.
 */
export function matchupStrategy(
  current: TeamStrategy | undefined,
  ownProfile: TeamStyleProfile,
  opponentProfile: TeamStyleProfile,
  opponentStrategy?: TeamStrategy
): TeamStrategy {
  return coachNudge(
    current,
    suggestedStrategy(ownProfile, { profile: opponentProfile, strategy: opponentStrategy })
  );
}

/**
 * Small multiplier (about 0.93–1.07) for how well a player's skills fit a
 * team's offensive and defensive identity. Used in trades, free agency and
 * the draft so teams value players who fit what they run.
 */
export function schemeFitForPlayer(player: Player, strategy?: TeamStrategy): number {
  if (!strategy) return 1;
  const r = player.ratings;
  const norm = (value: number) => clamp((value - 70) / 20, -1, 1);
  const avg = (...values: number[]) =>
    values.reduce((sum, v) => sum + v, 0) / values.length;
  let offFit = 0;
  switch (offStyleOf(strategy)) {
    case 'pace-space':
      offFit = norm(avg(r.threePoint, r.speed, r.stamina));
      break;
    case 'motion':
      offFit = norm(avg(r.passing, r.offenseIQ, r.threePoint));
      break;
    case 'heliocentric':
      offFit = norm(avg(r.ballHandling, r.offenseIQ, Math.max(r.finishing, r.closeRange, r.midRange, r.threePoint)));
      break;
    case 'pnr':
    default:
      offFit = norm(avg(r.ballHandling, r.finishing, r.closeRange));
      break;
  }
  let defFit = 0;
  switch (defStyleOf({ strategy })) {
    case 'switch':
      defFit = norm(avg(r.perimeterDefense, r.interiorDefense, r.speed));
      break;
    case 'drop':
      defFit = norm(avg(r.interiorDefense, r.blocks, r.defensiveRebounding));
      break;
    case 'blitz':
      defFit = norm(avg(r.steals, r.speed, r.hustle));
      break;
    case 'zone':
    default:
      defFit = norm(avg(r.defenseIQ, r.interiorDefense, r.defensiveRebounding));
      break;
  }
  return clamp(1 + offFit * 0.035 + defFit * 0.035, 0.93, 1.07);
}

/**
 * Coaches adapt gradually — moves each axis ~20% toward the roster-fit
 * suggestion per roster-management cycle. With `adaptIdentity: false` the
 * coach keeps the current offensive/defensive identity and only moves the
 * dials, so a changing roster does not flip the team's style at once.
 */
export function coachNudge(
  current: TeamStrategy | undefined,
  suggested: TeamStrategy,
  options: { adaptIdentity?: boolean } = {}
): TeamStrategy {
  const adaptIdentity = options.adaptIdentity !== false;
  const base = current ?? { pace: 50, threePointRate: 50, defensiveScheme: 50 };
  const nudge = (a: number, b: number) => Math.round(a + (b - a) * 0.2);
  const offStyle =
    suggested.offStyle && (adaptIdentity || !base.offStyle) && suggested.offStyle !== base.offStyle
      ? suggested.offStyle
      : base.offStyle ?? suggested.offStyle;
  const defStyle =
    suggested.defStyle && (adaptIdentity || !base.defStyle) && suggested.defStyle !== base.defStyle
      ? suggested.defStyle
      : base.defStyle ?? suggested.defStyle;
  return {
    pace: nudge(base.pace, suggested.pace),
    threePointRate: nudge(base.threePointRate, suggested.threePointRate),
    defensiveScheme: nudge(base.defensiveScheme, suggested.defensiveScheme),
    offStyle,
    defStyle,
  };
}
