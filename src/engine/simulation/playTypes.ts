/**
 * Pure building blocks for the chain-of-events possession model.
 *
 * A possession is no longer "pick a shooter, then pick a zone". It starts with
 * a play type (transition, pick-and-roll, spot-up, ...). The play type drives
 * who shoots, who passes, which zones are likely and how good the look is.
 * Everything in this module is pure and easy to unit test; the game loop in
 * simulateGame.ts supplies the roster, scheme and game-state inputs.
 *
 * Targets for the weights below come from the 2025-26 NBA season (Synergy
 * play-type shares, shot-zone chart and league shooting splits).
 */

export type ShotZone = 'inside' | 'close' | 'mid' | 'three';

export const SHOT_ZONES: ShotZone[] = ['inside', 'close', 'mid', 'three'];

export type PlayType =
  | 'transition'
  | 'spotUp'
  | 'pnrBallHandler'
  | 'pnrRollMan'
  | 'isolation'
  | 'cut'
  | 'offScreen'
  | 'handoff'
  | 'postUp'
  | 'putback'
  | 'misc';

export const PLAY_TYPES: PlayType[] = [
  'transition',
  'spotUp',
  'pnrBallHandler',
  'pnrRollMan',
  'isolation',
  'cut',
  'offScreen',
  'handoff',
  'postUp',
  'putback',
  'misc',
];

export type HalfCourtPlayType = Exclude<PlayType, 'transition' | 'putback'>;

export const HALF_COURT_PLAY_TYPES: HalfCourtPlayType[] = [
  'spotUp',
  'pnrBallHandler',
  'pnrRollMan',
  'isolation',
  'cut',
  'offScreen',
  'handoff',
  'postUp',
  'misc',
];

export type OffStyleKey = 'pace-space' | 'motion' | 'pnr' | 'heliocentric';
export type DefStyleKey = 'switch' | 'drop' | 'blitz' | 'zone';

/** Human-readable action names for play-by-play text. */
export const PLAY_TYPE_LABELS: Record<PlayType, string> = {
  transition: 'fast break',
  spotUp: 'spot-up',
  pnrBallHandler: 'pick-and-roll',
  pnrRollMan: 'roll',
  isolation: 'isolation',
  cut: 'cut',
  offScreen: 'off-screen',
  handoff: 'handoff',
  postUp: 'post-up',
  putback: 'putback',
  misc: 'broken play',
};

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

/**
 * Half-court play shares before style, defense and roster adjustments.
 * Normalized to 100 among the nine half-court actions. The implied full
 * possession mix (with ~18.5% transition and ~5% putback plays) is close to
 * the 2025-26 league profile: spot-up is the most common action, then
 * pick-and-roll ball handler, isolation, cut, roll man, handoff, off screen,
 * post-up and a small broken-play bucket.
 */
export const BASE_HALF_COURT_WEIGHT: Record<HalfCourtPlayType, number> = {
  spotUp: 27.5,
  pnrBallHandler: 18.7,
  pnrRollMan: 6.3,
  isolation: 10.0,
  cut: 6.0,
  offScreen: 3.8,
  handoff: 5.9,
  postUp: 5.3,
  misc: 11.2,
};

const OFF_STYLE_PLAY_MULT: Record<OffStyleKey, Partial<Record<HalfCourtPlayType, number>>> = {
  'pace-space': {
    spotUp: 1.58,
    pnrBallHandler: 1.05,
    isolation: 0.95,
    cut: 1.08,
    offScreen: 1.02,
    postUp: 0.72,
    misc: 0.95,
  },
  motion: {
    spotUp: 1.21,
    pnrBallHandler: 0.8,
    pnrRollMan: 0.95,
    isolation: 0.68,
    cut: 1.9,
    offScreen: 1.85,
    handoff: 1.45,
    postUp: 0.72,
    misc: 0.85,
  },
  pnr: {
    spotUp: 1.56,
    pnrBallHandler: 1.22,
    pnrRollMan: 1.62,
    isolation: 0.72,
    cut: 0.98,
    offScreen: 0.92,
    handoff: 1.05,
    postUp: 0.85,
    misc: 0.95,
  },
  heliocentric: {
    spotUp: 1.42,
    pnrBallHandler: 1.0,
    pnrRollMan: 1.18,
    isolation: 1.61,
    cut: 0.86,
    offScreen: 0.88,
    handoff: 1.1,
    postUp: 0.75,
    misc: 0.85,
  },
};

