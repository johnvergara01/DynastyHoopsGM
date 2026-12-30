import { DefensiveSchemeStyle, Player, Team } from './types';
import { chemistrySimModifier, teamChemistryFromRoster } from './morale';
import {
  adjustedSkill,
  OffStyle,
  offStyleOf,
  paceFit,
  profileForRotation,
  RosterSkill,
  scoringGravity,
  skillFit,
  TeamStyleProfile,
} from './teamStyle';

export interface PlayerBoxScore {
  playerId: string;
  teamId: string;
  name: string;
  position: string;
  minutes: number;
  points: number;
  rebounds: number;
  offensiveRebounds: number;
  defensiveRebounds: number;
  assists: number;
  steals: number;
  blocks: number;
  turnovers: number;
  fgMade: number;
  fgAttempted: number;
  threePtMade: number;
  threePtAttempted: number;
  ftMade: number;
  ftAttempted: number;
  /** Personal fouls committed (optional for legacy stored box scores) */
  fouls?: number;
  /** True when the player started the game (optional for legacy saves) */
  isStarter?: boolean;
  /** Plus-minus while on the court (optional for legacy saves) */
  plusMinus?: number;
  fatigueEnd: number;
}

export interface GameInjuryEvent {
  playerId: string;
  description: string;
  daysRemaining: number;
  seasonEnding?: boolean;
}

export interface GameSimulationResult {
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number;
  awayScore: number;
  possessions: number;
  /** Number of overtime periods played (0 for a regulation game) */
  overtimes?: number;
  /** Points per period: 4 regulation quarters, then one entry per overtime */
  quarterScores?: { home: number[]; away: number[] };
  boxScores: Record<string, PlayerBoxScore>;
  playByPlay: string[];
  injuries?: GameInjuryEvent[];
}

type ShotZone = 'inside' | 'close' | 'mid' | 'three';
const SHOT_ZONES: ShotZone[] = ['inside', 'close', 'mid', 'three'];

const clamp = (val: number, min: number, max: number) =>
  Math.max(min, Math.min(max, val));

export const DEFAULT_SHOT_RATING_COEFFICIENT = 0.0045;

/** Largest home-court edge an arena can give (2% on its own make probability). */
export const HOME_COURT_EDGE_MAX = 0.02;

/**
 * Stable home-court edge for a team's arena: 0 to HOME_COURT_EDGE_MAX (0–2%).
 * A hash of the city and name keeps the edge for an arena the same across
 * saves and seasons without adding stored fields. Unknown names fall back to
 * the team id.
 */
export function homeCourtEdgeFor(team: Pick<Team, 'city' | 'name' | 'id'>): number {
  const arena = `${team.city ?? ''}|${team.name ?? ''}`.trim();
  const key = (arena.length > 1 ? arena : team.id ?? '').toLowerCase();
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) / 4294967295) * HOME_COURT_EDGE_MAX;
}

/** A team enters the penalty on its fifth regulation foul or fourth overtime
 * foul, and on its second foul in the final two minutes of either period. */
export function isTeamInPenalty(fouls: number, lastTwoFouls: number, overtime: boolean): boolean {
  return fouls > (overtime ? 3 : 4) || lastTwoFouls > 1;
}


/** Floor weight so zero-weight pick candidates stay selectable. */
const MIN_PICK_WEIGHT = 0.0001;

/**
 * Game-loop tuning constants. These values are calibrated (HANDOFF §73, §75,
 * §83) — change them with `npm run analyze:engine`, `npm run analyze:styles`
 * and `scripts/analyzeBlowouts.ts`, not by feel. Style-scheme coefficients in
 * `buildTeamPlan` stay inline next to their comments because they are tuned as
 * one block with the style sweep.
 */
// Possession model
const POSSESSION_BASE_PER_TEAM = 98;
const POSSESSION_RANDOM_SPREAD = 4;
const POSSESSION_MIN_PER_TEAM = 92;
const POSSESSION_MAX_PER_TEAM = 106;
const POSSESSION_SPEED_BASELINE = 78;
const POSSESSION_SPEED_SHIFT = 0.15;
const PACE_DIAL_MIDPOINT = 50;
const PACE_FACTOR_WEIGHT = 0.25;
const POSSESSION_SHARE_BASE = 0.5;
const POSSESSION_SHARE_EDGE = 0.014;
const POSSESSION_SHARE_SCALE = 30;
const POSSESSION_SHARE_MIN = 0.475;
const POSSESSION_SHARE_MAX = 0.525;
// Rating effectiveness
const FATIGUE_RATING_WEIGHT = 18;
const IQ_BASELINE = 70;
const IQ_CONSISTENCY_WEIGHT = 4;
const EFFECTIVE_RATING_MIN = 25;
const EFFECTIVE_RATING_MAX = 99;
// Lineup selection
const FOUL_OUT_COUNT = 6;
const LINEUP_WEIGHT_MIN = 0.25;
const LINEUP_DEFICIT_WEIGHT = 2.4;
const LINEUP_STARTER_BOOST = 4;
const LINEUP_FATIGUE_WEIGHT = 0.12;
const LINEUP_DUPLICATE_POSITION_WEIGHT = 0.35;
const LINEUP_GARBAGE_TIME_TARGET = 42;
const LINEUP_DEFICIT_CUTOFF = -3;
const LINEUP_OVER_MINUTES_WEIGHT = 0.05;
// Clutch lineups and timeouts
const CLUTCH_LINEUP_SECONDS = 120;
const CLUTCH_LINEUP_MARGIN = 6;
const CLUTCH_LINEUP_WEIGHT = 0.25;
const TIMEOUTS_PER_GAME = 7;
const TIMEOUT_RUN_POINTS = 7;
const TIMEOUT_FATIGUE_RELIEF = 4;
// Shot selection
const SHOT_ZONE_RATING_BASELINE = 50;
const SHOT_ZONE_PHYSICAL_BASELINE = 75;
const FINISHING_WEIGHT_EXPONENT = 2.2;
const CLOSE_RANGE_WEIGHT_EXPONENT = 2.0;
const MID_RANGE_WEIGHT_EXPONENT = 1.8;
const THREE_POINT_WEIGHT_EXPONENT = 2.1;
// Make probability
const MAKE_BASELINE_BY_ZONE: Record<ShotZone, number> = {
  inside: 0.645,
  close: 0.537,
  mid: 0.467,
  three: 0.348,
};
const MAKE_PROBABILITY_MIN = 0.18;
const MAKE_PROBABILITY_MAX = 0.78;
const FOUL_TROUBLE_FOULS = 5;
const FOUL_TROUBLE_FATIGUE = 22;
const DEFAULT_ZONE_BLEND = 0.5;
// Rebounds
const REBOUND_HEIGHT_BASELINE = 70;
const REBOUND_HEIGHT_WEIGHT = 1.4;
const REBOUND_WEIGHT_SCALE = 0.36;
// Stronger rebounders draw a bigger share of their team's boards.
const REBOUND_SELECT_EXPONENT = 3.2;
const MIN_OFFENSIVE_REBOUND_WEIGHT = 2;
const MIN_DEFENSIVE_REBOUND_WEIGHT = 4;
// Game flow
const REGULATION_MINUTES = 48;
const OVERTIME_MINUTES = 5;
const MAX_OVERTIMES = 8;
const REGULATION_QUARTERS = 4;
const MIN_OVERTIME_POSSESSIONS = 2;
const GARBAGE_TIME_POSSESSION_SHARE = 0.82;
const GARBAGE_TIME_MARGIN = 14;
// Real game clock (seconds). Possessions last 4–24 s and are scaled to the
// pace-based possession target so a 48-minute game still has ~200 possessions.
const PERIOD_SECONDS = (REGULATION_MINUTES * 60) / REGULATION_QUARTERS; // 720
const OVERTIME_PERIOD_SECONDS = OVERTIME_MINUTES * 60; // 300
const POSSESSION_SECONDS_MIN = 4;
const POSSESSION_SECONDS_MAX = 24;
const QUICK_POSSESSION_MIN = 4;
const QUICK_POSSESSION_MAX = 9;
const NORMAL_POSSESSION_MIN = 9;
const NORMAL_POSSESSION_MAX = 19;
const LATE_POSSESSION_MIN = 19;
const LATE_POSSESSION_MAX = 24;
// Clock management: hold for the last shot inside the shot clock; push for a
// two-for-one with 24–40 s left in a close period.
const LAST_SHOT_WINDOW_SECONDS = 24;
const TWO_FOR_ONE_MIN_WINDOW = 24;
const TWO_FOR_ONE_MAX_WINDOW = 40;
const TWO_FOR_ONE_PROB = 0.6;
// Late-game clock usage (game seconds remaining).
const CLUTCH_SECONDS = 40;
const TRAILING_QUICK_MIN = 4;
const TRAILING_QUICK_MAX = 8;
const LEADING_SLOW_MIN = 16;
const LEADING_SLOW_MAX = 24;
const BUZZER_HEAVE_SECONDS = 1.5;
const BUZZER_HEAVE_MAKE_MULT = 0.55;
// In-game fatigue
const STAMINA_BASELINE = 115;
const FATIGUE_GAIN_BASE = 0.45;
const FATIGUE_GAIN_MIN = 0.08;
const FATIGUE_GAIN_MAX = 0.65;
const FATIGUE_HUSTLE_WEIGHT = 0.35;
const FATIGUE_RECOVERY_BASE = 0.35;
const FATIGUE_RECOVERY_STAMINA_WEIGHT = 0.25;
// Turnovers, passing and ball handlers
const BASE_TURNOVER_PROB = 0.125;
const TURNOVER_RATING_WEIGHT = 0.002;
const TURNOVER_PROB_MIN = 0.055;
const TURNOVER_PROB_MAX = 0.28;
const STEAL_ON_TURNOVER_PROB = 0.62;
const HANDLER_HANDLE_WEIGHT = 0.35;
const HANDLER_PASS_WEIGHT = 0.45;
const HANDLER_GRAVITY_WEIGHT = 0.2;
const DEFENDER_PERIMETER_WEIGHT = 0.6;
const DEFENDER_STEAL_WEIGHT = 0.4;
const HELIOCENTRIC_HANDLER_BASE = 40;
const HELIOCENTRIC_HANDLER_EXPONENT = 1.4;
const HELIOCENTRIC_STAMINA_BASE = 1.2;
const HELIOCENTRIC_STAMINA_COST_MIN = 0.35;
const HELIOCENTRIC_STAMINA_COST_MAX = 1.1;
const HELIOCENTRIC_STAMINA_COST_WEIGHT = 0.08;
const PASS_TENDENCY_BASE = 1.02;
const PASS_TENDENCY_MIN = 0.15;
const PASS_TENDENCY_MAX = 0.97;
// Shot-volume hierarchy: better scorers shoot more and pass less.
// Handler pass tendency drops as his scoring gravity rises above the pivot.
const PASS_GRAVITY_PIVOT = 78;
const PASS_GRAVITY_WEIGHT = 0.016;
// Pass targets are picked by scoring gravity (weight = (gravity / base) ^ exp).
const SHOOTER_GRAVITY_BASE = 70;
const SHOOTER_GRAVITY_EXPONENT = 3.2;
// Heliocentric extra handler weight for the on-court top scorer (x (1 + boost * conc)).
const HELIOCENTRIC_FEATURE_BOOST = 0.7;
// Matchups, shooting fouls, blocks and assists
const MISMATCH_MIN_WEIGHT = 8;
const PNR_MISMATCH_BASE = 120;
const PNR_HUNT_BASE = 0.65;
const PNR_HUNT_SKILL_WEIGHT = 0.7;
const SWITCH_MISMATCH_BASE = 50;
const SWITCH_MISMATCH_SCALE = 2;
const MISMATCH_RATING_BASELINE = 70;
const MOTION_VS_SWITCH_PENALTY = 0.12;
const MOTION_VS_SWITCH_FLOOR = 0.55;
const PNR_IQ_PENALTY_WEIGHT = 0.005;
const PNR_IQ_PENALTY_MAX = 0.05;
const PASSER_VS_BLITZ_BONUS = 0.075;
const BLITZ_PERIMETER_MITIGATION = 0.35;
const BLITZ_IQ_MITIGATION = 0.4;
const ZONE_IQ_BASELINE = 74;
const ZONE_PASSING_BASELINE = 72;
const ZONE_IQ_WEIGHT = 0.004;
const ZONE_PASSING_WEIGHT = 0.002;
const ZONE_MITIGATION_BASE = 1.15;
const ZONE_MITIGATION_IQ_WEIGHT = 0.35;
const ZONE_IQ_EDGE_MAX = 0.06;
const MAKE_PROB_FLOOR = 0.05;
const MAKE_PROB_CEILING = 0.92;
// Shooting-luck regression: each team's running (points scored − points
// expected) pulls its next make probability the other way, so a hot or cold
// night settles back toward the team's true level. SHOT_LUCK_PULL is the
// make-probability shift per point of excess scoring; 0 = pure independent
// rolls. Tuned with scripts/analyzeBlowouts.ts (see HANDOFF §5).
const SHOT_LUCK_PULL = 0.003;
const SHOT_LUCK_SHIFT_MAX = 0.05;
const FOUL_PROB_PAINT = 0.158;
const FOUL_PROB_PERIMETER = 0.052;
// Non-shooting reach-in foul on the ball handler. In the penalty it sends the
// handler to the line; otherwise the offense keeps the ball. The rate is
// neutral across schemes so it does not favor or punish a defense style.
const REACH_FOUL_PROB = 0.11;
// A share of missed shots ends in a team rebound (ball out of bounds) with no
// player credited. Adds rebound-outcome variety and trims player totals.
const TEAM_REBOUND_PROB = 0.015;
const AND_ONE_FACTOR = 0.22;
const AND_ONE_MIN = 0.03;
const AND_ONE_MAX = 0.18;
const FREE_THROW_MIN = 0.45;
const FREE_THROW_MAX = 0.96;
const BLOCK_WEIGHT_RATING = 0.65;
const BLOCK_WEIGHT_VERTICAL = 0.35;
const BLOCK_RATING_BASELINE = 50;
const BLOCK_PROB_WEIGHT = 0.004;
const BLOCK_PROB_MIN = 0.01;
const BLOCK_PROB_MAX = 0.16;
// Elite rim protectors draw a much larger share of their team's blocks.
const BLOCK_SELECT_EXPONENT = 2.6;
// Elite ball thieves draw a larger share of their team's steals.
const STEAL_SELECT_EXPONENT = 2.8;
// Modern shot diet: more threes per two-point attempt than the raw zone weights.
const THREE_VOLUME_SCALE = 2.05;
const ASSIST_PASSING_DIVISOR = 62;
const ASSIST_PROB_MIN = 0.45;
const ASSIST_PROB_MAX = 0.95;
// A shot created off a pass is an easier look: small make-probability bonus
// scaled by the passer's passing rating.
const CATCH_SHOOT_BONUS = 0.02;
// Injuries
const INJURY_SEASON_ENDING_PROB = 0.05;
const INJURY_SEASON_ENDING_DAYS = 400;
const INJURY_DURABILITY_FACTOR_MIN = 0.05;
const INJURY_BASE_PROB = 0.011;
const INJURY_MINUTES_BASELINE = 30;
/** Fatigue above this line adds injury risk (0..100 scale). */
const INJURY_FATIGUE_THRESHOLD = 40;
/** Extra injury probability at fatigue 100 (0.4 = +40%). */
const INJURY_FATIGUE_MAX_BOOST = 0.4;

