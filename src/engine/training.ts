/**
 * In-season training focus (pure functions).
 *
 * Each team picks a focus (`Team.trainingFocus`; absent = 'balanced', shown in
 * the UI as "Rest") and an intensity (`Team.trainingIntensity`; absent =
 * 'medium'). The caller runs `applyTrainingProgress` once per training block —
 * the intended cadence is regular-season days where `currentGameDay % 10 === 0`.
 * A block gives players below their potential on focused teams a small nudge to
 * related sub-ratings. Any age or experience level can develop while under his
 * ceiling. The block is deterministic (hash of player id, season, day and
 * focus), so tests are stable.
 *
 * Intensity controls how many players improve, how much they can gain and how
 * much fatigue the whole roster takes: Low has the fewest gains and the least
 * fatigue; Medium is the standard pace; High has the largest gain cap (5) but
 * costs the most fatigue. Every rostered player on a non-Rest team takes the
 * block's fatigue cost, whether or not he gains a rating (at-ceiling players
 * practice too). Fatigue lowers in-game ratings and adds a small injury risk.
 *
 * Gains depend on the remaining gap to potential: only players with
 * overall < potential can improve, their gain chance shrinks from 100% at a
 * gap of 12+ down to 20% at a gap of 1, and the gain cap is ceil(gap / 2).
 * Every rating gains at most 1 point per block, never above 99, and overall
 * stays at or under potential. Durability is not trained (it is a fixed
 * physical trait).
 *
 * Rest ('balanced') teams get no extra gain (standard offseason progression
 * stays in offseason.ts) and no fatigue. CPU teams have no focus set, so they
 * stay on Rest.
 */
import { recalculateOverall } from './generateLeague';
import type {
  LeagueSnapshot,
  Player,
  PlayerRatings,
  Team,
  TrainingFocus,
  TrainingIntensity,
} from './types';

export interface TrainingFocusOption {
  value: TrainingFocus;
  label: string;
  description: string;
}

export const TRAINING_FOCUSES: TrainingFocusOption[] = [
  {
    value: 'balanced',
    label: 'Rest',
    description: 'No extra training gains and no extra fatigue. Standard development only.',
  },
  {
    value: 'offense',
    label: 'Offense',
    description:
      'Players below their potential gain in finishing, close and mid range, three-point shooting, passing, ball handling and offense IQ.',
  },
  {
    value: 'defense',
    label: 'Defense',
    description:
      'Players below their potential gain in perimeter and interior defense, steals, blocks, defensive rebounding and defense IQ.',
  },
  {
    value: 'athleticism',
    label: 'Athleticism',
    description:
      'Players below their potential gain in speed, strength, vertical, hustle and stamina.',
  },
];

export interface TrainingIntensityOption {
  value: TrainingIntensity;
  label: string;
  description: string;
}

export const TRAINING_INTENSITIES: TrainingIntensityOption[] = [
  {
    value: 'low',
    label: 'Low',
    description:
      'Light practice: every player takes +2 fatigue. Fewer players improve (30%, up to +2): smallest gains, freshest legs.',
  },
  {
    value: 'medium',
    label: 'Medium',
    description: 'Standard practice: every player takes +7 fatigue. Normal gains (55%, up to +3).',
  },
  {
    value: 'high',
    label: 'High',
    description:
      'Hard practice: every player takes +18 fatigue. Biggest gains (80%, up to +5), but tired players play worse and have a slightly higher injury risk.',
  },
];

export interface TrainingIntensityConfig {
  /** Percent of eligible players who train in a block. */
  chancePercent: number;
  /** Most sub-rating points one player can gain in a block. */
  maxGain: number;
  /** Fatigue added to every rostered player on a focused team in each block. */
  fatigueCost: number;
}

export const TRAINING_INTENSITY_CONFIG: Record<TrainingIntensity, TrainingIntensityConfig> = {
  low: { chancePercent: 30, maxGain: 2, fatigueCost: 2 },
  medium: { chancePercent: 55, maxGain: 3, fatigueCost: 7 },
  high: { chancePercent: 80, maxGain: 5, fatigueCost: 18 },
};

/** Gap at which a player gets the full training gain chance. */
export const TRAINING_GAP_FULL_AT = 12;
/** Smallest multiplier on the gain chance for a player just under his ceiling. */
export const TRAINING_GAP_MIN_CHANCE_FACTOR = 0.2;

/**
 * Multiplier on the intensity's gain chance from the remaining gap to
 * potential: 1 at gap >= 12, falling linearly to 0.2 at gap 1, 0 at gap 0.
 */
export function trainingGapChanceFactor(gap: number): number {
  if (gap <= 0) return 0;
  return Math.max(
    TRAINING_GAP_MIN_CHANCE_FACTOR,
    Math.min(1, gap / TRAINING_GAP_FULL_AT)
  );
}

/**
 * Most sub-rating points a player with this gap can gain in one block before
 * the intensity cap: ceil(gap / 2), with a floor of 1 for any gap above 0.
 */
export function trainingGapGainCap(gap: number): number {
  if (gap <= 0) return 0;
  return Math.max(1, Math.ceil(gap / 2));
}

export const DEFAULT_TRAINING_INTENSITY: TrainingIntensity = 'medium';