const DEF_STYLE_PLAY_MULT: Record<DefStyleKey, Partial<Record<HalfCourtPlayType, number>>> = {
  zone: {
    spotUp: 1.17,
    cut: 1.08,
    isolation: 0.95,
    pnrBallHandler: 0.96,
    postUp: 0.9,
    pnrRollMan: 0.98,
  },
  blitz: {
    spotUp: 1.0,
    pnrRollMan: 1.12,
    cut: 1.0,
    isolation: 0.96,
    postUp: 0.9,
  },
  switch: {
    cut: 0.95,
    offScreen: 0.95,
    pnrBallHandler: 1.0,
  },
  drop: {
    pnrBallHandler: 1.1,
    offScreen: 1.1,
    handoff: 1.05,
    cut: 0.9,
    pnrRollMan: 0.95,
  },
};

export interface PlayTypeContext {
  offStyle: OffStyleKey;
  defStyle?: DefStyleKey;
  /** Offense three-point rate dial, 0..100 (50 = league average). */
  threeRate: number;
  /** Roster perimeter-shooting fit, 0..1. */
  perimeterShooting: number;
  /** Roster interior-scoring fit, 0..1. */
  interiorScoring: number;
  /** Roster ball-handling fit, 0..1. */
  ballHandling: number;
  /** Roster passing fit, 0..1. */
  passing: number;
  /** Roster speed fit, 0..1. */
  speed: number;
  /** On-court strengths, 0..1. */
  postThreat: number;
  rollThreat: number;
  cutThreat: number;
  screenThreat: number;
  isoThreat: number;
}

/** Relative weights for each half-court action (not normalized). */
export function halfCourtPlayTypeWeights(
  ctx: PlayTypeContext
): Record<HalfCourtPlayType, number> {
  const threeBias = clamp(0.75 + (ctx.threeRate / 100) * 0.5, 0.75, 1.25);
  const insideBias = 1 + (1 - threeBias) * 0.5;
  const rosterFactor: Record<HalfCourtPlayType, number> = {
    spotUp: 0.55 + 0.9 * ctx.perimeterShooting,
    pnrBallHandler: 0.55 + 0.9 * ctx.isoThreat,
    pnrRollMan: 0.45 + 1.0 * ctx.rollThreat,
    isolation: 0.45 + 1.0 * ctx.isoThreat,
    cut: 0.5 + 1.0 * ctx.cutThreat,
    offScreen: 0.45 + 1.0 * ctx.screenThreat,
    handoff: 0.55 + 0.9 * ctx.ballHandling,
    postUp: 0.4 + 1.1 * ctx.postThreat,
    misc: 1,
  };
  const weights = {} as Record<HalfCourtPlayType, number>;
  for (const type of HALF_COURT_PLAY_TYPES) {
    let weight =
      BASE_HALF_COURT_WEIGHT[type] * (OFF_STYLE_PLAY_MULT[ctx.offStyle]?.[type] ?? 1);
    if (ctx.defStyle) weight *= DEF_STYLE_PLAY_MULT[ctx.defStyle]?.[type] ?? 1;
    weight *= rosterFactor[type];
    if (type === 'spotUp' || type === 'offScreen' || type === 'handoff') {
      weight *= threeBias;
    }
    if (type === 'postUp' || type === 'cut' || type === 'pnrRollMan') {
      weight *= insideBias;
    }
    if (type === 'isolation' || type === 'pnrBallHandler' || type === 'misc') {
      weight *= 1 + (ctx.isoThreat - 0.5) * 0.3;
    }
    weights[type] = Math.max(0.05, weight);
  }
  return weights;
}

export type PossessionEndKind = 'start' | 'steal' | 'liveRebound' | 'deadBall' | 'make';