/**
 * Scratch buffer for weighted picks. The game loop is synchronous and picks
 * never nest, so one module-level buffer avoids allocating an array of
 * weighted candidate objects on every possession.
 */
const pickWeights: number[] = [];

/** Picks an index from pickWeights[0..count-1] with one Math.random roll. */
/**
 * Samples how long one possession lasts, in seconds. The mix of quick, normal
 * and late-clock possessions shifts with the offense's pace dial, then the
 * distribution is scaled so its mean matches the game's possession target.
 */
function samplePossessionSeconds(targetMean: number, paceDial: number): number {
  const paceNorm = (paceDial - PACE_DIAL_MIDPOINT) / 50;
  const quickShare = clamp(0.28 + paceNorm * 0.1, 0.16, 0.4);
  const lateShare = clamp(0.28 - paceNorm * 0.05, 0.2, 0.36);
  const normalShare = Math.max(0.1, 1 - quickShare - lateShare);
  const roll = Math.random();
  let sec: number;
  if (roll < quickShare) {
    sec =
      QUICK_POSSESSION_MIN +
      Math.random() * (QUICK_POSSESSION_MAX - QUICK_POSSESSION_MIN);
  } else if (roll < quickShare + normalShare) {
    sec =
      NORMAL_POSSESSION_MIN +
      Math.random() * (NORMAL_POSSESSION_MAX - NORMAL_POSSESSION_MIN);
  } else {
    sec =
      LATE_POSSESSION_MIN +
      Math.random() * (LATE_POSSESSION_MAX - LATE_POSSESSION_MIN);
  }
  const mean =
    quickShare * ((QUICK_POSSESSION_MIN + QUICK_POSSESSION_MAX) / 2) +
    normalShare * ((NORMAL_POSSESSION_MIN + NORMAL_POSSESSION_MAX) / 2) +
    lateShare * ((LATE_POSSESSION_MIN + LATE_POSSESSION_MAX) / 2);
  return clamp(sec * (targetMean / mean), POSSESSION_SECONDS_MIN, POSSESSION_SECONDS_MAX);
}

function weightedIndex(count: number): number {
  let total = 0;
  for (let i = 0; i < count; i++) {
    const w = Math.max(MIN_PICK_WEIGHT, pickWeights[i]);
    pickWeights[i] = w;
    total += w;
  }
  let roll = Math.random() * total;
  for (let i = 0; i < count; i++) {
    roll -= pickWeights[i];
    if (roll <= 0) return i;
  }
  return count - 1;
}

function rollGamePossessions(homeRoster: Player[], awayRoster: Player[]): number {
  const all = [...homeRoster, ...awayRoster];
  const avgSpeed =
    all.reduce((sum, p) => sum + p.ratings.speed, 0) / Math.max(1, all.length);
  const speedShift = (avgSpeed - POSSESSION_SPEED_BASELINE) * POSSESSION_SPEED_SHIFT;
  const perTeam = Math.round(
    clamp(
      POSSESSION_BASE_PER_TEAM +
        (Math.random() * (POSSESSION_RANDOM_SPREAD * 2) - POSSESSION_RANDOM_SPREAD) +
        speedShift,
      POSSESSION_MIN_PER_TEAM,
      POSSESSION_MAX_PER_TEAM
    )
  );
  return perTeam * 2;
}

function createEmptyBoxScore(player: Player): PlayerBoxScore {
  return {
    playerId: player.id,
    teamId: player.teamId ?? '',
    name: `${player.firstName} ${player.lastName}`,
    position: player.position,
    minutes: 0,
    points: 0,
    rebounds: 0,
    offensiveRebounds: 0,
    defensiveRebounds: 0,
    assists: 0,
    steals: 0,
    blocks: 0,
    turnovers: 0,
    fgMade: 0,
    fgAttempted: 0,
    threePtMade: 0,
    threePtAttempted: 0,
    ftMade: 0,
    ftAttempted: 0,
    fouls: 0,
    isStarter: false,
    plusMinus: 0,
    fatigueEnd: player.fatigue,
  };
}

/**
 * Computes effective rating after fatigue and IQ consistency.
 * High fatigue reduces output; high IQ stabilizes consistency.
 */
function effectiveRating(base: number, iq: number, fatigue: number): number {
  const fatiguePenalty = (fatigue / 100) * FATIGUE_RATING_WEIGHT;
  const iqConsistencyBonus = ((iq - IQ_BASELINE) / 100) * IQ_CONSISTENCY_WEIGHT;
  return clamp(base - fatiguePenalty + iqConsistencyBonus, EFFECTIVE_RATING_MIN, EFFECTIVE_RATING_MAX);
}

interface LineupCacheEntry {
  /** Eligible players in rotation-minutes order (desc). */
  sortedByTarget: Player[];
  /** Ids of the nominal five (starters, or the top five by target). */
  poolIds: Set<string>;
}

interface LineupPrep {
  /** Whole roster stably sorted by rotation minutes (desc). */
  sortedRoster: Player[];
  startingIds: Set<string>;
  /** Set once any defender reaches 6 fouls; switches to the generic path. */
  hasFoulOuts: boolean;
  /** Precomputed lineups while nobody has fouled out. */
  normal: LineupCacheEntry;
  garbage: LineupCacheEntry;
}

function buildLineupEntry(sortedByTarget: Player[], startingIds: Set<string>): LineupCacheEntry {
  const starters = sortedByTarget.filter((p) => startingIds.has(p.id));
  const pool = starters.length >= 5 ? starters : sortedByTarget.slice(0, 5);
  return { sortedByTarget, poolIds: new Set(pool.map((p) => p.id)) };
}

function buildLineupPrep(roster: Player[], startingIds: string[]): LineupPrep {
  // Rotation minutes and injuries do not change during a game. Filtering this
  // stable order to an eligible subset gives the same order as sorting the
  // subset, so the orders are built once per game and reused every possession.
  const sortedRoster = [...roster].sort((a, b) => b.rotationMinutes - a.rotationMinutes);
  const healthyIds = new Set(
    roster.filter((p) => !p.injury || p.injury.daysRemaining <= 0).map((p) => p.id)
  );
  const healthySorted = sortedRoster.filter((p) => healthyIds.has(p.id));
  const availableSorted = healthySorted;
  const rotationSorted = availableSorted.filter((p) => p.rotationMinutes > 0);
  const ids = new Set(startingIds);
  return {
    sortedRoster,
    startingIds: ids,
    hasFoulOuts: false,
    normal: buildLineupEntry(
      rotationSorted.length >= 5 ? rotationSorted : availableSorted,
      ids
    ),
    garbage: buildLineupEntry(availableSorted, ids),
  };
}

/** How much a player helps in a close game's final minutes: IQ, free throws, shot creation. */
function clutchLineupScore(p: Player): number {
  return (
    (p.ratings.offenseIQ +
      p.ratings.defenseIQ +
      p.ratings.freeThrow +
      Math.max(p.ratings.threePoint, p.ratings.midRange, p.ratings.closeRange)) /
      4 -
    65
  );
}

/** Fast path: picks five players from a precomputed lineup entry. */
function pickFromEntry(
  entry: LineupCacheEntry,
  boxScores: Record<string, PlayerBoxScore>,
  garbageTime: boolean,
  clutch = false
): Player[] {
  const sortedByTarget = entry.sortedByTarget;
  const poolIds = entry.poolIds;
  const n = sortedByTarget.length;
  const baseWeights: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const p = sortedByTarget[i];
    const bs = boxScores[p.id];
    const minsPlayed = bs?.minutes ?? 0;
    // Garbage time inverts the target: deep-bench minutes are favored so
    // starters can rest in decided games.
    const target = garbageTime
      ? LINEUP_GARBAGE_TIME_TARGET - p.rotationMinutes
      : p.rotationMinutes;
    const deficit = target - minsPlayed;
    const starterBoost =
      !garbageTime && poolIds.has(p.id) && minsPlayed < p.rotationMinutes
        ? LINEUP_STARTER_BOOST
        : 0;
    const fatiguePenalty = (bs?.fatigueEnd ?? p.fatigue) * LINEUP_FATIGUE_WEIGHT;
    const clutchBoost =
      clutch && !garbageTime
        ? Math.max(0, clutchLineupScore(p) * CLUTCH_LINEUP_WEIGHT)
        : 0;
    baseWeights[i] =
      deficit <= LINEUP_DEFICIT_CUTOFF
        ? LINEUP_OVER_MINUTES_WEIGHT
        : Math.max(
            LINEUP_WEIGHT_MIN,
            deficit * LINEUP_DEFICIT_WEIGHT + starterBoost - fatiguePenalty + clutchBoost
          );
  }

  const chosen: Player[] = [];
  const chosenPositions = new Set<string>();
  const available: number[] = new Array(n);
  for (let i = 0; i < n; i++) available[i] = i;
  const slotWeights: number[] = new Array(n);
  while (chosen.length < 5 && available.length > 0) {
    // Positional fit: strongly prefer covering all five positions. A player who
    // duplicates an already-chosen position is still eligible (injury
    // emergencies and thin positional pools must always field a lineup) but at
    // a big discount. Same pick order and one random roll per pick as before.
    let total = 0;
    for (let slot = 0; slot < available.length; slot++) {
      const p = sortedByTarget[available[slot]];
      const weight =
        baseWeights[available[slot]] *
        (chosenPositions.has(p.position) ? LINEUP_DUPLICATE_POSITION_WEIGHT : 1);
      const w = Math.max(MIN_PICK_WEIGHT, weight);
      slotWeights[slot] = w;
      total += w;
    }
    let roll = Math.random() * total;
    let pickedSlot = available.length - 1;
    for (let slot = 0; slot < available.length; slot++) {
      roll -= slotWeights[slot];
      if (roll <= 0) {
        pickedSlot = slot;
        break;
      }
    }
    const pickedIdx = available[pickedSlot];
    const picked = sortedByTarget[pickedIdx];
    chosen.push(picked);
    chosenPositions.add(picked.position);
    available.splice(pickedSlot, 1);
  }
  return chosen;
}

