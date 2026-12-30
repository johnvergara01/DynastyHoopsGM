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
    pros: 'Highest tempo, extra possessions, and boosted 3PT/rim volume',
    cons: 'More turnovers and worse transition defense; needs 3PT shooters and young legs',
    idealFor: 'Fast, high-stamina rosters with strong 3PT shooting',
  },
  motion: {
    label: 'Motion Offense',
    pros: 'Highest pass rate (1.25x); scales shot quality with team Offense IQ',
    cons: 'Needs high IQ to thrive; Switch Everything disrupts ball movement',
    idealFor: 'High-IQ, strong-passing lineups',
  },
  pnr: {
    label: 'Pick & Roll',
    pros: 'Low-IQ friendly; hunts weak defenders with balanced pace and 3PT diet',
    cons: 'Slightly fewer assists; high-IQ defenses read the action',
    idealFor: 'Strong ball handlers, interior finishers, and shooters',
  },
  heliocentric: {
    label: 'Heliocentric',
    pros: 'Funnels creation to your top ball handler with a 3PT-heavy kickout diet',
    cons: 'Slowest pace; drains star stamina and is vulnerable to Blitz/Trap',
    idealFor: 'One elite creator surrounded by shooters and finishers',
  },
};

export const DEF_STYLE_DETAILS: Record<DefensiveSchemeStyle, StyleDetails> = {
  switch: {
    label: 'Switch Everything',
    pros: 'Denies 3PT efficiency and counters Motion Offense',
    cons: 'Vulnerable to mismatch hunting; gives up extra offensive rebounds',
    idealFor: 'Versatile defenders strong on both the perimeter and interior',
  },
  drop: {
    label: 'Drop Coverage',
    pros: 'Protects the paint and rim against inside and close-range shots',
    cons: 'Concedes perimeter space and higher 3PT efficiency',
    idealFor: 'Teams with strong interior defenders and shot blockers',
  },
  blitz: {
    label: 'Blitz / Trap',
    pros: 'Forces extra turnovers and steals; counters Heliocentric stars',
    cons: 'Leaves the paint open; strong passers punish the weak side',
    idealFor: 'High-steal, fast perimeter defenders',
  },
  zone: {
    label: 'Zone',
    pros: 'Protects the paint and blends ratings to hide weak individual defenders',
    cons: 'Concedes 3PT volume/efficiency, offensive boards, and high-IQ attacks',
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
  'pace-space': { pace: 76, threePointRate: 74 },
  'motion': { pace: 62, threePointRate: 60 },
  'pnr': { pace: 64, threePointRate: 52 },
  'heliocentric': { pace: 58, threePointRate: 60 },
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

/** Team's offensive identity — explicit offStyle wins, else nearest preset. */
export function offStyleOf(s: TeamStrategy | undefined): OffStyle {
  if (s?.offStyle) return s.offStyle;
  const pace = s?.pace ?? 50;
  const three = s?.threePointRate ?? 50;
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

  const offScores: Record<OffStyle, number> = {
    pnr: -0.015 + hdlF * 0.36 + intOF * 0.4 + perOF * 0.24,
    'pace-space':
      0.09 + spdF * 0.45 + stmF * 0.3 + (perOF - intOF) * 0.35 + perOF * 0.15,
    motion: -0.025 + offIqF * 0.47 + passF * 0.45 + perOF * 0.08,
    heliocentric: 0.025 + starF * 0.6 + hdlF * 0.2 + (1 - passF) * 0.18,
  };

  // Defense scores are calibrated to a 240-roster paired sample (8 leagues,
  // 80 games per roster per defense, 120 held-out rosters for validation)
  // after the named-defense sim rebalance: slopes are the measured fit
  // signals and bases are re-centered scheme values so all four identities
  // stay reachable. Switch: versatile two-way defenders; Drop: rim protection
  // (interior defense + blocks); Blitz: steals; Zone: hides weak rim
  // protection, so it scores inversely with blocks.
  const defScores: Record<DefensiveSchemeStyle, number> = {
    switch: 0.015 + (versF - 0.485) * 22.5,
    drop: 0.07 + (rimF - 0.458) * 24.6,
    blitz: -0.03 + (stlF - 0.539) * 11.1,
    zone: -0.35 - (blkF - 0.457) * 11.4,
  };
  if (opponent) {
    const enemyOff = offStyleOf(opponent.strategy);
    const enemyDef = defStyleOf({ strategy: opponent.strategy });
    const enemy = opponent.profile;
    // Small matchup adjustments reflect the counters used by the game model.
    if (enemyDef === 'switch') offScores.motion -= 0.05;
    if (enemyDef === 'blitz') offScores.motion += 0.04 * passF;
    if (enemyDef === 'zone') offScores.motion += 0.03 * offIqF;
    if (enemyDef === 'drop') offScores['pace-space'] += 0.03 * perOF;
    if (enemyOff === 'motion') defScores.switch += 0.05;
    if (enemyOff === 'heliocentric') defScores.blitz += 0.05 * stlF;
    if (enemyOff === 'pnr') defScores.drop += 0.03 * rimF;
    if (enemy.perimeterOff > enemy.interiorOff + 5) defScores.zone -= 0.03;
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