export interface TransitionContext {
  previousEnd: PossessionEndKind;
  /** Zone of the missed shot that produced a live defensive rebound. */
  reboundZone?: ShotZone;
  /** Offense pace dial, 0..100. */
  offPace: number;
  offStyle: OffStyleKey;
  /** Offense speed fit, 0..1. */
  speedFit: number;
  /** Defense transition defense, 0..1 (higher = better). */
  defTransitionDefense: number;
  defStyle?: DefStyleKey;
  playoff: boolean;
}

/**
 * Chance that the next possession starts before the defense is set.
 * Steals and long rebounds create most fast breaks; made baskets and dead
 * balls almost never do. Style, pace and the opponent's transition defense
 * adjust the base rate.
 */
export function transitionChance(ctx: TransitionContext): number {
  let base: number;
  if (ctx.previousEnd === 'steal') base = 0.85;
  else if (ctx.previousEnd === 'liveRebound') {
    const zoneMult =
      ctx.reboundZone === 'three'
        ? 1.22
        : ctx.reboundZone === 'mid'
          ? 1.1
          : ctx.reboundZone === 'close'
            ? 0.86
            : 0.8;
    base = 0.27 * zoneMult;
  } else if (ctx.previousEnd === 'make') base = 0.025;
  else base = 0;

  const paceMult = clamp(1 + ((ctx.offPace - 50) / 50) * 0.22, 0.78, 1.25);
  // Real 2024-25 fast-break points: fast teams (CHI, MEM) lead the league,
  // while slow iso-heavy teams (LAC, DAL) sit near the league average. Keep
  // the style edge modest instead of a large penalty for heliocentric.
  const styleMult = ctx.offStyle === 'pace-space' ? 1.14 : ctx.offStyle === 'heliocentric' ? 0.97 : 1;
  const speedMult = 0.86 + 0.28 * ctx.speedFit;
  const defMult = 1.24 - 0.5 * clamp(ctx.defTransitionDefense, 0, 1);
  const defStyleMult = ctx.defStyle === 'blitz' ? 1.06 : ctx.defStyle === 'zone' ? 0.92 : 1;
  const playoffMult = ctx.playoff ? 0.7 : 1;
  return clamp(base * paceMult * styleMult * speedMult * defMult * defStyleMult * playoffMult, 0, 0.95);
}

/** Base shot-zone mix (fractions of field-goal attempts) for each play type. */
export const PLAY_TYPE_ZONE_SHARES: Record<PlayType, Record<ShotZone, number>> = {
  transition: { inside: 0.48, close: 0.22, mid: 0.03, three: 0.27 },
  spotUp: { inside: 0.06, close: 0.15, mid: 0.13, three: 0.66 },
  pnrBallHandler: { inside: 0.27, close: 0.25, mid: 0.13, three: 0.35 },
  pnrRollMan: { inside: 0.54, close: 0.38, mid: 0.04, three: 0.04 },
  isolation: { inside: 0.2, close: 0.32, mid: 0.18, three: 0.3 },
  cut: { inside: 0.68, close: 0.3, mid: 0.015, three: 0.005 },
  offScreen: { inside: 0.03, close: 0.13, mid: 0.29, three: 0.55 },
  handoff: { inside: 0.18, close: 0.23, mid: 0.18, three: 0.41 },
  postUp: { inside: 0.26, close: 0.6, mid: 0.06, three: 0.08 },
  putback: { inside: 0.86, close: 0.13, mid: 0.008, three: 0.002 },
  misc: { inside: 0.16, close: 0.28, mid: 0.15, three: 0.41 },
};

export function shotZoneSharesForPlay(playType: PlayType): Record<ShotZone, number> {
  return PLAY_TYPE_ZONE_SHARES[playType];
}

export interface ShotQualityContext {
  playType: PlayType;
  zone: ShotZone;
  /** Passer's passing rating (0..99) or null when the shooter created his own shot. */
  passerRating: number | null;
  /** Offense playmaking IQ, 0..1 (good ball movement beats help defense). */
  playmakerIQ: number;
  /** Best help defender's interior/ring protection, 0..1. */
  helpDefense: number;
  /** Creator-vs-defender mismatch, -1..1 (positive = offense has the edge). */
  mismatch: number;
  /** Defense scrambling / out of position on the catch, -1..1 (positive = open look). */
  closeout: number;
  /** Shot-clock pressure, 0..1. */
  clockPressure: number;
  /** Transition defense quality, 0..1 (higher = better defense). */
  transitionDefense: number;
  secondChance: boolean;
  heave: boolean;
  defStyle?: DefStyleKey;
}