function selectActiveLineup(
  roster: Player[],
  startingIds: string[],
  boxScores: Record<string, PlayerBoxScore>,
  garbageTime = false,
  prep?: LineupPrep,
  clutch = false
): Player[] {
  if (prep && !prep.hasFoulOuts) {
    return pickFromEntry(garbageTime ? prep.garbage : prep.normal, boxScores, garbageTime, clutch);
  }
  const healthy = roster.filter((p) => !p.injury || p.injury.daysRemaining <= 0);
  // Foul-out rule: 6 personal fouls removes a player for the rest of the game
  const notFouledOut = healthy.filter((p) => (boxScores[p.id]?.fouls ?? 0) < FOUL_OUT_COUNT);
  const availableRoster =
    notFouledOut.length >= 5 ? notFouledOut : healthy.length >= 5 ? healthy : roster;
  const rotationPool = availableRoster.filter((p) => p.rotationMinutes > 0);
  // In garbage time the whole bench is eligible so starters can rest and
  // deep-bench players (0 rotation minutes) actually get on the floor.
  const eligible = garbageTime
    ? availableRoster
    : rotationPool.length >= 5
      ? rotationPool
      : availableRoster;
  let sortedByTarget: Player[];
  if (prep) {
    if (eligible === roster) {
      sortedByTarget = prep.sortedRoster;
    } else {
      const eligibleIds = new Set(eligible.map((p) => p.id));
      sortedByTarget = prep.sortedRoster.filter((p) => eligibleIds.has(p.id));
    }
  } else {
    sortedByTarget = [...eligible].sort((a, b) => b.rotationMinutes - a.rotationMinutes);
  }
  const starters = eligible.filter((p) =>
    prep ? prep.startingIds.has(p.id) : startingIds.includes(p.id)
  );
  const pool = starters.length >= 5 ? starters : sortedByTarget.slice(0, 5);
  const poolIds = new Set(pool.map((p) => p.id));

  const baseWeights = sortedByTarget.map((p) => {
    const minsPlayed = boxScores[p.id]?.minutes ?? 0;
    // Garbage time inverts the target: deep-bench minutes are favored so
    // starters can rest in decided games.
    const target = garbageTime
      ? LINEUP_GARBAGE_TIME_TARGET - p.rotationMinutes
      : p.rotationMinutes;
    const deficit = target - minsPlayed;
    const starterBoost =
      !garbageTime && poolIds.has(p.id) && minsPlayed < p.rotationMinutes
        ? LINEUP_STARTER_BOOST
        : 0;
    const fatiguePenalty =
      (boxScores[p.id]?.fatigueEnd ?? p.fatigue) * LINEUP_FATIGUE_WEIGHT;
    const clutchBoost =
      clutch && !garbageTime
        ? Math.max(0, clutchLineupScore(p) * CLUTCH_LINEUP_WEIGHT)
        : 0;
    return deficit <= LINEUP_DEFICIT_CUTOFF
      ? LINEUP_OVER_MINUTES_WEIGHT
      : Math.max(
          LINEUP_WEIGHT_MIN,
          deficit * LINEUP_DEFICIT_WEIGHT + starterBoost - fatiguePenalty + clutchBoost
        );
  });

  const chosen: Player[] = [];
  const chosenPositions = new Set<string>();
  const available: number[] = sortedByTarget.map((_, i) => i);
  while (chosen.length < 5 && available.length > 0) {
    // Positional fit: strongly prefer covering all five positions. A player who
    // duplicates an already-chosen position is still eligible (injury
    // emergencies and thin positional pools must always field a lineup) but at
    // a big discount. Same pick order and one random roll per pick as before.
    const pickWeights: number[] = [];
    let total = 0;
    for (const idx of available) {
      const p = sortedByTarget[idx];
      const weight =
        baseWeights[idx] *
        (chosenPositions.has(p.position) ? LINEUP_DUPLICATE_POSITION_WEIGHT : 1);
      const w = Math.max(MIN_PICK_WEIGHT, weight);
      pickWeights.push(w);
      total += w;
    }
    let roll = Math.random() * total;
    let pickedSlot = available.length - 1;
    for (let slot = 0; slot < available.length; slot++) {
      roll -= pickWeights[slot];
      if (roll <= 0) {
        pickedSlot = slot;
        break;
      }
    }
    const pickedIdx = available[pickedSlot];
    const picked = sortedByTarget[pickedIdx];
    chosen.push(picked);
    chosenPositions.add(picked.position);
    available.splice(pickedSlot, 1);
  }
  return chosen;
}

function chooseShotZone(
  shooter: Player,
  fatigue: number,
  threeMult = 1,
  insideMult = 1
): ShotZone {
  const r = shooter.ratings;
  const insideW =
    Math.pow(
      effectiveRating(r.finishing, r.offenseIQ, fatigue) / SHOT_ZONE_RATING_BASELINE,
      FINISHING_WEIGHT_EXPONENT
    ) *
    (r.vertical / SHOT_ZONE_PHYSICAL_BASELINE) *
    insideMult;
  const closeW =
    Math.pow(
      effectiveRating(r.closeRange, r.offenseIQ, fatigue) / SHOT_ZONE_RATING_BASELINE,
      CLOSE_RANGE_WEIGHT_EXPONENT
    ) *
    (r.strength / SHOT_ZONE_PHYSICAL_BASELINE) *
    insideMult;
  const midW =
    Math.pow(
      effectiveRating(r.midRange, r.offenseIQ, fatigue) / SHOT_ZONE_RATING_BASELINE,
      MID_RANGE_WEIGHT_EXPONENT
    ) * insideMult;
  // Team system nudges the shot diet toward (or away from) the arc
  const threeW =
    Math.pow(
      effectiveRating(r.threePoint, r.offenseIQ, fatigue) / SHOT_ZONE_RATING_BASELINE,
      THREE_POINT_WEIGHT_EXPONENT
    ) * threeMult;

  pickWeights[0] = insideW;
  pickWeights[1] = closeW;
  pickWeights[2] = midW;
  pickWeights[3] = threeW;
  return SHOT_ZONES[weightedIndex(4)];
}

function defenderZoneBase(defender: Player, zone: ShotZone): number {
  const dr = defender.ratings;
  if (zone === 'three') return dr.perimeterDefense * 0.75 + dr.defenseIQ * 0.25;
  if (zone === 'mid') {
    return dr.perimeterDefense * 0.5 + dr.interiorDefense * 0.25 + dr.defenseIQ * 0.25;
  }
  return dr.interiorDefense * 0.7 + dr.strength * 0.15 + dr.defenseIQ * 0.15;
}

function baseMakeProbability(
  shooter: Player,
  defender: Player,
  zone: ShotZone,
  fatigue: number,
  defenderFouls = 0,
  zoneLineupAvgDef?: number,
  shotRatingCoefficient = DEFAULT_SHOT_RATING_COEFFICIENT,
  zoneBlend = DEFAULT_ZONE_BLEND,
  defenderFatigue = defender.fatigue ?? 0
): number {
  const sr = shooter.ratings;
  const dr = defender.ratings;

  const offEff = effectiveRating(
    zone === 'inside'
      ? sr.finishing
      : zone === 'close'
        ? sr.closeRange
        : zone === 'mid'
          ? sr.midRange
          : sr.threePoint,
    sr.offenseIQ,
    fatigue
  );

  const rawDefBase = defenderZoneBase(defender, zone);
  const defBase =
    zoneLineupAvgDef !== undefined
      ? rawDefBase * (1 - zoneBlend) + zoneLineupAvgDef * zoneBlend
      : rawDefBase;

  // Foul trouble (5+) makes a defender less effective — they play tentatively
  const defFatigue =
    defenderFatigue + (defenderFouls >= FOUL_TROUBLE_FOULS ? FOUL_TROUBLE_FATIGUE : 0);
  const defEff = effectiveRating(defBase, dr.defenseIQ, defFatigue);
  const diff = (offEff - defEff) * shotRatingCoefficient;

  return clamp(
    MAKE_BASELINE_BY_ZONE[zone] + diff,
    MAKE_PROBABILITY_MIN,
    MAKE_PROBABILITY_MAX
  );
}

function resolveRebound(
  offense: Player[],
  defense: Player[],
  boxScores: Record<string, PlayerBoxScore>,
  playByPlay: string[],
  offRebMult = 1
): { rebounder: Player | null; isOffensive: boolean } {
  // Rare team rebound: the ball bounces out of bounds off a player, so no
  // individual gets credit and the defense takes possession.
  if (Math.random() < TEAM_REBOUND_PROB) {
    playByPlay.push('The rebound goes off a player and out of bounds.');
    return { rebounder: null, isOffensive: false };
  }
  const offCount = offense.length;
  for (let i = 0; i < offCount; i++) {
    const p = offense[i];
    const r = p.ratings;
    const heightFactor = (p.heightInches - REBOUND_HEIGHT_BASELINE) * REBOUND_HEIGHT_WEIGHT;
    const score =
      r.offensiveRebounding * 0.5 +
      r.vertical * 0.2 +
      r.hustle * 0.2 +
      r.strength * 0.1 +
      heightFactor;
    pickWeights[i] = Math.max(
      MIN_OFFENSIVE_REBOUND_WEIGHT,
      Math.pow(Math.max(1, score), REBOUND_SELECT_EXPONENT) * REBOUND_WEIGHT_SCALE * offRebMult
    );
  }

  for (let i = 0; i < defense.length; i++) {
    const p = defense[i];
    const r = p.ratings;
    const heightFactor = (p.heightInches - REBOUND_HEIGHT_BASELINE) * REBOUND_HEIGHT_WEIGHT;
    const score =
      r.defensiveRebounding * 0.52 +
      r.strength * 0.18 +
      r.vertical * 0.15 +
      r.hustle * 0.15 +
      heightFactor;
    pickWeights[offCount + i] = Math.max(
      MIN_DEFENSIVE_REBOUND_WEIGHT,
      Math.pow(Math.max(1, score), REBOUND_SELECT_EXPONENT)
    );
  }

  const idx = weightedIndex(offCount + defense.length);
  const isOffensive = idx < offCount;
  const player = isOffensive ? offense[idx] : defense[idx - offCount];
  const bs = boxScores[player.id];
  bs.rebounds += 1;
  if (isOffensive) {
    bs.offensiveRebounds += 1;
    playByPlay.push(`${player.lastName} grabs an offensive rebound.`);
  } else {
    bs.defensiveRebounds += 1;
  }

  return {
    rebounder: player,
    isOffensive,
  };
}

/** Everything the sim needs to know about how a team plays this game. */
interface TeamPlan {
  offStyle: OffStyle;
  defStyle?: DefensiveSchemeStyle;
  /** Talent-adjusted style-fit inputs (see adjustedSkill) */
  avgOffIQ: number;
  avgDefIQ: number;
  avgPassing: number;
  /** Defense's perimeter-defense skill, 0..1 */
  perimDefFit: number;
  /** How well this roster holds up when switching every action, 0..1 */
  switchVersatility: number;
  /** How much a zone hides weak individual defenders, 0..1 */
  zoneBlend: number;
  /** Heliocentric creator concentration, 0..1 (0 = not Heliocentric) */
  helioConc: number;
  /** Extra Blitz turnover pressure vs Heliocentric, scaled by both rosters */
  blitzVsHelioPressure: number;
  /** Handler pass tendency, scaled by roster skills */
  passScale: number;
  /** Roster-adjusted pace (deviation from 50 amplified/dampened by fit) */
  pace: number;
  /** How well the roster handles its chosen pace (1 = neutral) */
  fit: number;
  /** Shot-zone weight multipliers for this team's own offense */
  threeWMult: number;
  insideWMult: number;
  /** Make-probability multiplier for this team's own shots */
  makeMult: number;
  /** Opponent shot-weight modifiers imposed by this team's defense */
  funnelThree: number;
  funnelInside: number;
  /** Make-probability modifier this defense applies per shot zone */
  makeMod: (zone: ShotZone) => number;
  /** Multiplier on opponent offensive rebounding (switch/zone give up boards) */
  offRebAllowedMult: number;
  /** Added to the opponent's turnover probability (perimeter pressure) */
  tovPressure: number;
  /** Added to this team's own turnover probability when over-pacing */
  paceRisk: number;
}