/** Maximum sub-rating points a player can gain in one block (Medium default). */
export const TRAINING_TICK_GAIN = TRAINING_INTENSITY_CONFIG.medium.maxGain;
/** Fatigue added to a player who gains from a block (Medium default). */
export const TRAINING_FATIGUE_COST = TRAINING_INTENSITY_CONFIG.medium.fatigueCost;

type RatingKey = Exclude<keyof PlayerRatings, 'overall' | 'potential'>;

/** Ratings developed by each non-Rest focus. Durability never trains. */
export const TRAINING_FOCUS_RATINGS: Record<Exclude<TrainingFocus, 'balanced'>, RatingKey[]> = {
  offense: [
    'finishing',
    'closeRange',
    'midRange',
    'threePoint',
    'passing',
    'ballHandling',
    'offenseIQ',
  ],
  defense: [
    'perimeterDefense',
    'interiorDefense',
    'steals',
    'blocks',
    'defensiveRebounding',
    'defenseIQ',
  ],
  athleticism: ['speed', 'strength', 'vertical', 'hustle', 'stamina'],
};

export function isTrainingFocus(value: unknown): value is TrainingFocus {
  return typeof value === 'string' && TRAINING_FOCUSES.some((f) => f.value === value);
}

/**
 * A team's focus; missing or invalid values read as 'balanced' (Rest).
 * Legacy saves with the old 'conditioning' focus move to 'athleticism'.
 */
export function normalizeTrainingFocus(team: Team): TrainingFocus {
  const raw = team.trainingFocus as string | undefined;
  if (raw === 'conditioning') return 'athleticism';
  return isTrainingFocus(raw) ? raw : 'balanced';
}

export function isTrainingIntensity(value: unknown): value is TrainingIntensity {
  return typeof value === 'string' && TRAINING_INTENSITIES.some((i) => i.value === value);
}

/** A team's intensity; missing or invalid values read as Medium. */
export function normalizeTrainingIntensity(team: Team): TrainingIntensity {
  return isTrainingIntensity(team.trainingIntensity)
    ? team.trainingIntensity
    : DEFAULT_TRAINING_INTENSITY;
}

/** FNV-1a string hash (unsigned 32-bit). */
function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** True when the player is below his ceiling and can still develop. */
export function isTrainingEligible(player: Player): boolean {
  return player.ratings.overall < player.ratings.potential;
}

/**
 * Applies one training block to every focused team's eligible players.
 * Deterministic; returns the same snapshot reference when nothing changes.
 */
export function applyTrainingProgress(snapshot: LeagueSnapshot): LeagueSnapshot {
  const teamById = new Map<string, Team>(snapshot.teams.map((t) => [t.id, t]));
  const day = snapshot.league.currentGameDay;
  const seasonYear = snapshot.league.seasonYear;
  let changed = false;

  const players = snapshot.players.map((player) => {
    if (!player.teamId) return player;
    const team = teamById.get(player.teamId);
    if (!team) return player;
    const focus = normalizeTrainingFocus(team);
    if (focus === 'balanced') return player;
    const ratings = player.ratings;
    const intensity = TRAINING_INTENSITY_CONFIG[normalizeTrainingIntensity(team)];

    // Whole-roster practice: every rostered player pays the block's fatigue
    // cost, including at-ceiling players and players who gain nothing.
    const nextFatigue = Math.min(
      100,
      Math.round(player.fatigue ?? 0) + intensity.fatigueCost
    );

    // Only players below their ceiling can gain, and both the chance and the
    // gain size shrink as the player gets closer to his ceiling.
    let nextRatings: PlayerRatings | null = null;
    const gap = Math.max(0, ratings.potential - ratings.overall);
    if (gap > 0) {
      const seed = hashString(`${player.id}|${seasonYear}|${day}|${focus}`);
      if (seed % 100 < intensity.chancePercent * trainingGapChanceFactor(gap)) {
        const group = TRAINING_FOCUS_RATINGS[focus];
        // Base roll (1..5) is capped by intensity so higher intensity is never
        // a smaller gain. High's maxGain of 5 lets it roll the full range.
        const maxGain = Math.min(intensity.maxGain, trainingGapGainCap(gap));
        const baseCount = 1 + ((seed >>> 8) % 5);
        const count = Math.min(baseCount, maxGain);
        const next: PlayerRatings = { ...ratings };
        const used = new Set<RatingKey>();
        for (let k = 0; k < count; k++) {
          // Walk the group from a per-player/per-slot offset until an unused,
          // non-maxed rating is found.
          const offset = (seed >>> (12 + k * 5)) % group.length;
          for (let step = 0; step < group.length; step++) {
            const key = group[(offset + step) % group.length];
            if (used.has(key) || next[key] >= 99) continue;
            next[key] = next[key] + 1;
            used.add(key);
            break;
          }
        }
        if (used.size > 0) {
          // Keep overall consistent with the sub-ratings; never drop it and
          // never move it above the player's ceiling.
          next.overall = Math.min(
            Math.max(ratings.overall, recalculateOverall(next)),
            Math.max(ratings.overall, ratings.potential)
          );
          nextRatings = next;
        }
      }
    }

    if (!nextRatings && nextFatigue === (player.fatigue ?? 0)) return player;
    changed = true;
    return {
      ...player,
      ...(nextRatings ? { ratings: nextRatings } : {}),
      fatigue: nextFatigue,
    };
  });

  return changed ? { ...snapshot, players } : snapshot;
}