export interface ShotQuality {
  /** 0..1, centered on 0.5 for a league-average look. */
  quality: number;
  tag: 'open' | 'average' | 'contested';
}

/** Quality edge over a league-average look, applied to make probability. */
const PLAY_TYPE_QUALITY: Record<PlayType, number> = {
  transition: 0.09,
  spotUp: 0.02,
  pnrBallHandler: -0.02,
  pnrRollMan: 0.15,
  isolation: -0.07,
  cut: 0.2,
  offScreen: 0.05,
  handoff: 0,
  postUp: 0.0,
  putback: -0.08,
  misc: -0.13,
};

const PASS_TYPES: PlayType[] = [
  'spotUp',
  'cut',
  'offScreen',
  'handoff',
  'pnrRollMan',
  'transition',
];

const HELP_WEIGHT_BY_ZONE: Record<ShotZone, number> = {
  inside: 0.085,
  close: 0.06,
  mid: 0.03,
  three: 0.012,
};

/**
 * Judge how good a look is from the action, the helpers and the clock.
 * Returns a centered quality value (0.5 = league average look) plus a tag for
 * diagnostics and play-by-play.
 */
export function judgeShot(ctx: ShotQualityContext): ShotQuality {
  let q = 0.5 + PLAY_TYPE_QUALITY[ctx.playType];

  if (ctx.passerRating !== null && PASS_TYPES.includes(ctx.playType)) {
    q += ((ctx.passerRating - 70) / 100) * 0.07;
  }

  let helpWeight = HELP_WEIGHT_BY_ZONE[ctx.zone];
  if (ctx.defStyle === 'zone') helpWeight *= 1.25;
  else if (ctx.defStyle === 'drop') helpWeight *= 1.15;
  else if (ctx.defStyle === 'blitz') helpWeight *= 0.75;
  else if (ctx.defStyle === 'switch') helpWeight *= 0.95;
  let helpPenalty = (ctx.helpDefense - 0.5) * helpWeight;
  if (PASS_TYPES.includes(ctx.playType)) {
    helpPenalty *= 1 - 0.35 * clamp(ctx.playmakerIQ, 0, 1);
  }
  q -= helpPenalty;

  if (
    ctx.playType === 'isolation' ||
    ctx.playType === 'pnrBallHandler' ||
    ctx.playType === 'postUp'
  ) {
    q += clamp(ctx.mismatch, -1, 1) * 0.055;
  } else if (ctx.playType === 'cut' || ctx.playType === 'pnrRollMan') {
    q += clamp(ctx.mismatch, -1, 1) * 0.03;
  }

  if (
    ctx.playType === 'spotUp' ||
    ctx.playType === 'offScreen' ||
    ctx.playType === 'handoff'
  ) {
    q += clamp(ctx.closeout, -1, 1) * 0.06;
  }

  if (ctx.playType === 'transition') {
    q += (0.5 - clamp(ctx.transitionDefense, 0, 1)) * 0.08;
  }

  q -= clamp(ctx.clockPressure, 0, 1) * 0.045;
  if (ctx.secondChance) q -= 0.015;
  if (ctx.heave) q = Math.min(q, 0.12);

  const quality = clamp(q, 0.05, 0.95);
  return {
    quality,
    tag: quality >= 0.6 ? 'open' : quality <= 0.4 ? 'contested' : 'average',
  };
}

/** Maximum make-probability shift from shot quality (good or bad look). */
export const SHOT_QUALITY_MAX_SHIFT = 0.05;

/** Centered make-probability adjustment: quality 0.5 -> 0. */
export function shotQualityModifier(quality: number): number {
  return clamp(
    (quality - 0.5) * 2 * SHOT_QUALITY_MAX_SHIFT,
    -SHOT_QUALITY_MAX_SHIFT,
    SHOT_QUALITY_MAX_SHIFT
  );
}