/** Reads the defensive scheme, tolerating pre-rename saves (defensivePressure). */
function schemeValue(team: Team): number {
  const s = team.strategy as
    | (Team['strategy'] & { defensivePressure?: number })
    | undefined;
  return s?.defensiveScheme ?? s?.defensivePressure ?? 50;
}

const starFactor = (prof: TeamStyleProfile) =>
  clamp((prof.starGap - 10) / 10, 0, 1);

function buildTeamPlan(
  team: Team,
  prof: TeamStyleProfile,
  oppProf: TeamStyleProfile,
  oppTeam: Team,
  chemistryMult = 1
): TeamPlan {
  const fit = paceFit(prof);
  const rawPace = team.strategy?.pace ?? 50;
  // Roster fit amplifies or dampens the pace dial: a fast young team at
  // pace 75 plays faster than a slow old team at pace 75.
  const pace = 50 + (rawPace - 50) * (0.6 + 0.8 * fit);
  const threeRate = team.strategy?.threePointRate ?? 50;
  const scheme = schemeValue(team);

  // Fit inputs use talent-adjusted skills: raw ratings rise ~1:1 with roster
  // overall, so using them directly would pay for overall talent twice (on top
  // of the shot model) and steepen mismatches. Talent adjustment keeps the
  // style fit signal (roster strengths relative to its overall level).
  const rel = (skill: RosterSkill) => adjustedSkill(prof, skill);
  const oppRel = (skill: RosterSkill) => adjustedSkill(oppProf, skill);
  const perimFit = skillFit(rel('perimeterOff'));
  const insideFit = skillFit(rel('interiorOff'));
  const perD = skillFit(rel('perimeterDef'));
  const intD = skillFit(rel('interiorDef'));
  const spdFit = skillFit(rel('avgSpeed'));
  const stmFit = skillFit(rel('avgStamina'));
  const stlFit = skillFit(rel('avgSteals'));
  const blkFit = skillFit(rel('avgBlocks'));
  const rebFit = skillFit(rel('avgRebounding'));
  const passFit = skillFit(rel('avgPassing'));
  const offIqFit = skillFit(rel('avgOffIQ'));
  // Heliocentric looks at the best scorer's shot gravity, so a star big man
  // with modest ball handling still draws the offense the same way a guard does.
  const helioStar = clamp((prof.topOffenseGap - 5) / 10, 0, 1);

  // Opponent fits: every style effect scales with who is on the other side.
  const oppPerimFit = skillFit(oppRel('perimeterOff'));
  const oppInsideFit = skillFit(oppRel('interiorOff'));
  const oppRebFit = skillFit(oppRel('avgRebounding'));
  const oppHandleFit = skillFit(oppRel('avgBallHandling'));
  const oppPassFit = skillFit(oppRel('avgPassing'));
  const oppStar = starFactor(oppProf);
  const oppOffStyle = offStyleOf(oppTeam.strategy);
  const oppThreeRate = oppTeam.strategy?.threePointRate ?? 50;

  const offStyle = offStyleOf(team.strategy);
  const defStyle = team.strategy?.defStyle;

  // Switch Everything needs defenders who can guard the arc and the paint.
  const switchVersatility =
    Math.min(perD, intD) * 0.65 + ((perD + intD) / 2) * 0.35;
  // Rim protection (interior defense + shot blocking) drives Drop's value.
  const rimFit = 0.5 * intD + 0.5 * blkFit;
  // A zone hides weak links more when the roster lacks two-way defenders.
  const zoneBlend = 0.35 + 0.35 * (1 - Math.min(perD, intD));
  // Heliocentric concentration grows with the gap between star and roster.
  const helioConc = offStyle === 'heliocentric' ? 0.4 + 0.6 * helioStar : 0;

  // Offense: shot diet follows the dial, scaled by whether the roster can
  // actually shoot it. Mismatched styles lose efficiency at make time.
  const dietFit =
    1 + ((threeRate - 50) / 100) * (perimFit - insideFit) * 0.45;
  // Fast teams get a small transition efficiency edge only if the roster fits;
  // most of the pace value is extra possessions, not a better half-court shot.
  // Pace & Space fit: pace fit plus centered speed, stamina and perimeter
  // shooting terms (league means 0.47 / 0.52 / 0.458) so legs and shooting
  // decide who benefits, not just the pace dial.
  const paceBonus =
    offStyle === 'pace-space'
      ? Math.max(0, (pace - 62) / 38) * fit * 0.018 +
        0.15 * (spdFit - 0.47) +
        0.1 * (stmFit - 0.52) +
        0.15 * (perimFit - 0.458)
      : 0;
  const iqBoost =
    offStyle === 'motion'
      ? clamp(
          1.017 +
            (rel('avgOffIQ') - 73) * 0.012 +
            (rel('avgPassing') - 72) * 0.02,
          0.85,
          1.25
        )
      : 1;
  // PnR needs a handler and a finisher. Centered near the league mean combo
  // (~0.52) so the average scheme stays neutral while specialist rosters gain.
  const pnrCombo = 0.45 * skillFit(rel('avgBallHandling')) + 0.55 * insideFit;
  const pnrBoost = offStyle === 'pnr' ? 1.02 + 0.25 * (pnrCombo - 0.52) : 1;
  const helioBoost =
    offStyle === 'heliocentric'
      ? 1 + 0.008 + clamp((prof.starGap - 10) * 0.006, 0, 0.08)
      : 1;
  const threeWMult = 1 + ((threeRate - 50) / 100) * (0.5 + perimFit * 1.1);
  const insideWMult = 1 + ((50 - threeRate) / 100) * (0.5 + insideFit * 1.1);

  // Pass tendency scales with the roster's passing/IQ instead of a flat boost.
  let passScale = 1;
  if (offStyle === 'motion') {
    passScale = 1 + 0.4 * passFit * (0.5 + 0.5 * offIqFit);
  } else if (offStyle === 'heliocentric') {
    passScale = 1 - 0.22 * helioConc;
  } else if (offStyle === 'pnr') {
    passScale = 0.9 + 0.08 * passFit;
  }

  // Defense: low scheme protects the paint, high protects the perimeter.
  // Quality scales with the roster's relevant defensive ratings.
  const paintProtect = scheme < 50 ? (50 - scheme) / 50 : 0;
  const perimProtect = scheme > 50 ? (scheme - 50) / 50 : 0;
  const paintQ = paintProtect * (0.4 + 0.6 * intD);
  const perimQ = perimProtect * (0.4 + 0.6 * perD);

  // Named scheme flavor on top of the dial magnitude (legacy saves without
  // defStyle get the neutral continuum behavior). Each modifier is scaled by
  // the roster's own skill and the opponent's skill, not a flat constant.
  let tovMult = 1;
  let funnelThreeAdj = 0;
  let funnelInsideAdj = 0;
  let makeModAdjThree = 0;
  let makeModAdjInside = 0;
  let offRebAllowedMult = 1;
  // Fast, 3-heavy offense leaves the defense exposed in transition after long
  // misses and live-ball turnovers (real-world pace-and-space trade-off).
  const transitionDefAdj =
    offStyle === 'pace-space'
      ? 0.043 * (0.35 + 0.65 * oppInsideFit) * (1.15 - 0.35 * spdFit)
      : 0;
  if (defStyle === 'zone') {
    // Sagging zone: protects the paint (own interior defenders), concedes
    // threes (more vs 3-heavy/good-shooting opponents), gives up boards.
    tovMult = 0.15 + 0.45 * stlFit;
    funnelThreeAdj =
      0.105 * clamp(oppThreeRate / 70, 0.3, 1.25);
    makeModAdjInside = -0.048 * (0.35 + 0.65 * intD);
    makeModAdjThree = 0.02 * (0.35 + 0.65 * oppPerimFit);
    offRebAllowedMult =
      1 + 0.125 * (0.4 + 0.6 * oppRebFit) * (1 - 0.35 * rebFit);
  } else if (defStyle === 'blitz') {
    // Trap pressure forces turnovers but leaves the paint open; the cost grows
    // with the opponent's interior scoring and falls with own perimeter defense.
    tovMult = 1.2 + 0.9 * stlFit;
    funnelInsideAdj =
      0.147 * (0.35 + 0.65 * oppInsideFit) * (1.15 - 0.35 * perD);
  } else if (defStyle === 'switch') {
    // Switching denies clean perimeter looks and keeps the ball in front with
    // versatile defenders, but gives up boards; weak/one-way defenders get
    // hunted by mismatches.
    tovMult = 0.55 + 0.6 * stlFit;
    // Versatility is centered near the league mean (~0.49) so the average
    // scheme stays balanced while versatile rosters gain and one-way rosters lose.
    makeModAdjThree =
      -0.055 *
        (0.3 + 0.7 * switchVersatility) *
        (0.65 + 0.35 * oppPerimFit) -
      0.08 * (switchVersatility - 0.49);
    makeModAdjInside = -0.02 - 0.6 * (switchVersatility - 0.49);
    offRebAllowedMult =
      1 + 0.12 * (0.4 + 0.6 * oppRebFit) * (1 - 0.3 * rebFit);
  } else if (defStyle === 'drop') {
    // Drop anchors the big in the paint but concedes pull-up threes; value
    // grows with own interior/blocking and the opponent's outside shooting.
    // Rim fit is centered near the league mean (~0.465): good rim protectors
    // get a real edge from Drop, poor ones get almost nothing.
    makeModAdjInside = -0.037 - 0.8 * (rimFit - 0.465);
    makeModAdjThree = 0.038 * (0.4 + 0.6 * oppPerimFit);
  }

  const blitzPressure =
    defStyle === 'blitz'
      ? 0.016 *
        (0.35 + 0.65 * stlFit) *
        (0.6 + 0.4 * perD) *
        (0.55 + 0.45 * (1 - oppHandleFit)) *
        clamp(1 + 14 * (stlFit - 0.54), 0.4, 1.9)
      : 0;
  const blitzVsHelioPressure =
    defStyle === 'blitz' && oppOffStyle === 'heliocentric'
      ? 0.07 *
        (0.4 + 0.6 * stlFit) *
        (0.6 + 0.4 * perD) *
        (0.5 + 0.5 * oppStar) *
        (1.15 - 0.45 * oppPassFit)
      : 0;

  return {
    offStyle,
    defStyle,
    avgOffIQ: rel('avgOffIQ'),
    avgDefIQ: rel('avgDefIQ'),
    avgPassing: rel('avgPassing'),
    perimDefFit: perD,
    switchVersatility,
    zoneBlend,
    helioConc,
    blitzVsHelioPressure,
    passScale,
    pace,
    fit,
    threeWMult,
    insideWMult,
    makeMult: dietFit * (1 + paceBonus) * iqBoost * pnrBoost * helioBoost * chemistryMult,
    funnelThree: 1 + paintQ * 0.55 - perimQ * 0.45 + funnelThreeAdj,
    funnelInside: 1 - paintQ * 0.3 + perimQ * 0.18 + funnelInsideAdj,
    makeMod: (zone) =>
      zone === 'three'
        ? 1 + paintQ * 0.1 - perimQ * 0.12 + makeModAdjThree
        : 1 -
          paintQ * 0.12 +
          perimQ * 0.02 +
          makeModAdjInside +
          (zone === 'inside' || zone === 'close' ? transitionDefAdj : 0),
    offRebAllowedMult,
    tovPressure:
      ((scheme - 50) / 100) * 0.008 * tovMult + blitzPressure,
    // Pace & Space gets a smaller extra turnover charge than before (§86): its
    // turnover rate was ~3/g above every other style; the make% bonus and
    // transition defense were eased to keep the offense near its old strength.
    paceRisk:
      ((pace - 50) / 100) * (1.3 - fit) * 0.06 +
      (offStyle === 'pace-space'
        ? 0.035 * ((pace - 50) / 100) * (1.15 - 0.5 * fit)
        : 0),
  };
}

export function simulateGame(
  homeTeam: Team,
  awayTeam: Team,
  homeRoster: Player[],
  awayRoster: Player[],
  totalPossessions?: number,
  shotRatingCoefficient = DEFAULT_SHOT_RATING_COEFFICIENT,
  balancedPossessionAllocation = true,
  rotationMode: 'incremental' | 'window' | 'possession' = 'incremental'
): GameSimulationResult {
  const homeProfile = profileForRotation(homeRoster);
  const awayProfile = profileForRotation(awayRoster);
  // Team chemistry (average rotation morale) nudges shooting by at most ±1.5%.
  // Rosters with no morale values are at the baseline, so the multiplier is 1.
  const homeChemistry = chemistrySimModifier(teamChemistryFromRoster(homeRoster));
  const awayChemistry = chemistrySimModifier(teamChemistryFromRoster(awayRoster));
  const homePlan = buildTeamPlan(homeTeam, homeProfile, awayProfile, awayTeam, homeChemistry);
  const awayPlan = buildTeamPlan(awayTeam, awayProfile, homeProfile, homeTeam, awayChemistry);

  // Pace is now team-relative: each side's effective pace (roster-fit adjusted)
  // sets the game tempo AND their share of possessions.
  const avgPace = (homePlan.pace + awayPlan.pace) / 2;
  const paceFactor = 1 + ((avgPace - PACE_DIAL_MIDPOINT) / 100) * PACE_FACTOR_WEIGHT;
  const gamePossessions =
    totalPossessions ??
    Math.round(rollGamePossessions(homeRoster, awayRoster) * paceFactor);
  // Possession share follows pace differentials with diminishing returns.
  // Real games converge to a shared tempo, so the edge is small: tanh saturates
  // near ±1.4% (~51.4/48.6 split) even at extreme mismatches.
  const paceDiff = homePlan.pace - awayPlan.pace;
  const homeBallProb = clamp(
    POSSESSION_SHARE_BASE +
      POSSESSION_SHARE_EDGE * Math.tanh(paceDiff / POSSESSION_SHARE_SCALE),
    POSSESSION_SHARE_MIN,
    POSSESSION_SHARE_MAX
  );
  const boxScores: Record<string, PlayerBoxScore> = {};
  const allRoster = [...homeRoster, ...awayRoster];
  for (const p of allRoster) {
    boxScores[p.id] = createEmptyBoxScore(p);
  }
  const homeLineupPrep = buildLineupPrep(homeRoster, homeTeam.startingLineupIds);
  const awayLineupPrep = buildLineupPrep(awayRoster, awayTeam.startingLineupIds);
  // Starters of record are the healthy opening pool the sim actually uses;
  // an injured or ineligible nominal starter must not be flagged as a starter.
  for (const id of homeLineupPrep.normal.poolIds) {
    if (boxScores[id]) boxScores[id].isStarter = true;
  }
  for (const id of awayLineupPrep.normal.poolIds) {
    if (boxScores[id]) boxScores[id].isStarter = true;
  }

  const playByPlay: string[] = [];
  let homeScore = 0;
  let awayScore = 0;
  // Points per period (4 quarters, then one slot per overtime).
  const homeQuarterScores = [0, 0, 0, 0];
  const awayQuarterScores = [0, 0, 0, 0];
  let quarterCursor = 0;
  let homeUnit: Player[] = [];
  let awayUnit: Player[] = [];
  let rotationAt = -1;
  let wasGarbage = false;
  const homeCourtEdge = homeCourtEdgeFor(homeTeam);
  // Running (scored − expected) points for each offense, pulled back toward
  // zero by the next make probability (SHOT_LUCK_PULL).
  let homeLuck = 0;
  let awayLuck = 0;
  let homeTimeouts = TIMEOUTS_PER_GAME;
  let awayTimeouts = TIMEOUTS_PER_GAME;
  let lastScoringSide: 'home' | 'away' | null = null;
  let scoringRun = 0;

  // Average possession length for the regulation and overtime targets. The
  // real clock in the loop samples each possession around these means.
  const regulationPossessionSeconds = (REGULATION_MINUTES * 60) / gamePossessions;
  // Per-player fatigue constants and box-score references are fixed for the
  // whole game: compute them once instead of per possession.
  const rosterIndex = new Map<string, number>();
  const rosterBoxes: PlayerBoxScore[] = [];
  const fatigueGain: number[] = [];
  const fatigueRecovery: number[] = [];
  for (let i = 0; i < allRoster.length; i++) {
    const p = allRoster[i];
    rosterIndex.set(p.id, i);
    rosterBoxes.push(boxScores[p.id]);
    const staminaFactor = (STAMINA_BASELINE - p.ratings.stamina) / 100;
    const hustleFactor = (p.ratings.hustle / 100) * FATIGUE_HUSTLE_WEIGHT;
    // Per-minute rates; the loop scales them by each possession's real length.
    fatigueGain.push(FATIGUE_GAIN_BASE + staminaFactor + hustleFactor);
    fatigueRecovery.push(
      FATIGUE_RECOVERY_BASE + (p.ratings.stamina / 100) * FATIGUE_RECOVERY_STAMINA_WEIGHT
    );
  }
  const onCourtStamp = new Int32Array(allRoster.length);

  // A 5-minute overtime is ~5/48 of a regulation game. Keep it even so each side
  // gets the same number of possessions.
  const otPossessions = Math.max(
    MIN_OVERTIME_POSSESSIONS,
    2 * Math.round((gamePossessions * OVERTIME_MINUTES) / REGULATION_MINUTES / 2)
  );
  const overtimePossessionSeconds = (OVERTIME_MINUTES * 60) / otPossessions;
  // Possession share follows each team's pace (balanced allocation).
  let allocationsRemaining = gamePossessions;
  const expectedHomePossessions = gamePossessions * homeBallProb;
  let homePossessionsRemaining = balancedPossessionAllocation
    ? Math.floor(expectedHomePossessions) +
      (Math.random() < expectedHomePossessions % 1 ? 1 : 0)
    : 0;
  let overtimes = 0;
  let poss = 0;

  const quarterLabels = ['2nd Quarter', '3rd Quarter', '4th Quarter'];
  // Real game clock: seconds left in the current period (12:00 quarters, 5:00 OT).
  let periodClock = PERIOD_SECONDS;
  // Team penalties reset each period, including overtime.
  const homeTeamFouls: number[] = [];
  const awayTeamFouls: number[] = [];
  const homeLastTwoFouls: number[] = [];
  const awayLastTwoFouls: number[] = [];

  while (true) {
    if (periodClock <= 0) {
      if (quarterCursor < 3) {
        // Regulation quarter break
        quarterCursor += 1;
        periodClock = PERIOD_SECONDS;
        playByPlay.push(`--- ${quarterLabels[quarterCursor - 1]} ---`);
      } else if (homeScore !== awayScore) {
        break;
      } else if (overtimes >= MAX_OVERTIMES) {
        // Absurdly long game: settle it with a last-second free throw, credited
        // to a player on the winning side so box scores still add up.
        const homeWins = Math.random() < 0.5;
        const sideRoster = homeWins ? homeRoster : awayRoster;
        const played = sideRoster.filter((p) => (boxScores[p.id]?.minutes ?? 0) > 0);
        const candidates = played.length > 0 ? played : sideRoster;
        const shooter =
          candidates[Math.floor(Math.random() * candidates.length)] ?? sideRoster[0];
        if (shooter) {
          boxScores[shooter.id].ftAttempted += 1;
          boxScores[shooter.id].ftMade += 1;
          boxScores[shooter.id].points += 1;
          // The shooter's team scored, so the shooter is plus one.
          boxScores[shooter.id].plusMinus = (boxScores[shooter.id].plusMinus ?? 0) + 1;
          playByPlay.push(
            `${shooter.lastName} hits the go-ahead free throw in overtime ${overtimes}.`
          );
        }
        if (homeWins) {
          homeScore += 1;
          homeQuarterScores[homeQuarterScores.length - 1] += 1;
        } else {
          awayScore += 1;
          awayQuarterScores[awayQuarterScores.length - 1] += 1;
        }
        break;
      } else {
        // Tied after regulation or an overtime: start the next 5:00 period.
        overtimes += 1;
        homeQuarterScores.push(0);
        awayQuarterScores.push(0);
        quarterCursor = 3 + overtimes;
        periodClock = OVERTIME_PERIOD_SECONDS;
        if (balancedPossessionAllocation) {
          allocationsRemaining += otPossessions;
          homePossessionsRemaining += otPossessions / 2;
        }
        playByPlay.push(`--- ${overtimes === 1 ? 'Overtime' : `Overtime ${overtimes}`} ---`);
      }
    }

    // Possession share follows each team's effective pace (fast teams get
    // more of the ball, not just a faster game for everyone). If the real
    // clock plays past the planned split, extra possessions keep the same
    // share instead of falling to the away team.
    let homeHasBall: boolean;
    if (balancedPossessionAllocation && allocationsRemaining > 0) {
      homeHasBall = Math.random() < homePossessionsRemaining / allocationsRemaining;
      allocationsRemaining--;
      if (homeHasBall) homePossessionsRemaining--;
    } else {
      homeHasBall = Math.random() < homeBallProb;
    }
    poss += 1;

    // Timeout to stop an opponent's scoring run: the team on offense calls it,
    // gets a short fatigue breather and cools the opponent's hot shooting luck.
    const timeoutDefenseSide: 'home' | 'away' = homeHasBall ? 'away' : 'home';
    const offenseScoreNow = homeHasBall ? homeScore : awayScore;
    const defenseScoreNow = homeHasBall ? awayScore : homeScore;
    const marginNow = Math.abs(offenseScoreNow - defenseScoreNow);
    const opposingRun = lastScoringSide === timeoutDefenseSide ? scoringRun : 0;
    const timeoutsNow = homeHasBall ? homeTimeouts : awayTimeouts;
    const secondsLeftNow =
      periodClock + (quarterCursor >= 4 ? 0 : (3 - quarterCursor) * PERIOD_SECONDS);
    const lateBlowout = secondsLeftNow <= 720 && marginNow >= 20;
    if (opposingRun >= TIMEOUT_RUN_POINTS && timeoutsNow > 0 && !lateBlowout) {
      if (homeHasBall) homeTimeouts -= 1;
      else awayTimeouts -= 1;
      for (const p of homeHasBall ? homeRoster : awayRoster) {
        const bs = boxScores[p.id];
        if (bs) bs.fatigueEnd = clamp(bs.fatigueEnd - TIMEOUT_FATIGUE_RELIEF, 0, 100);
      }
      if (homeHasBall) awayLuck *= 0.5;
      else homeLuck *= 0.5;
      scoringRun = 0;
      lastScoringSide = null;
      const calledBy = homeHasBall ? homeTeam : awayTeam;
      playByPlay.push(`Timeout: ${calledBy.city} ${calledBy.name} stop the run.`);
    }

    const offPlan = homeHasBall ? homePlan : awayPlan;
    const defPlan = homeHasBall ? awayPlan : homePlan;

    // Real game-clock decisions for this possession. `secondsLeft` is the game
    // time remaining before the ball is inbounded.
    const isOvertimePeriod = quarterCursor >= 4;
    const periodRemaining = periodClock;
    const periodsAfter = isOvertimePeriod ? 0 : 3 - quarterCursor;
    const secondsLeft = periodRemaining + periodsAfter * PERIOD_SECONDS;
    const offenseLead = homeHasBall ? homeScore - awayScore : awayScore - homeScore;
    const averagePossession = isOvertimePeriod
      ? overtimePossessionSeconds
      : regulationPossessionSeconds;
    let possessionSeconds = samplePossessionSeconds(averagePossession, offPlan.pace);
    let heldForLastShot = false;
    const gameLate = secondsLeft <= CLUTCH_SECONDS;
    // Defense is behind late and will foul: the possession ends quickly.
    const inFoulGame = secondsLeft <= 35 && offenseLead >= 1 && offenseLead <= 8;
    // Trailing team pushes for a quick shot in the clutch.
    const offenseTrailingLate = gameLate && offenseLead < 0 && offenseLead >= -8;
    // Leading team runs the clock in the clutch.
    const offenseProtectingLead = gameLate && offenseLead > 0;
    // Close game with 24–40 s left in the period: chance for a two-for-one.
    const twoForOneWindow =
      periodRemaining > TWO_FOR_ONE_MIN_WINDOW &&
      periodRemaining <= TWO_FOR_ONE_MAX_WINDOW &&
      Math.abs(homeScore - awayScore) <= 3;
    if (inFoulGame || (offenseTrailingLate && Math.random() < 0.85)) {
      // Foul game / chasing team: get the shot up quickly.
      possessionSeconds =
        TRAILING_QUICK_MIN + Math.random() * (TRAILING_QUICK_MAX - TRAILING_QUICK_MIN);
    } else if (periodRemaining <= LAST_SHOT_WINDOW_SECONDS) {
      // Hold for the final shot of the period.
      possessionSeconds = periodRemaining;
      heldForLastShot = true;
    } else if (offenseProtectingLead) {
      // Leading team shortens the game by using the shot clock.
      possessionSeconds =
        LEADING_SLOW_MIN + Math.random() * (LEADING_SLOW_MAX - LEADING_SLOW_MIN);
    } else if (twoForOneWindow && Math.random() < TWO_FOR_ONE_PROB) {
      // Two-for-one: shoot early to get the ball back before the period ends.
      possessionSeconds = QUICK_POSSESSION_MIN + Math.random() * 4;
    }
    // The clock cannot run past the end of the period.
    possessionSeconds = Math.max(0.1, Math.min(possessionSeconds, periodRemaining));
    periodClock -= possessionSeconds;
    const possessionMinutes = possessionSeconds / 60;
    const buzzerHeave = heldForLastShot && periodRemaining <= BUZZER_HEAVE_SECONDS;

    // Garbage time: decided game late in regulation -> deep bench plays
    const garbageTime =
      secondsLeft <=
        REGULATION_MINUTES * 60 * (1 - GARBAGE_TIME_POSSESSION_SHARE) &&
      Math.abs(homeScore - awayScore) > GARBAGE_TIME_MARGIN;
    const clutchTime =
      !garbageTime &&
      secondsLeft <= CLUTCH_LINEUP_SECONDS &&
      Math.abs(homeScore - awayScore) <= CLUTCH_LINEUP_MARGIN;

    const rotationPriority = (p: Player) => {
      const bs = boxScores[p.id];
      return p.rotationMinutes - (bs?.minutes ?? 0) -
        (bs?.fatigueEnd ?? p.fatigue) * LINEUP_FATIGUE_WEIGHT -
        Math.max(0, (bs?.fouls ?? 0) - 3) * 1.5;
    };
    const updateUnit = (old: Player[], proposed: Player[]) => {
      if (old.length !== 5 || old.some((p) => (boxScores[p.id].fouls ?? 0) >= FOUL_OUT_COUNT)) return proposed;
      if (rotationMode === 'window') {
        const ids = new Set(proposed.map((p) => p.id));
        const retained = [...old].sort((a, b) => Number(ids.has(b.id)) - Number(ids.has(a.id))).slice(0, 3);
        const kept = new Set(retained.map((p) => p.id));
        return [...retained, ...proposed.filter((p) => !kept.has(p.id))].slice(0, 5);
      }
      const unit = [...old];
      const incoming = proposed.filter((p) => !unit.some((q) => q.id === p.id))
        .sort((a, b) => rotationPriority(b) - rotationPriority(a));
      for (const p of incoming.slice(0, 2)) {
        const candidates = unit.filter((q) => !proposed.some((r) => r.id === q.id));
        candidates.sort((a, b) => rotationPriority(a) - rotationPriority(b));
        const out = candidates[0];
        if (!out) break;
        // Avoid changing a unit for a marginal difference.
        if (rotationPriority(p) < rotationPriority(out) + 1) continue;
        unit[unit.findIndex((q) => q.id === out.id)] = p;
      }
      return unit;
    };
    const closingUnit = (roster: Player[], fallback: Player[]) => {
      const eligible = roster.filter((p) => (!p.injury || p.injury.daysRemaining <= 0) &&
        (boxScores[p.id].fouls ?? 0) < FOUL_OUT_COUNT);
      if (eligible.length < 5) return fallback;
      const score = (p: Player) =>
        p.ratings.overall * 0.55 +
        p.ratings.offenseIQ * 0.12 +
        p.ratings.defenseIQ * 0.1 +
        p.ratings.freeThrow * 0.12 +
        Math.max(p.ratings.threePoint, p.ratings.midRange, p.ratings.closeRange) * 0.11 -
        boxScores[p.id].fatigueEnd * 0.12 -
        Math.max(0, (boxScores[p.id].fouls ?? 0) - 4) * 2;
      const remaining = [...eligible].sort((a, b) => score(b) - score(a));
      const unit: Player[] = [];
      while (unit.length < 5 && remaining.length) {
        let best = 0;
        let bestScore = -Infinity;
        for (let i = 0; i < remaining.length; i++) {
          const p = remaining[i];
          const duplicate = unit.some((q) => q.position === p.position);
          const value = score(p) - (duplicate ? 5 : 0);
          if (value > bestScore) { best = i; bestScore = value; }
        }
        unit.push(remaining.splice(best, 1)[0]);
      }
      return unit;
    };
    const foulOut = (unit: Player[]) => unit.some((p) => (boxScores[p.id].fouls ?? 0) >= FOUL_OUT_COUNT);
    const closing =
      rotationMode === 'incremental' &&
      secondsLeft <= 35 &&
      Math.abs(homeScore - awayScore) <= 6;
    if (closing && !garbageTime) {
      if (rotationAt !== poss - 1 || rotationAt < 0 || foulOut(homeUnit) || foulOut(awayUnit)) {
        homeUnit = closingUnit(homeRoster, homeUnit);
        awayUnit = closingUnit(awayRoster, awayUnit);
      }
      rotationAt = poss;
    } else if (rotationAt < 0 || poss - rotationAt >= (rotationMode === 'possession' ? 1 : 4) || garbageTime !== wasGarbage) {
      const homeProposed = selectActiveLineup(homeRoster, homeTeam.startingLineupIds, boxScores, garbageTime, homeLineupPrep, clutchTime);
      const awayProposed = selectActiveLineup(awayRoster, awayTeam.startingLineupIds, boxScores, garbageTime, awayLineupPrep, clutchTime);
      homeUnit = rotationMode === 'possession' || garbageTime !== wasGarbage ? homeProposed : updateUnit(homeUnit, homeProposed);
      awayUnit = rotationMode === 'possession' || garbageTime !== wasGarbage ? awayProposed : updateUnit(awayUnit, awayProposed);
      rotationAt = poss;
      wasGarbage = garbageTime;
    } else {
      if (foulOut(homeUnit)) homeUnit = selectActiveLineup(homeRoster, homeTeam.startingLineupIds, boxScores, garbageTime, homeLineupPrep, clutchTime);
      if (foulOut(awayUnit)) awayUnit = selectActiveLineup(awayRoster, awayTeam.startingLineupIds, boxScores, garbageTime, awayLineupPrep, clutchTime);
    }
    const offLineup = homeHasBall ? homeUnit : awayUnit;
    const defLineup = homeHasBall ? awayUnit : homeUnit;

    // Adds points to the score, the current period and the plus-minus of every
    // player on the court. Home players gain the home differential (plus when
    // home scores, minus when away scores); away players get the opposite.
    const addPoints = (pts: number) => {
      const homeDelta = homeHasBall ? pts : -pts;
      const homeOnCourt = homeHasBall ? offLineup : defLineup;
      const awayOnCourt = homeHasBall ? defLineup : offLineup;
      for (const p of homeOnCourt) {
        const bs = boxScores[p.id];
        bs.plusMinus = (bs.plusMinus ?? 0) + homeDelta;
      }
      for (const p of awayOnCourt) {
        const bs = boxScores[p.id];
        bs.plusMinus = (bs.plusMinus ?? 0) - homeDelta;
      }
      if (homeHasBall) {
        homeScore += pts;
        homeQuarterScores[quarterCursor] += pts;
      } else {
        awayScore += pts;
        awayQuarterScores[quarterCursor] += pts;
      }
      if (pts > 0) {
        const side: 'home' | 'away' = homeHasBall ? 'home' : 'away';
        if (lastScoringSide === side) scoringRun += pts;
        else {
          lastScoringSide = side;
          scoringRun = pts;
        }
      }
    };

    for (const p of offLineup) onCourtStamp[rosterIndex.get(p.id) as number] = poss;
    for (const p of defLineup) onCourtStamp[rosterIndex.get(p.id) as number] = poss;
    for (let i = 0; i < rosterBoxes.length; i++) {
      const bs = rosterBoxes[i];
      if (onCourtStamp[i] === poss) {
        bs.minutes += possessionMinutes;
        bs.fatigueEnd = clamp(
          bs.fatigueEnd +
            clamp(fatigueGain[i] * possessionMinutes, FATIGUE_GAIN_MIN, FATIGUE_GAIN_MAX),
          0,
          100
        );
      } else {
        bs.fatigueEnd = clamp(bs.fatigueEnd - fatigueRecovery[i] * possessionMinutes, 0, 100);
      }
    }

    // 1. Choose ball handler / primary creator (Heliocentric concentrates on top creator)
    let featuredIdx = 0;
    let bestCreator = -Infinity;
    if (offPlan.offStyle === 'heliocentric') {
      for (let i = 0; i < offLineup.length; i++) {
        const p = offLineup[i];
        // The featured player is the on-court player with the highest shot gravity.
        const gravity = scoringGravity(p);
        if (gravity > bestCreator) {
          bestCreator = gravity;
          featuredIdx = i;
        }
      }
    }
    for (let i = 0; i < offLineup.length; i++) {
      const p = offLineup[i];
      const base =
        p.ratings.ballHandling * HANDLER_HANDLE_WEIGHT +
        p.ratings.passing * HANDLER_PASS_WEIGHT +
        scoringGravity(p) * HANDLER_GRAVITY_WEIGHT;
      if (offPlan.offStyle === 'heliocentric') {
        let w =
          Math.pow(
            base / HELIOCENTRIC_HANDLER_BASE,
            1 + HELIOCENTRIC_HANDLER_EXPONENT * offPlan.helioConc
          ) * HELIOCENTRIC_HANDLER_BASE;
        if (i === featuredIdx) {
          w *= 1 + HELIOCENTRIC_FEATURE_BOOST * offPlan.helioConc;
        }
        pickWeights[i] = w;
      } else {
        pickWeights[i] = base;
      }
    }
    const handler = offLineup[weightedIndex(offLineup.length)];
    if (offPlan.offStyle === 'heliocentric') {
      const staminaCost = clamp(
        HELIOCENTRIC_STAMINA_BASE - handler.ratings.stamina / 100,
        HELIOCENTRIC_STAMINA_COST_MIN,
        HELIOCENTRIC_STAMINA_COST_MAX
      );
      boxScores[handler.id].fatigueEnd = clamp(
        boxScores[handler.id].fatigueEnd +
          HELIOCENTRIC_STAMINA_COST_WEIGHT * offPlan.helioConc * staminaCost,
        0,
        100
      );
    }
    for (let i = 0; i < defLineup.length; i++) {
      const p = defLineup[i];
      pickWeights[i] =
        p.ratings.perimeterDefense * DEFENDER_PERIMETER_WEIGHT +
        p.ratings.steals * DEFENDER_STEAL_WEIGHT;
    }
    let primaryDefender = defLineup[weightedIndex(defLineup.length)];

    // A fouled-out defender leaves the floor at once: swap him for an eligible
    // reserve while the offense keeps the ball. The next possession re-selects
    // the unit as usual. Returns the player now guarding the ball handler so a
    // second foul in the same possession is charged to the replacement.
    const subOutFouledDefender = (fouledOut: Player): Player => {
      if (fouledOut.id !== primaryDefender.id) return fouledOut;
      const defRoster = homeHasBall ? awayRoster : homeRoster;
      const defTeam = homeHasBall ? awayTeam : homeTeam;
      const defPrep = homeHasBall ? awayLineupPrep : homeLineupPrep;
      const nextUnit = selectActiveLineup(
        defRoster,
        defTeam.startingLineupIds,
        boxScores,
        garbageTime,
        defPrep,
        clutchTime
      );
      const replacement = nextUnit.find(
        (p) =>
          (boxScores[p.id]?.fouls ?? 0) < FOUL_OUT_COUNT &&
          !defLineup.some((q) => q.id === p.id)
      );
      if (!replacement) return fouledOut;
      const idx = defLineup.findIndex((p) => p.id === fouledOut.id);
      if (idx >= 0) defLineup[idx] = replacement;
      return replacement;
    };

    // Team foul penalty: last two minutes of the period (real clock).
    const inLastTwo = periodRemaining <= 120;
    const teamFouls = homeHasBall ? awayTeamFouls : homeTeamFouls;
    const lastTwoFouls = homeHasBall ? awayLastTwoFouls : homeLastTwoFouls;
    const recordTeamFoul = () => {
      teamFouls[quarterCursor] = (teamFouls[quarterCursor] ?? 0) + 1;
      if (inLastTwo) lastTwoFouls[quarterCursor] = (lastTwoFouls[quarterCursor] ?? 0) + 1;
      return isTeamInPenalty(teamFouls[quarterCursor], lastTwoFouls[quarterCursor] ?? 0, quarterCursor >= 4);
    };
    // A foul is useful when the defense is behind and time is running out.
    // Avoid fouling when a normal stop can still preserve several possessions.
    const foulChance = secondsLeft <= 35 && offenseLead >= 1 && offenseLead <= 12
      ? (offenseLead >= 4 ? 0.82 : secondsLeft <= 20 ? 0.56 : 0.12)
      : 0;
    if (foulChance > 0 && Math.random() < foulChance) {
      const fouler = primaryDefender;
      const defenderBox = boxScores[fouler.id];
      // Cap personal fouls at 6: on a thin roster a fouled-out player stays on
      // the floor, and he must not keep adding personal fouls past six.
      defenderBox.fouls = Math.min(FOUL_OUT_COUNT, (defenderBox.fouls ?? 0) + 1);
      if (defenderBox.fouls >= FOUL_OUT_COUNT) {
        if (homeHasBall) awayLineupPrep.hasFoulOuts = true;
        else homeLineupPrep.hasFoulOuts = true;
        primaryDefender = subOutFouledDefender(fouler);
      }
      const inPenalty = recordTeamFoul();
      if (!inPenalty) {
        playByPlay.push(`${fouler.lastName} fouls to stop the clock. Inbound.`);
        // The offense retains possession after the inbound.
      } else {
        const ftPct = clamp(handler.ratings.freeThrow / 100, FREE_THROW_MIN, FREE_THROW_MAX);
        let made = 0;
        for (let i = 0; i < 2; i++) {
          boxScores[handler.id].ftAttempted++;
          if (Math.random() < ftPct) {
            boxScores[handler.id].ftMade++;
            boxScores[handler.id].points++;
            made++;
          }
        }
        addPoints(made);
        playByPlay.push(`${fouler.lastName} intentionally fouls; ${handler.lastName} makes ${made}/2.`);
        continue;
      }
    }

    // Non-shooting foul: a reach-in or push on the ball handler. It counts as
    // a team foul; in the penalty the handler shoots two, otherwise play goes
    // on with the offense still in control.
    if (
      Math.random() < REACH_FOUL_PROB &&
      (boxScores[primaryDefender.id].fouls ?? 0) < FOUL_OUT_COUNT
    ) {
      const fouler = primaryDefender;
      const defenderBox = boxScores[fouler.id];
      defenderBox.fouls = Math.min(FOUL_OUT_COUNT, (defenderBox.fouls ?? 0) + 1);
      if (defenderBox.fouls >= FOUL_OUT_COUNT) {
        if (homeHasBall) awayLineupPrep.hasFoulOuts = true;
        else homeLineupPrep.hasFoulOuts = true;
        primaryDefender = subOutFouledDefender(fouler);
      }
      const inPenalty = recordTeamFoul();
      if (inPenalty) {
        const ftPct = clamp(handler.ratings.freeThrow / 100, FREE_THROW_MIN, FREE_THROW_MAX);
        let made = 0;
        for (let i = 0; i < 2; i++) {
          boxScores[handler.id].ftAttempted++;
          if (Math.random() < ftPct) {
            boxScores[handler.id].ftMade++;
            boxScores[handler.id].points++;
            made++;
          }
        }
        addPoints(made);
        playByPlay.push(
          `${fouler.lastName} reaches in; ${handler.lastName} makes ${made}/2 FTs (bonus).`
        );
        continue;
      }
      playByPlay.push(
        `${fouler.lastName} reaches in on ${handler.lastName}; ${handler.lastName} keeps the ball.`
      );
    }

    // 2. Check for turnover / steal (Blitz/Trap specifically pressures Heliocentric)
    const handlerFatigue = boxScores[handler.id].fatigueEnd;
    const handleEff = effectiveRating(
      handler.ratings.ballHandling,
      handler.ratings.offenseIQ,
      handlerFatigue
    );
    const stealEff = effectiveRating(
      primaryDefender.ratings.steals,
      primaryDefender.ratings.defenseIQ,
      boxScores[primaryDefender.id].fatigueEnd
    );
    const blitzVsHelio = defPlan.blitzVsHelioPressure;
    const protectingLead = secondsLeft <= 40 && offenseLead > 0;
    const tovProb = clamp(
      BASE_TURNOVER_PROB +
        (stealEff - handleEff) * TURNOVER_RATING_WEIGHT +
        offPlan.paceRisk +
        defPlan.tovPressure +
        blitzVsHelio - (protectingLead ? 0.015 : 0),
      TURNOVER_PROB_MIN,
      TURNOVER_PROB_MAX
    );

    if (Math.random() < tovProb) {
      boxScores[handler.id].turnovers += 1;
      if (Math.random() < STEAL_ON_TURNOVER_PROB) {
        // Credit the steal to a defender weighted heavily by steals rating so
        // elite ball hawks post leader-level steal numbers.
        for (let i = 0; i < defLineup.length; i++) {
          pickWeights[i] = Math.pow(
            Math.max(1, defLineup[i].ratings.steals - 35),
            STEAL_SELECT_EXPONENT
          );
        }
        const thief = defLineup[weightedIndex(defLineup.length)];
        boxScores[thief.id].steals += 1;
        playByPlay.push(`${thief.lastName} steals the ball from ${handler.lastName}!`);
      } else {
        playByPlay.push(`${handler.lastName} commits a turnover.`);
      }
      continue;
    }

    // 3. Decide if handler passes to a teammate for an assist opportunity
    let shooter = handler;
    let passer: Player | null = null;
    const passScale = offPlan.passScale;
    // Stars pass less than role players: a high scoring gravity lowers the
    // handler's pass tendency before passing skill and style scale it.
    const passBase =
      PASS_TENDENCY_BASE -
      (scoringGravity(handler) - PASS_GRAVITY_PIVOT) * PASS_GRAVITY_WEIGHT;
    const passWeight = clamp(
      (handler.ratings.passing / 100) * passBase * passScale * (protectingLead ? 1.12 : 1),
      PASS_TENDENCY_MIN,
      PASS_TENDENCY_MAX
    );
    if (Math.random() < passWeight) {
      const teammates = offLineup.filter((p) => p.id !== handler.id);
      for (let i = 0; i < teammates.length; i++) {
        const p = teammates[i];
        // Better scorers are more likely pass targets.
        pickWeights[i] = Math.pow(
          scoringGravity(p) / SHOOTER_GRAVITY_BASE,
          SHOOTER_GRAVITY_EXPONENT
        );
      }
      shooter = teammates[weightedIndex(teammates.length)];
      passer = handler;
    }

    // Matchup defender: PnR hunts weak defenders (scaled by handler skill);
    // Switch gives clean matchups only with versatile defenders, otherwise the
    // offense hunts the weak link. Zone hides weak individuals (50/50 blend).
    let matchupDefender: Player | undefined;
    if (offPlan.offStyle === 'pnr' || defPlan.defStyle === 'switch') {
      const huntSkill = skillFit((handler.ratings.ballHandling + handler.ratings.offenseIQ) / 2);
      for (let i = 0; i < defLineup.length; i++) {
        const d = defLineup[i];
        const defScore = (d.ratings.perimeterDefense + d.ratings.interiorDefense) / 2;
        const pnrW = Math.max(
          MISMATCH_MIN_WEIGHT,
          (PNR_MISMATCH_BASE - defScore) * (PNR_HUNT_BASE + PNR_HUNT_SKILL_WEIGHT * huntSkill)
        );
        const switchW =
          SWITCH_MISMATCH_BASE +
          (1 - defPlan.switchVersatility) *
            SWITCH_MISMATCH_SCALE *
            (MISMATCH_RATING_BASELINE - defScore);
        pickWeights[i] =
          offPlan.offStyle === 'pnr' ? pnrW : Math.max(MISMATCH_MIN_WEIGHT, switchW);
      }
      matchupDefender = defLineup[weightedIndex(defLineup.length)];
    } else {
      matchupDefender = defLineup.find(
        (d) =>
          d.position === shooter.position ||
          d.secondaryPosition === shooter.position
      );
      if (!matchupDefender) {
        for (let i = 0; i < defLineup.length; i++) pickWeights[i] = defLineup[i].ratings.defenseIQ;
        matchupDefender = defLineup[weightedIndex(defLineup.length)];
      }
    }

    // 4. Select shot zone & resolve shot attempt. The offense's style dial
    // and the defense's funnel both reshape the shot distribution. Late and
    // trailing, the score decides the shot: down 3+ hunt threes, down 1-2
    // take the higher-percentage two.
    const trailingLate = secondsLeft <= 30 && offenseLead < 0 && offenseLead >= -8;
    const needThree = trailingLate && offenseLead <= -3;
    const needQuickTwo = trailingLate && offenseLead >= -2;
    const zone =
      buzzerHeave || (needThree && Math.random() < (offenseLead === -3 ? 0.85 : 0.7))
        ? 'three'
        : chooseShotZone(
            shooter,
            boxScores[shooter.id].fatigueEnd,
            offPlan.threeWMult * defPlan.funnelThree * THREE_VOLUME_SCALE * (needQuickTwo ? 0.55 : 1),
            offPlan.insideWMult * defPlan.funnelInside * (needQuickTwo ? 1.15 : 1)
          );
    const pointsValue = zone === 'three' ? 3 : 2;

    // Tactical matchup counters, all relative to both rosters' ratings:
    // - Switch counters Motion (scaled by switch versatility and motion passing)
    // - Smarter defense reads PnR better than the offense runs it
    // - Good passers punish Blitz traps (scaled by passer and trap defense)
    // - High-IQ/passing offense dissects Zone (scaled by defense discipline)
    let matchupMod = 1;
    if (offPlan.offStyle === 'motion' && defPlan.defStyle === 'switch') {
      const motionPassFit = skillFit(offPlan.avgPassing);
      matchupMod -=
        MOTION_VS_SWITCH_PENALTY *
        defPlan.switchVersatility *
        (MOTION_VS_SWITCH_FLOOR + (1 - MOTION_VS_SWITCH_FLOOR) * motionPassFit);
    }
    if (offPlan.offStyle === 'pnr') {
      matchupMod -= clamp(
        (defPlan.avgDefIQ - offPlan.avgOffIQ) * PNR_IQ_PENALTY_WEIGHT,
        0,
        PNR_IQ_PENALTY_MAX
      );
    }
    if (defPlan.defStyle === 'blitz' && passer) {
      matchupMod +=
        PASSER_VS_BLITZ_BONUS *
        skillFit(passer.ratings.passing) *
        (1 - BLITZ_PERIMETER_MITIGATION * defPlan.perimDefFit) *
        (1 - BLITZ_IQ_MITIGATION * skillFit(defPlan.avgDefIQ));
    }
    if (defPlan.defStyle === 'zone') {
      const iqEdge =
        (offPlan.avgOffIQ - ZONE_IQ_BASELINE) * ZONE_IQ_WEIGHT +
        (offPlan.avgPassing - ZONE_PASSING_BASELINE) * ZONE_PASSING_WEIGHT;
      const defenseMitigation =
        ZONE_MITIGATION_BASE - ZONE_MITIGATION_IQ_WEIGHT * skillFit(defPlan.avgDefIQ);
      matchupMod += clamp(iqEdge * defenseMitigation, 0, ZONE_IQ_EDGE_MAX);
    }

    // Zone masks weak individual defenders by blending toward the 5-man lineup avg
    const zoneLineupAvgDef =
      defPlan.defStyle === 'zone'
        ? defLineup.reduce((s, d) => s + defenderZoneBase(d, zone), 0) /
          Math.max(1, defLineup.length)
        : undefined;

    const catchShootBonus = passer
      ? CATCH_SHOOT_BONUS *
        (0.4 + 0.6 * Math.max(0, Math.min(1, (passer.ratings.passing - 40) / 60)))
      : 0;
    const rawMakeProb = clamp(
      (buzzerHeave ? BUZZER_HEAVE_MAKE_MULT : 1) *
        baseMakeProbability(
          shooter,
          matchupDefender,
          zone,
          boxScores[shooter.id].fatigueEnd,
          boxScores[matchupDefender.id]?.fouls ?? 0,
          zoneLineupAvgDef,
          shotRatingCoefficient,
          defPlan.zoneBlend,
          boxScores[matchupDefender.id].fatigueEnd
        ) *
        // A pass sets up an easier shot; good passers create better looks.
        (1 + catchShootBonus) *
        offPlan.makeMult *
        defPlan.makeMod(zone) *
        matchupMod *
        (homeHasBall ? 1 + homeCourtEdge : 1),
      MAKE_PROB_FLOOR,
      MAKE_PROB_CEILING
    );
    const makeProb = clamp(
      rawMakeProb +
        clamp(
          -SHOT_LUCK_PULL * (homeHasBall ? homeLuck : awayLuck),
          -SHOT_LUCK_SHIFT_MAX,
          SHOT_LUCK_SHIFT_MAX
        ),
      MAKE_PROB_FLOOR,
      MAKE_PROB_CEILING
    );

    // Shooting foul check — committed by the matchup defender. A fouled miss
    // does not count as a field-goal attempt; a small share of fouls are
    // and-1s where the shot goes in and the shooter gets one free throw.
    const foulProb =
      zone === 'inside' || zone === 'close' ? FOUL_PROB_PAINT : FOUL_PROB_PERIMETER;
    if (Math.random() < foulProb) {
      recordTeamFoul();
      const madeAndOne =
        Math.random() < clamp(makeProb * AND_ONE_FACTOR, AND_ONE_MIN, AND_ONE_MAX);
      if (madeAndOne) {
        boxScores[shooter.id].fgAttempted += 1;
        boxScores[shooter.id].fgMade += 1;
        if (zone === 'three') {
          boxScores[shooter.id].threePtAttempted += 1;
          boxScores[shooter.id].threePtMade += 1;
        }
        boxScores[shooter.id].points += pointsValue;
        addPoints(pointsValue);
        const luckDelta = pointsValue * (1 - rawMakeProb);
        if (homeHasBall) homeLuck += luckDelta;
        else awayLuck += luckDelta;
      }
      const freeThrows = madeAndOne ? 1 : zone === 'three' ? 3 : 2;
      const ftPct = clamp(shooter.ratings.freeThrow / 100, FREE_THROW_MIN, FREE_THROW_MAX);
      let madeFTs = 0;
      for (let i = 0; i < freeThrows; i++) {
        boxScores[shooter.id].ftAttempted += 1;
        if (Math.random() < ftPct) {
          boxScores[shooter.id].ftMade += 1;
          boxScores[shooter.id].points += 1;
          madeFTs += 1;
        }
      }
      // And-1s off a pass still count as an assisted basket.
      if (
        madeAndOne &&
        passer &&
        Math.random() <
          clamp(passer.ratings.passing / ASSIST_PASSING_DIVISOR, ASSIST_PROB_MIN, ASSIST_PROB_MAX)
      ) {
        boxScores[passer.id].assists += 1;
      }
      const defenderFouls = Math.min(
        FOUL_OUT_COUNT,
        (boxScores[matchupDefender.id].fouls ?? 0) + 1
      );
      boxScores[matchupDefender.id].fouls = defenderFouls;
      addPoints(madeFTs);
      if (defenderFouls >= FOUL_OUT_COUNT) {
        if (homeHasBall) awayLineupPrep.hasFoulOuts = true;
        else homeLineupPrep.hasFoulOuts = true;
        playByPlay.push(
          `${shooter.lastName} draws a foul — ${matchupDefender.lastName} fouls out!`
        );
      } else if (madeAndOne) {
        playByPlay.push(
          `${shooter.lastName} scores ${pointsValue} and draws the foul (and-1), ${madeFTs}/${freeThrows} FT.`
        );
      } else {
        playByPlay.push(`${shooter.lastName} draws a foul and makes ${madeFTs}/${freeThrows} FTs.`);
      }
      continue;
    }

    boxScores[shooter.id].fgAttempted += 1;
    if (zone === 'three') {
      boxScores[shooter.id].threePtAttempted += 1;
    }

    // Block check on non-three shots
    if (zone !== 'three') {
      for (let i = 0; i < defLineup.length; i++) {
        const d = defLineup[i];
        const rimWeight = Math.max(
          1,
          (d.ratings.blocks - 45) * BLOCK_WEIGHT_RATING +
            (d.ratings.vertical - 45) * BLOCK_WEIGHT_VERTICAL
        );
        pickWeights[i] = Math.pow(rimWeight, BLOCK_SELECT_EXPONENT);
      }
      const shotBlocker = defLineup[weightedIndex(defLineup.length)];
      const blockProb = clamp(
        (shotBlocker.ratings.blocks - BLOCK_RATING_BASELINE) * BLOCK_PROB_WEIGHT,
        BLOCK_PROB_MIN,
        BLOCK_PROB_MAX
      );
      if (Math.random() < blockProb) {
        boxScores[shotBlocker.id].blocks += 1;
        playByPlay.push(`${shotBlocker.lastName} blocks ${shooter.lastName}'s ${zone} shot!`);
        const luckDelta = -rawMakeProb * pointsValue;
        if (homeHasBall) homeLuck += luckDelta;
        else awayLuck += luckDelta;
        resolveRebound(offLineup, defLineup, boxScores, playByPlay, defPlan.offRebAllowedMult);
        continue;
      }
    }

    if (Math.random() < makeProb) {
      boxScores[shooter.id].fgMade += 1;
      if (zone === 'three') boxScores[shooter.id].threePtMade += 1;
      boxScores[shooter.id].points += pointsValue;

      addPoints(pointsValue);
      const madeLuckDelta = pointsValue * (1 - rawMakeProb);
      if (homeHasBall) homeLuck += madeLuckDelta;
      else awayLuck += madeLuckDelta;

      if (
        passer &&
        Math.random() <
          clamp(
            passer.ratings.passing / ASSIST_PASSING_DIVISOR,
            ASSIST_PROB_MIN,
            ASSIST_PROB_MAX
          )
      ) {
        boxScores[passer.id].assists += 1;
        playByPlay.push(
          `${shooter.lastName} hits a ${zone} bucket (${pointsValue} pts), assisted by ${passer.lastName}.`
        );
      } else {
        playByPlay.push(`${shooter.lastName} scores ${pointsValue} on a ${zone} attempt.`);
      }
    } else {
      const missedLuckDelta = -rawMakeProb * pointsValue;
      if (homeHasBall) homeLuck += missedLuckDelta;
      else awayLuck += missedLuckDelta;
      playByPlay.push(`${shooter.lastName} misses a ${zone} shot.`);
      const reb = resolveRebound(
        offLineup,
        defLineup,
        boxScores,
        playByPlay,
        defPlan.offRebAllowedMult
      );
      if (reb.isOffensive && reb.rebounder) {
        const putbackDef =
          defLineup.find((d) => d.position === 'C' || d.position === 'PF') ?? defLineup[0];
        boxScores[reb.rebounder.id].fgAttempted += 1;
        const rawPutbackProb = clamp(
          baseMakeProbability(
            reb.rebounder,
            putbackDef,
            'inside',
            boxScores[reb.rebounder.id].fatigueEnd,
            boxScores[putbackDef.id]?.fouls ?? 0,
            undefined,
            shotRatingCoefficient,
            defPlan.zoneBlend,
            boxScores[putbackDef.id].fatigueEnd
          ) *
            offPlan.makeMult *
            defPlan.makeMod('inside') *
            (homeHasBall ? 1 + homeCourtEdge : 1),
          MAKE_PROB_FLOOR,
          MAKE_PROB_CEILING
        );
        const putbackProb = clamp(
          rawPutbackProb +
            clamp(
              -SHOT_LUCK_PULL * (homeHasBall ? homeLuck : awayLuck),
              -SHOT_LUCK_SHIFT_MAX,
              SHOT_LUCK_SHIFT_MAX
            ),
          MAKE_PROB_FLOOR,
          MAKE_PROB_CEILING
        );
        if (Math.random() < putbackProb) {
          boxScores[reb.rebounder.id].fgMade += 1;
          boxScores[reb.rebounder.id].points += 2;
          addPoints(2);
          playByPlay.push(`${reb.rebounder.lastName} scores on the putback!`);
          const putbackLuckDelta = 2 * (1 - rawPutbackProb);
          if (homeHasBall) homeLuck += putbackLuckDelta;
          else awayLuck += putbackLuckDelta;
        } else {
          const putbackLuckDelta = -2 * rawPutbackProb;
          if (homeHasBall) homeLuck += putbackLuckDelta;
          else awayLuck += putbackLuckDelta;
        }
      }
    }
  }

  for (const bs of Object.values(boxScores)) {
    const rawMinutes = bs.minutes;
    let minutes = Number(rawMinutes.toFixed(1));
    // A player who played a few seconds still gets credit for the game and
    // his stats; keep him above zero minutes after rounding.
    if (rawMinutes > 0 && minutes === 0) minutes = 0.1;
    bs.minutes = minutes;
    bs.fatigueEnd = Number(bs.fatigueEnd.toFixed(1));
  }

  // Durability- and fatigue-based post-game injury roll for players who logged minutes
  const INJURY_TYPES: { description: string; minDays: number; maxDays: number }[] = [
    { description: 'Ankle Sprain', minDays: 3, maxDays: 7 },
    { description: 'Knee Soreness', minDays: 2, maxDays: 5 },
    { description: 'Hamstring Strain', minDays: 6, maxDays: 12 },
    { description: 'Shoulder Contusion', minDays: 3, maxDays: 8 },
    { description: 'Back Spasms', minDays: 2, maxDays: 6 },
  ];
  const injuries: GameInjuryEvent[] = [];
  for (const p of [...homeRoster, ...awayRoster]) {
    if (p.injury && p.injury.daysRemaining > 0) continue;
    const mins = boxScores[p.id]?.minutes ?? 0;
    if (mins <= 0) continue;
    const durFactor = Math.max(INJURY_DURABILITY_FACTOR_MIN, (100 - p.ratings.durability) / 100);
    // Tired players get hurt a bit more often: no change at or below the
    // threshold, rising linearly to +40% at fatigue 100. Use the higher of
    // pregame fatigue (training/rest) and end-of-game fatigue.
    const endFatigue = Math.max(p.fatigue ?? 0, boxScores[p.id]?.fatigueEnd ?? 0);
    const fatigueFrac = Math.max(
      0,
      Math.min(1, (endFatigue - INJURY_FATIGUE_THRESHOLD) / (100 - INJURY_FATIGUE_THRESHOLD))
    );
    const injuryProb =
      durFactor *
      INJURY_BASE_PROB *
      (mins / INJURY_MINUTES_BASELINE) *
      (1 + fatigueFrac * INJURY_FATIGUE_MAX_BOOST);
    if (Math.random() < injuryProb) {
      // Rare season-ending injury (e.g. torn ACL) — out well past the season end
      if (Math.random() < INJURY_SEASON_ENDING_PROB) {
        injuries.push({
          playerId: p.id,
          description: 'Season-Ending Injury (Torn ACL)',
          daysRemaining: INJURY_SEASON_ENDING_DAYS,
          seasonEnding: true,
        });
        playByPlay.push(
          `${p.firstName} ${p.lastName} suffered a season-ending injury and is out for the year.`
        );
        continue;
      }
      const kind = INJURY_TYPES[Math.floor(Math.random() * INJURY_TYPES.length)];
      const daysRemaining =
        kind.minDays + Math.floor(Math.random() * (kind.maxDays - kind.minDays + 1));
      injuries.push({
        playerId: p.id,
        description: kind.description,
        daysRemaining,
      });
      playByPlay.push(
        `${p.firstName} ${p.lastName} suffered a ${kind.description} (out ${daysRemaining}d).`
      );
    }
  }

  return {
    homeTeamId: homeTeam.id,
    awayTeamId: awayTeam.id,
    homeScore,
    awayScore,
    possessions: poss,
    overtimes,
    quarterScores: { home: homeQuarterScores, away: awayQuarterScores },
    boxScores,
    playByPlay,
    injuries,
  };
}
