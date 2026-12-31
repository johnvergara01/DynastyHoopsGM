import { scoutedRatings } from './prospectScouting';
import { DraftPickMarket, FranchiseDirection, FutureDraftPick, PickProtection, Player, PlayerContract, Position, Team } from './types';
import { pickStateKey } from './pickStateKey';
import { moraleAskFactor, refusesContract } from './morale';
import {
  getMotivation,
  motivationAskFactor,
  motivationWantsOutReason,
  rolePromiseKept,
} from './motivation';
import { schemeFitForPlayer } from './teamStyle';
import { ntcAdjustedSalary, ntcVetoedPlayers } from './noTradeClause';
import { isTwoWayPlayer, MAX_TWO_WAY_PLAYERS } from './twoWayRules';
import { sanitizeTradeBlock } from './tradeBlock';
import { addRotationMinutes, clampTeamRotationMinutes, repairStartingLineup } from './rotation';

/**
 * Minimum overall a player needs at each age to keep his career going. Bad
 * players wash out earlier, so the free-agent pool does not pile up over
 * multi-season runs. 38+ players still play if they are good enough.
 */
export const RETIREMENT_MIN_OVERALL: { minAge: number; minOverall: number }[] = [
  { minAge: 38, minOverall: 78 },
  { minAge: 36, minOverall: 74 },
  { minAge: 35, minOverall: 72 },
  { minAge: 33, minOverall: 70 },
  { minAge: 30, minOverall: 68 },
  { minAge: 27, minOverall: 65 },
  { minAge: 24, minOverall: 63 },
  { minAge: 21, minOverall: 60 },
];

/** Hard retirement floor: true when the player's rating is below the league minimum for his age. */
export function shouldRetire(age: number, overall: number): boolean {
  return overall < minOverallForAge(age);
}

/** Lowest overall a player of `age` can have and still be in the league (0 under 21). */
export function minOverallForAge(age: number): number {
  for (const rule of RETIREMENT_MIN_OVERALL) {
    if (age >= rule.minAge) return rule.minOverall;
  }
  return 0;
}

/** Oldest age a player with `overall` can be and still be in the league. */
export function maxAgeForOverall(overall: number): number {
  const youngestFirst = [...RETIREMENT_MIN_OVERALL].sort((a, b) => a.minAge - b.minAge);
  for (const rule of youngestFirst) {
    if (overall < rule.minOverall) return rule.minAge - 1;
  }
  return 99;
}

/**
 * Voluntary retirement chance by age, before the rating adjustment. Applies
 * each offseason: players are not given a fixed retirement age.
 */
export const RETIREMENT_CHANCE_BY_AGE: { minAge: number; chance: number }[] = [
  { minAge: 44, chance: 0.9 },
  { minAge: 42, chance: 0.65 },
  { minAge: 40, chance: 0.42 },
  { minAge: 38, chance: 0.25 },
  { minAge: 36, chance: 0.14 },
  { minAge: 34, chance: 0.07 },
  { minAge: 32, chance: 0.03 },
  { minAge: 30, chance: 0.01 },
];

/**
 * Chance (0..1) that a player retires this offseason. 1 when he is below the
 * hard rating floor for his age. Above the floor the chance rises with age and
 * with how close his overall is to the age floor: stars far above the floor
 * keep playing longer, role players near it leave sooner.
 */
export function retirementChance(age: number, overall: number): number {
  if (shouldRetire(age, overall)) return 1;
  const rule = RETIREMENT_CHANCE_BY_AGE.find((r) => age >= r.minAge);
  if (!rule) return 0;
  const headroom = overall - minOverallForAge(age);
  const factor = Math.max(0.4, Math.min(1.75, 1.35 - headroom * 0.06));
  return Math.min(0.95, rule.chance * factor);
}

/**
 * The full retirement decision for one offseason: the hard rating floor, or
 * the yearly voluntary-retirement roll (pass `roll` for deterministic tests;
 * default is Math.random()).
 */
export function shouldPlayerRetire(
  age: number,
  overall: number,
  roll = Math.random()
): boolean {
  return shouldRetire(age, overall) || roll < retirementChance(age, overall);
}

/**
 * How many seasons a player currently intends to keep playing, including this
 * one. Not a fixed retirement age: it is recalculated each time from his age,
 * how far his overall sits above the age floor, durability and a stable
 * per-player roll. Young players intend the full contract horizon; a veteran
 * far above the floor may still want 3-4 more years (into his 40s), while a
 * borderline player near the floor intends only 1. Drives contract-length
 * preferences and the extension cap.
 */
export function getCareerHorizonYears(player: Player): number {
  const { age, ratings } = player;
  const headroom = Math.max(0, ratings.overall - minOverallForAge(age));
  const ageBase =
    age <= 25 ? 10 : age <= 29 ? 6 : age <= 32 ? 4 : age <= 35 ? 3 : age <= 38 ? 2 : 1;
  const headroomBonus = headroom >= 12 ? 2 : headroom >= 6 ? 1 : headroom <= 2 ? -1 : 0;
  const durabilityBonus = ratings.durability >= 80 ? 1 : ratings.durability <= 45 ? -1 : 0;
  const roll = stableHash01(`horizon:${player.id}`);
  const variance = roll < 0.25 ? -1 : roll > 0.75 ? 1 : 0;
  return Math.max(1, Math.min(8, ageBase + headroomBonus + durabilityBonus + variance));
}

export const MAX_ROSTER_SIZE = 15;
/** Offseason roster limit: teams can carry 20 standard players before cutting to 15. */
export const OFFSEASON_MAX_ROSTER_SIZE = 20;
export const MIN_ROSTER_SIZE = 8;
/** Absolute minimum annual salary: any player can be signed for this amount. */
export const MIN_SALARY = 1_000_000;
/** Veteran minimum salary: the minimum for a player with VETERAN_MINIMUM_YEARS+ seasons. */
export const MIN_VETERAN_SALARY = 2_100_000;
/** Seasons in the league a player needs before his minimum salary becomes the veteran minimum. */
export const VETERAN_MINIMUM_YEARS = 3;
/** Base-salary-cap maximum contract ($44M at the $140M base cap; scales with the cap). */
export const MAX_SALARY = 44_000_000;
export const SALARY_FLOOR_RATIO = 0.9;
/** First contract season that is after the player's age-36 season (over-36 rule). */
export const OVER_36_MIN_AGE = 37;
/** Only contracts covering at least this many seasons can be over-36 contracts. */
export const OVER_36_MIN_YEARS = 4;
/** Longest total contract a team can reach with an extension. */
export const MAX_EXTENSION_TOTAL_YEARS = 5;
/** ~9% of the cap — the mid-level exception amount for over-cap teams. */
export const MID_LEVEL_EXCEPTION_RATIO = 0.09;
export const midLevelExceptionAmount = (salaryCap: number) =>
  Math.round(salaryCap * MID_LEVEL_EXCEPTION_RATIO);
/** The cap the salary curve was calibrated against; market prices scale with the cap. */
export const BASE_SALARY_CAP = 140_000_000;
export const capScaleFor = (salaryCap: number) => salaryCap / BASE_SALARY_CAP;
/** Highest annual salary allowed: the max salary scaled with the cap. */
export function maxSalaryFor(salaryCap: number): number {
  return Math.round((MAX_SALARY * capScaleFor(salaryCap)) / 100_000) * 100_000;
}

/**
 * First apron: payroll above 115% of the cap cannot add salary through free
 * agency or waivers without cap room, the mid-level exception or a TPE.
 */
export const FIRST_APRON_RATIO = 1.15;
/**
 * Second apron: payroll above 130% of the cap is a hard cap. The team can only
 * sign minimum deals (no MLE or TPE), and a trade cannot add salary.
 */
export const SECOND_APRON_RATIO = 1.3;

export function firstApronLine(salaryCap: number): number {
  return salaryCap * FIRST_APRON_RATIO;
}

export function secondApronLine(salaryCap: number): number {
  return salaryCap * SECOND_APRON_RATIO;
}

/** Payroll tier above the salary cap (NBA-style aprons). */
export type ApronTier = 'under-cap' | 'over-cap' | 'first-apron' | 'second-apron';

export function getApronTier(payroll: number, salaryCap: number): ApronTier {
  if (payroll > secondApronLine(salaryCap)) return 'second-apron';
  if (payroll > firstApronLine(salaryCap)) return 'first-apron';
  if (payroll > salaryCap) return 'over-cap';
  return 'under-cap';
}

/** Short payroll tier label for the roster and dashboard headers. */
export function apronTierLabel(payroll: number, salaryCap: number): string {
  const tier = getApronTier(payroll, salaryCap);
  if (tier === 'second-apron') return '2nd apron';
  if (tier === 'first-apron') return '1st apron';
  return '';
}

export function getSalaryFloor(salaryCap: number): number {
  return Math.round(salaryCap * SALARY_FLOOR_RATIO);
}

/**
 * Builds a contract and, when the over-36 rule applies, its cap-hit terms.
 * The rule (like the NBA's deferred-compensation rule) applies to deals of
 * 4+ seasons that include at least one season at age 37 or older (the seasons
 * after the season in which the player turns 36). The salary for those late
 * seasons is charged up front, split evenly across the earlier seasons; the
 * late seasons then carry no cap hit. The player still earns his full salary.
 */
export function buildContract(
  playerAge: number,
  annualSalary: number,
  yearsRemaining: number,
  playerOption = false,
  teamOption = false
): PlayerContract {
  // Player and team options are mutually exclusive; a team option wins.
  const base: PlayerContract = {
    annualSalary,
    yearsRemaining,
    playerOption: teamOption ? false : playerOption,
  };
  if (teamOption) base.teamOption = true;
  if (yearsRemaining < OVER_36_MIN_YEARS || annualSalary <= 0) return base;
  const lastAge = playerAge + yearsRemaining - 1;
  if (lastAge < OVER_36_MIN_AGE) return base;
  const earlySeasons = Math.max(0, OVER_36_MIN_AGE - playerAge);
  const zeroYears = yearsRemaining - earlySeasons;
  const chargedSeasons = yearsRemaining - zeroYears;
  if (chargedSeasons <= 0) {
    // Every season is after age 36: the whole contract counts in season one.
    return {
      ...base,
      over36: {
        capHit: Math.round(annualSalary * yearsRemaining),
        zeroYears: yearsRemaining - 1,
      },
    };
  }
  return {
    ...base,
    over36: {
      capHit: Math.round((annualSalary * yearsRemaining) / chargedSeasons),
      zeroYears,
    },
  };
}

/** Cap hit a contract carries in the current season (over-36 aware). */
export function getContractCapHit(contract: PlayerContract): number {
  if (!contract.over36) return contract.annualSalary;
  return contract.yearsRemaining > contract.over36.zeroYears ? contract.over36.capHit : 0;
}

/** First-season cap charge of a new deal of `years` years at `annualSalary`. */
export function firstYearCapHit(
  playerAge: number,
  annualSalary: number,
  years: number
): number {
  return getContractCapHit(buildContract(playerAge, annualSalary, years));
}

export interface ActionResult<T> {
  ok: boolean;
  error?: string;
  data?: T;
}

export function getTeamPayroll(teamId: string, players: Player[], teams?: Team[]): number {
  const active = players
    .filter((p) => p.teamId === teamId)
    .reduce((sum, p) => sum + getContractCapHit(p.contract), 0);
  const dead = (teams?.find((t) => t.id === teamId)?.deadMoney ?? []).reduce(
    (sum, d) => sum + d.annualSalary,
    0
  );
  return active + dead;
}

/**
 * The OVR a player is paid for: current overall plus a share of his
 * remaining upside when he's young. Prevents developed rookies from
 * being re-signed at stale below-market rates and keeps payroll from
 * deflating as the league's young core improves.
 */
function contractValueOvr(player: Player): number {
  const { overall, potential } = player.ratings;
  const upside = Math.max(0, potential - overall);
  const youth =
    player.age <= 23 ? 0.7 : player.age <= 25 ? 0.45 : player.age <= 27 ? 0.2 : 0;
  return Math.min(99, overall + upside * youth);
}

/**
 * Seasons a player has completed in the league. Players generated or drafted
 * carry `yearsPro`; old saves without it fall back to his age (entry at 21).
 */
export function getYearsInLeague(player: Player): number {
  return player.yearsPro ?? Math.max(0, player.age - 21);
}

/** True once a player has VETERAN_MINIMUM_YEARS seasons in the league. */
export function isVeteran(player: Player): boolean {
  return getYearsInLeague(player) >= VETERAN_MINIMUM_YEARS;
}

/**
 * True when `teamId` bought this player out and may not re-sign him. When
 * `seasonYear` is given, only a block from that same season applies (blocks are
 * cleared when a new league year starts).
 */
export function isBlockedFromTeam(player: Player, teamId: string, seasonYear?: number): boolean {
  const block = player.buyoutBlock;
  if (!block || block.teamId !== teamId) return false;
  return seasonYear === undefined || block.seasonYear === seasonYear;
}

/**
 * Lowest annual salary a player can be signed to: the $2.1M veteran minimum
 * for players with 3+ years in the league, and the $1M minimum for everyone else.
 */
export function minimumSalaryFor(player: Player): number {
  return isVeteran(player) ? MIN_VETERAN_SALARY : MIN_SALARY;
}

/** Error text for an offer below a player's minimum salary. */
export function minimumSalaryError(player: Player): string {
  const min = minimumSalaryFor(player);
  const label = min === MIN_VETERAN_SALARY ? 'veteran minimum' : 'minimum';
  return `Offers must be at least the ${label} ($${(min / 1e6).toFixed(1)}M/yr).`;
}

/**
 * Base market salary curve (before cap scaling) from the veteran minimum (<=72
 * OVR) to the $44M max. 72-78 rises to $12.5M; 78-85 follows the old mid-tier
 * shape (~$21.9M at 85); stars (86+ OVR, the same cutoff as TRADE_STAR_OVR)
 * cluster near the max: $38M at 86, +$1.5M per OVR, $44M at 90 and above.
 */
export function marketSalaryCurve(ovrValue: number): number {
  if (ovrValue <= 72) return MIN_VETERAN_SALARY;
  if (ovrValue <= 78) {
    const t = (ovrValue - 72) / 6;
    return MIN_VETERAN_SALARY + Math.pow(t, 0.65) * 10_400_000; // 72→$2.1M, 78→$12.5M
  }
  if (ovrValue < TRADE_STAR_OVR) {
    const t = (ovrValue - 78) / 17;
    return 12_500_000 + Math.pow(t, 1.35) * 31_000_000; // 78→$12.5M, 85→~$21.9M
  }
  return Math.min(MAX_SALARY, 38_000_000 + (ovrValue - TRADE_STAR_OVR) * 1_500_000);
}

/**
 * Market salary ask from the player's minimum salary (<=72 OVR: $1M for a
 * player with under 3 years in the league, $2.1M for a veteran) to the $44M
 * max. Players near 70 OVR (the typical last rotation player) get minimum
 * deals; 78-85 keep the old mid-tier prices that keep 14-15 man rosters near
 * the salary floor and CPU trades matching; stars (86+ OVR) all ask for max or
 * close-to-max money ($38M at 86 up to $44M at 90+).
 */
export function estimateFreeAgentSalary(player: Player, capScale = 1): number {
  const ovr = contractValueOvr(player);
  const minimum = minimumSalaryFor(player);
  if (ovr <= 72) return minimum;
  const raw = marketSalaryCurve(ovr);
  return Math.max(
    minimum,
    Math.round((raw * capScale) / 100_000) * 100_000
  );
}

/** Per-year salary premium a player asks for each year away from his preferred length. */
export const CONTRACT_LENGTH_DEVIATION_PREMIUM = 0.06;

export interface ContractLengthPreference {
  /** Years the player wants on a new deal (1-4). */
  preferredYears: number;
  /** Shortest deal he will sign. */
  minYears: number;
  /** Longest deal he will sign. */
  maxYears: number;
  /** Short label shown in the UI. */
  label: string;
}

/** Deterministic 0..1 hash of a key, so preferences never change between renders. */
function stableHash01(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10_000) / 10_000;
}

/**
 * Contract length a player wants, following real NBA signing patterns:
 * - Young non-stars (24 or younger) want long-term security (3-4 years).
 * - Young stars with high upside often bet on themselves with a shorter deal
 *   (2-3 years) to reach free agency again sooner.
 * - Prime stars (25-30, 86+ OVR) often take a shorter max deal (2-3 years) to
 *   reach the higher 10-year veteran max sooner.
 * - Other prime players want long-term security (3-4 years).
 * - From age 31 on, the deal follows the player's current career horizon
 *   (`getCareerHorizonYears`: age, rating above the age floor, durability and
 *   a per-player roll) instead of a fixed age bracket: a player who intends to
 *   keep playing into his 40s signs 3-4 years, a borderline player signs a
 *   short deal. No deal is longer than the seasons he currently intends to play.
 * `minYears`/`maxYears` bound what the player accepts at any price.
 */
export function getContractLengthPreference(player: Player): ContractLengthPreference {
  const { age, ratings } = player;
  const ovr = ratings.overall;
  const upside = Math.max(0, ratings.potential - ovr);
  const roll = stableHash01(`len:${player.id}`);
  const seasonsLeft = getCareerHorizonYears(player);
  const cap = Math.max(1, Math.min(4, seasonsLeft));

  const capped = (
    preferred: number,
    min: number,
    label: string
  ): ContractLengthPreference => {
    const preferredYears = Math.max(1, Math.min(cap, preferred));
    return {
      preferredYears,
      minYears: Math.min(preferredYears, Math.max(1, min)),
      maxYears: cap,
      label,
    };
  };

  // Security-minded players always want the longest deal their career
  // horizon allows (and at least two years when they have that much left).
  if (getMotivation(player) === 'security' && cap >= 2) {
    return capped(cap, 2, 'Long-term security');
  }

  if (age <= 24) {
    if (ovr >= 80 && upside >= 6) {
      return capped(roll < 0.5 ? 2 : 3, 2, 'Betting on himself');
    }
    return capped(roll < 0.5 ? 4 : 3, 2, 'Long-term security');
  }
  if (age <= 30) {
    if (ovr >= 86) {
      return capped(roll < 0.55 ? 2 : 3, 2, 'Short max deal');
    }
    return capped(roll < 0.6 ? 4 : 3, 3, 'Long-term security');
  }
  // 31+: the player's own plan decides how long a deal he signs.
  if (cap <= 1) return { preferredYears: 1, minYears: 1, maxYears: 1, label: 'Year-to-year' };
  if (cap === 2) {
    return {
      preferredYears: roll < 0.6 ? 2 : 1,
      minYears: 1,
      maxYears: 2,
      label: 'Short-term deal',
    };
  }
  if (cap === 3) {
    return {
      preferredYears: roll < 0.6 ? 3 : 2,
      minYears: 1,
      maxYears: 3,
      label: 'One more long deal',
    };
  }
  return {
    preferredYears: roll < 0.6 ? 4 : 3,
    minYears: 1,
    maxYears: 4,
    label: 'One more long deal',
  };
}

/** How much of his asking price a player gives up per free-agency day. */
export const FREE_AGENCY_PATIENCE_PER_DAY = 0.015;
/** Most a player will come down from his asking price as free agency drags on. */
export const FREE_AGENCY_PATIENCE_CAP = 0.2;

/**
 * Lowest annual salary a player accepts for a contract of `years` years on
 * free-agency day `faDay` (use 0 in the re-sign phase). This is his asking
 * price for that length (which rises away from his preferred length), cut by
 * 1.5% per free-agency day up to 20% — players do not always get their
 * preferred contract and may sign a smaller one later in free agency.
 */
export function getAcceptableSalary(
  player: Player,
  capScale = 1,
  years?: number,
  faDay = 0
): number {
  const ask = getContractAsk(player, capScale, years);
  const discount = Math.min(
    FREE_AGENCY_PATIENCE_CAP,
    Math.max(0, faDay) * FREE_AGENCY_PATIENCE_PER_DAY
  );
  return Math.max(minimumSalaryFor(player), Math.round((ask * (1 - discount)) / 100_000) * 100_000);
}

/** Whether the player would accept an offer of `salary` for `years` on day `faDay`. */
export function acceptsContractOffer(
  player: Player,
  salary: number,
  years: number,
  capScale = 1,
  faDay = 0
): boolean {
  if (refusesContract(player)) return false;
  // Any 1-4 year deal can be offered; the ask rises away from his preferred length.
  const length = Math.max(1, Math.min(4, Math.round(years)));
  return salary >= getAcceptableSalary(player, capScale, length, faDay);
}

/**
 * What a player wants on a new contract (re-signing or free agency): the market
 * tier, nudged up for high-potential youngsters and down for older veterans.
 * Pass `years` to include the contract-length ask: each year away from the
 * player's preferred length raises the required annual salary.
 */
export function getContractAsk(player: Player, capScale = 1, years?: number): number {
  const base = estimateFreeAgentSalary(player, capScale);
  const { overall, potential } = player.ratings;
  let factor = 1;
  if (player.age <= 24) factor += Math.min(0.2, Math.max(0, potential - overall) * 0.02);
  if (player.age >= 32) factor -= 0.15;
  let ask = Math.round((base * factor) / 100_000) * 100_000;
  if (years !== undefined) {
    const pref = getContractLengthPreference(player);
    const length = Math.max(1, Math.min(4, Math.round(years)));
    const diff = Math.abs(length - pref.preferredYears);
    // Security-minded players charge double for every year away from the
    // long deal they want.
    const lengthPremium =
      getMotivation(player) === 'security'
        ? CONTRACT_LENGTH_DEVIATION_PREMIUM * 2
        : CONTRACT_LENGTH_DEVIATION_PREMIUM;
    ask = Math.round((ask * (1 + lengthPremium * diff)) / 100_000) * 100_000;
  }
  // Motivation shapes the ask: money-first players ask more, loyal players
  // give a discount, stat-focused players hold out for a little more.
  ask = Math.round((ask * motivationAskFactor(player)) / 100_000) * 100_000;
  // Morale nudges the ask by up to ±5% (exactly 1 at the baseline).
  ask = Math.round((ask * moraleAskFactor(player)) / 100_000) * 100_000;
  const maxSalary = Math.round((MAX_SALARY * capScale) / 100_000) * 100_000;
  return Math.min(maxSalary, Math.max(minimumSalaryFor(player), ask));
}

export function signFreeAgent(
  playerId: string,
  teamId: string,
  players: Player[],
  teams: Team[],
  salaryCap: number,
  years = 2,
  useMidLevelException = false,
  /** Optional salary override (e.g. to beat a rival free-agency offer). */
  offerSalary?: number,
  /** Current league year, for the same-season buyout block check. */
  seasonYear?: number,
  /** Stamp a no-trade clause on the new deal (caller pays the premium). */
  noTrade = false,
  /** Offseason: teams may carry more than the 15-man roster limit until the season starts. */
  isOffseason = false
): ActionResult<{ players: Player[]; teams: Team[] }> {
  const target = players.find((p) => p.id === playerId);
  if (!target) return { ok: false, error: 'Player not found.' };
  if (target.teamId !== null) {
    return { ok: false, error: 'Player is already on a roster.' };
  }
  if (target.onWaivers) {
    return { ok: false, error: 'Player is on waivers and cannot be signed yet.' };
  }
  if (isBlockedFromTeam(target, teamId, seasonYear)) {
    return { ok: false, error: 'You cannot re-sign a player you bought out this season.' };
  }
  if (refusesContract(target)) {
    return { ok: false, error: 'He refuses to sign because his morale is too low.' };
  }

  const teamRoster = players.filter((p) => p.teamId === teamId);
  // Two-way players do not count toward the roster limit. Teams may carry up
  // to 20 standard players in the offseason, then 15 during the season.
  const rosterLimit = isOffseason ? OFFSEASON_MAX_ROSTER_SIZE : MAX_ROSTER_SIZE;
  if (teamRoster.filter((p) => !isTwoWayPlayer(p)).length >= rosterLimit) {
    return {
      ok: false,
      error: `Roster full (${rosterLimit} max). Waive a player first.`,
    };
  }

  // Any 1-4 year deal can be signed; the ask rises away from his preferred length.
  const contractYears = Math.max(1, Math.min(4, Math.round(years)));
  const contractSalary =
    offerSalary !== undefined && offerSalary > 0
      ? Math.round(offerSalary)
      : estimateFreeAgentSalary(target, capScaleFor(salaryCap));
  if (contractSalary < minimumSalaryFor(target)) {
    return { ok: false, error: minimumSalaryError(target) };
  }
  if (contractSalary > maxSalaryFor(salaryCap)) {
    return {
      ok: false,
      error: `Offers cannot exceed the maximum salary ($${(maxSalaryFor(salaryCap) / 1_000_000).toFixed(1)}M).`,
    };
  }
  // Over-36 deals count part of the salary up front; the cap checks use the
  // first-season charge, not the flat annual salary.
  const capCharge = firstYearCapHit(target.age, contractSalary, contractYears);
  const currentPayroll = getTeamPayroll(teamId, players, teams);
  // A contract at the player's own minimum ($1M, or $2.1M for a veteran) is a
  // minimum deal and fits without cap room or an exception.
  const canUseMin = capCharge <= minimumSalaryFor(target);
  const fitsUnderApron =
    canUseMin || currentPayroll + capCharge <= firstApronLine(salaryCap);

  const signingTeam = teams.find((t) => t.id === teamId);
  let usedException: 'mle' | 'tpe' | null = null;
  // Second apron: a team over 130% of the cap can only sign minimum deals.
  if (!fitsUnderApron && currentPayroll > secondApronLine(salaryCap)) {
    return {
      ok: false,
      error: `Second apron: payroll over $${(secondApronLine(salaryCap) / 1e6).toFixed(0)}M can only sign minimum deals.`,
    };
  }
  if (!fitsUnderApron) {
    const tpe = signingTeam?.tradeExceptionAmount ?? 0;
    const mle = midLevelExceptionAmount(salaryCap);
    // A requested mid-level exception is honoured first; otherwise a traded
    // player exception that covers the cap charge is used.
    if (
      useMidLevelException &&
      signingTeam &&
      !signingTeam.usedMidLevelException &&
      capCharge <= mle
    ) {
      usedException = 'mle';
    } else if (tpe > 0 && capCharge <= tpe) {
      usedException = 'tpe';
    } else if (useMidLevelException && signingTeam?.usedMidLevelException) {
      return {
        ok: false,
        error: 'Mid-level exception already used this season.',
      };
    } else if (useMidLevelException && capCharge > mle) {
      return {
        ok: false,
        error: `Player salary exceeds the mid-level exception (~$${(mle / 1e6).toFixed(1)}M).`,
      };
    } else {
      return {
        ok: false,
        error: 'Insufficient cap space for this signing.',
      };
    }
  }

  const updated = players.map((p) =>
    p.id === playerId
      ? {
          ...p,
          teamId,
          rotationMinutes: addRotationMinutes(players, teamId, 8),
          contract: {
            ...buildContract(target.age, contractSalary, contractYears),
            ...(noTrade ? { noTrade: true } : {}),
            signedThisOffseason: true,
          },
        }
      : p
  );

  const updatedTeams =
    usedException === 'mle'
      ? teams.map((t) =>
          t.id === teamId ? { ...t, usedMidLevelException: true } : t
        )
      : usedException === 'tpe'
        ? teams.map((t) =>
            t.id === teamId
              ? {
                  ...t,
                  tradeExceptionAmount: Math.max(
                    0,
                    (t.tradeExceptionAmount ?? capCharge) - capCharge
                  ),
                }
              : t
          )
        : teams;

  return { ok: true, data: { players: updated, teams: updatedTeams } };
}

export function waivePlayer(
  playerId: string,
  teamId: string,
  players: Player[],
  teams: Team[],
  /** Offseason: teams may go below the minimum roster size and fill later. */
  isOffseason = false
): ActionResult<{ players: Player[]; teams: Team[] }> {
  const target = players.find((p) => p.id === playerId && p.teamId === teamId);
  if (!target) {
    return { ok: false, error: 'Player is not on your roster.' };
  }
  // The roster minimum counts standard players only; waiving a two-way player
  // never changes that count.
  if (!isOffseason && !isTwoWayPlayer(target)) {
    const standardCount = players.filter(
      (p) => p.teamId === teamId && !isTwoWayPlayer(p)
    ).length;
    if (standardCount <= MIN_ROSTER_SIZE) {
      return {
        ok: false,
        error: `Must keep at least ${MIN_ROSTER_SIZE} players on the active roster.`,
      };
    }
  }

  // The waived contract stays on the team's cap as dead money until it expires
  // or another team claims the player off waivers (see waivers.ts).
  const updatedPlayers = players.map((p) =>
    p.id === playerId
      ? {
          ...p,
          teamId: null,
          rotationMinutes: 0,
          onWaivers: true,
        }
      : p
  );

  const updatedTeams = teams.map((t) => {
    if (t.id !== teamId) return t;
    const deadMoney = (t.deadMoney ?? []).filter((d) => d.playerId !== playerId);
    const contract = target.contract;
    if (contract.over36) {
      // Only the seasons that still carry a cap hit become dead money.
      const chargedYears = Math.max(0, contract.yearsRemaining - contract.over36.zeroYears);
      if (chargedYears > 0 && contract.over36.capHit > 0) {
        deadMoney.push({
          playerId: target.id,
          annualSalary: contract.over36.capHit,
          yearsRemaining: chargedYears,
        });
      }
    } else if (contract.annualSalary > 0 && contract.yearsRemaining > 0) {
      deadMoney.push({
        playerId: target.id,
        annualSalary: contract.annualSalary,
        yearsRemaining: contract.yearsRemaining,
      });
    }
    return repairStartingLineup(
      {
        ...t,
        ...(t.tradeBlockIds?.includes(playerId)
          ? { tradeBlockIds: t.tradeBlockIds.filter((id) => id !== playerId) }
          : {}),
        ...(deadMoney.length > 0 || t.deadMoney ? { deadMoney } : {}),
      },
      updatedPlayers
    );
  });

  return {
    ok: true,
    data: { players: updatedPlayers, teams: sanitizeTradeBlock(updatedTeams, updatedPlayers) },
  };
}

export function updatePlayerMinutes(
  playerId: string,
  minutes: number,
  players: Player[]
): Player[] {
  const clamped = Math.max(0, Math.min(42, Math.round(minutes)));
  return players.map((p) =>
    p.id === playerId ? { ...p, rotationMinutes: clamped } : p
  );
}

export function toggleStarter(
  playerId: string,
  teamId: string,
  teams: Team[]
): ActionResult<Team[]> {
  const team = teams.find((t) => t.id === teamId);
  if (!team) return { ok: false, error: 'Team not found.' };

  const isStarter = team.startingLineupIds.includes(playerId);
  if (!isStarter && team.startingLineupIds.length >= 5) {
    return {
      ok: false,
      error: 'Starting lineup already has 5 players. Remove a starter first.',
    };
  }

  const updatedTeams = teams.map((t) => {
    if (t.id !== teamId) return t;
    const nextStarters = isStarter
      ? t.startingLineupIds.filter((id) => id !== playerId)
      : [...t.startingLineupIds, playerId];
    return { ...t, startingLineupIds: nextStarters };
  });

  return { ok: true, data: updatedTeams };
}

// ---------------------------------------------------------------------------
// Trade valuation & acceptance
// ---------------------------------------------------------------------------

/** A star is a top-of-the-league player; the AI needs a premium to move one. */
export const TRADE_STAR_OVR = 86;
/** Rotation-quality player; deals that involve one get no lowball slack. */
const TRADE_CORE_OVR = 80;
/** Contract surplus/deficit points per $1M per year (bargains gain, overpays cost). */
const CONTRACT_VALUE_PER_MILLION = 1.5;
/** Games of roster-strength prior blended into early-season win projections. */
const EARLY_PRIOR_GAMES = 10;
/** Games of roster-strength prior blended into draft pick projections. */
const PICK_PRIOR_GAMES = 20;

function clampNum(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** Average OVR of a team's top 8 players (its projected roster strength). */
export function rosterStrength(teamId: string, players: Player[]): number {
  return rosterStrengthOf(
    players
      .filter((p) => p.teamId === teamId)
      .sort((a, b) => b.ratings.overall - a.ratings.overall)
  );
}

function rosterStrengthOf(sortedRoster: Player[]): number {
  const top = sortedRoster.slice(0, 8);
  if (top.length === 0) return 74;
  return top.reduce((s, p) => s + p.ratings.overall, 0) / top.length;
}

/**
 * Projected win% from roster strength, calibrated to the league's strength
 * spread (top-8 average ~74.6-81): ~77 projects to .42, ~80 to .58.
 */
function rosterPriorPct(strength: number): number {
  return clampNum(0.436 + (strength - 77.3) * 0.054, 0.25, 0.75);
}

/**
 * Evaluates a future draft pick's trade value based on round, original team
 * strength, and years out. When `players` is given, the original team's record
 * is blended with a roster-strength prior, so 0-0 teams early in the season do
 * not all carry an identical .500 projection.
 */
export function evaluateDraftPickTradeValue(
  pick: FutureDraftPick,
  teams: Team[],
  currentSeasonYear = 2026,
  players?: Player[],
  /** Optional per-action cache of roster strength by team id (same players array). */
  strengthCache?: Map<string, number>,
  /** Known draft order and class strength for the pick's draft year. */
  draftMarket?: DraftPickMarket | null
): number {
  const market =
    draftMarket && draftMarket.draftYear === pick.seasonYear ? draftMarket : null;
  const classFactor = market ? market.classStrength : 1;
  const teamCount = Math.max(2, teams.length);
  const yearsOut = Math.max(1, pick.seasonYear - currentSeasonYear);

  // Once the lottery has run, value the pick by its final slot and the
  // strength of the class instead of the projected record.
  const marketOrder = market?.order;
  const slot = marketOrder?.find(
    (s) =>
      (s.round ?? (s.pick <= marketOrder.length / 2 ? 1 : 2)) === pick.round &&
      s.originalTeamId === pick.originalTeamId
  );
  if (slot) {
    const slotInRound =
      pick.round === 1
        ? clampNum(slot.pick, 1, teamCount)
        : clampNum(slot.pick - teamCount, 1, teamCount);
    // Worst slot = 1, best slot = 0; same curves as the projections below.
    const badness = 1 - (slotInRound - 1) / Math.max(1, teamCount - 1);
    const base =
      pick.round === 1
        ? 24 + Math.pow(badness, 1.8) * 52
        : 8 + Math.pow(badness, 1.8) * 18;
    const discount =
      pick.round === 1
        ? Math.max(0.55, 1 - (yearsOut - 1) * 0.08)
        : Math.max(0.6, 1 - (yearsOut - 1) * 0.07);
    return base * discount * classFactor;
  }

  const origTeam = teams.find((t) => t.id === pick.originalTeamId);
  let pct = 0.5;
  if (origTeam) {
    const gp = origTeam.wins + origTeam.losses;
    if (players && players.length > 0) {
      let strength = strengthCache?.get(origTeam.id);
      if (strength === undefined) {
        strength = rosterStrength(origTeam.id, players);
        strengthCache?.set(origTeam.id, strength);
      }
      const prior = rosterPriorPct(strength);
      const priorGames = Math.max(0, PICK_PRIOR_GAMES - gp);
      pct = (origTeam.wins + prior * priorGames) / Math.max(1, gp + priorGames);
    } else {
      pct = gp > 0 ? origTeam.wins / gp : 0.5;
    }
  }

  if (pick.round === 1) {
    // Lottery equity dominates: a bad team's 1st (~60-76 pts) is worth roughly
    // double a contender's late 1st (~24-38 pts). Steep (1-pct)^1.8 curve.
    const base = 24 + Math.pow(1 - pct, 1.8) * 52;
    const firstValue = (year: number) => {
      const out = Math.max(1, year - currentSeasonYear);
      return base * Math.max(0.55, 1 - (out - 1) * 0.08);
    };
    const prot = pick.protection;
    if (prot) {
      // NBA-style protection: estimate whether the original team's slot lands
      // inside the protected range each year. While protected the pick rolls
      // to the next year (same protection) through `throughYear`, then turns
      // into the original team's next-year first (unprotected) or second.
      const projectedSlot = 1 + clampNum((pct - 0.2) / 0.6, 0, 1) * (teamCount - 1);
      const lotterySlots = Math.max(1, Math.round(teamCount * (16 / 30)));
      const boundary = prot.lottery ? lotterySlots : (prot.topN ?? 0);
      const pProtected = clampNum((boundary - projectedSlot + 2) / 6, 0, 1);
      const lastYear = Math.min(prot.throughYear, pick.seasonYear + 2);
      let stillProtected = 1;
      let ev = 0;
      for (let y = pick.seasonYear; y <= lastYear; y++) {
        ev += stillProtected * (1 - pProtected) * firstValue(y);
        stillProtected *= pProtected;
      }
      const fbOut = Math.max(1, lastYear + 1 - currentSeasonYear);
      const fallbackValue =
        prot.fallback === 'second'
          ? (8 + Math.pow(1 - pct, 1.8) * 18) * Math.max(0.6, 1 - (fbOut - 1) * 0.07)
          : firstValue(lastYear + 1);
      return (ev + stillProtected * fallbackValue) * classFactor;
    }
    return firstValue(pick.seasonYear) * classFactor;
  }
  // 2nd rounders (~8-26 pts, same shape compressed)
  const base = 8 + Math.pow(1 - pct, 1.8) * 18;
  const discount = Math.max(0.6, 1 - (yearsOut - 1) * 0.07);
  return base * discount * classFactor;
}

/** Key for identifying a pick by year, round and original team. */
export function pickKey(seasonYear: number, round: 1 | 2, originalTeamId: string): string {
  return `${seasonYear}-${round}-${originalTeamId}`;
}

/**
 * Picks the owner receives if a protection holds every year: the original
 * team's next-year first for each protected draft and, at the end of the run,
 * either an unprotected first (throughYear + 1) or a second-round pick.
 */
export function protectionTargets(
  seasonYear: number,
  originalTeamId: string,
  protection: PickProtection
): { seasonYear: number; round: 1 | 2; originalTeamId: string }[] {
  const out: { seasonYear: number; round: 1 | 2; originalTeamId: string }[] = [];
  const lastYear = Math.min(protection.throughYear, seasonYear + 2);
  for (let y = seasonYear; y <= lastYear; y++) {
    const round: 1 | 2 = y === lastYear && protection.fallback === 'second' ? 2 : 1;
    out.push({ seasonYear: y + 1, round, originalTeamId });
  }
  return out;
}

/** Keys of picks committed as rollover/fallback targets of an outstanding protection. */
export function encumberedPickKeys(futurePicks: FutureDraftPick[]): Set<string> {
  const keys = new Set<string>();
  for (const fp of futurePicks) {
    if (!fp.protection || fp.ownerTeamId === fp.originalTeamId) continue;
    for (const t of protectionTargets(fp.seasonYear, fp.originalTeamId, fp.protection)) {
      keys.add(pickKey(t.seasonYear, t.round, t.originalTeamId));
    }
  }
  return keys;
}

/**
 * Trade value of a swap right for the holder: the holder may take the better
 * of the granted first-round pick and its own first-round pick in that draft.
 * Uses the projected slot values of both picks; a late pick of a good team has
 * little swap value, a bad team's pick has a lot.
 */
export function evaluatePickSwapValue(
  grantorPick: FutureDraftPick,
  holderTeamId: string,
  futurePicks: FutureDraftPick[],
  teams: Team[],
  seasonYear: number,
  players?: Player[],
  draftMarket?: DraftPickMarket | null
): number {
  if (grantorPick.round !== 1) return 0;
  const ownPick = futurePicks.find(
    (fp) =>
      fp.seasonYear === grantorPick.seasonYear &&
      fp.round === 1 &&
      fp.originalTeamId === holderTeamId
  );
  // No own pick in that draft (or it was traded away): the swap has no value.
  if (!ownPick || ownPick.ownerTeamId !== holderTeamId) return 0;
  const grantorValue = evaluateDraftPickTradeValue(
    { ...grantorPick, protection: undefined, swap: undefined },
    teams,
    seasonYear,
    players,
    undefined,
    draftMarket
  );
  const ownValue = evaluateDraftPickTradeValue(
    { ...ownPick, protection: undefined, swap: undefined },
    teams,
    seasonYear,
    players,
    undefined,
    draftMarket
  );
  // Option value: the holder only swaps when the granted pick is better.
  return Math.max(0, grantorValue - ownValue) * 0.8;
}

/**
 * Stepien-style check: a team cannot trade away its first-round picks in
 * consecutive future draft years (unless it still owns another 1st in at least one of those years).
 */
export function violatesStepienRule(
  teamId: string,
  postTradePicks: FutureDraftPick[],
  outgoingPickIds: string[],
  allPicks: FutureDraftPick[]
): boolean {
  const outgoingFirsts = allPicks.filter(
    (p) => outgoingPickIds.includes(p.id) && p.round === 1
  );
  if (outgoingFirsts.length === 0) return false;

  const teamFirsts = postTradePicks.filter(
    (p) => p.ownerTeamId === teamId && p.round === 1
  );
  const yearsOwned = new Set(teamFirsts.map((p) => p.seasonYear));
  const futureYears = Array.from(new Set(postTradePicks.map((p) => p.seasonYear))).sort(
    (a, b) => a - b
  );

  for (let i = 0; i < futureYears.length - 1; i++) {
    const y1 = futureYears[i];
    const y2 = futureYears[i + 1];
    if (!yearsOwned.has(y1) && !yearsOwned.has(y2)) {
      return true;
    }
  }
  return false;
}

/**
 * Base trade value of a player (the market curve every team starts from).
 * Anchored so ~50 OVR is worth ~nothing and low-OVR/low-POT players go
 * negative. The curve steepens above 84 OVR (the star tier): a 90 OVR player
 * is worth ~130, roughly four late first-round picks, like real-life star
 * packages (All-NBA players return a star or 3-5 firsts plus young players).
 */
export function playerTradeValue(p: Player): number {
  const { overall, potential } = p.ratings;
  const base =
    overall <= 70
      ? (overall - 50) * 1.8
      : overall <= 84
        ? 36 + (overall - 70) * 2.6
        : 72.4 + (overall - 84) * 4.2 + Math.pow(overall - 84, 1.6) * 2;
  // Upside premium only counts for young players, fading out by ~age 30
  const youth = Math.max(0, Math.min(1, (30 - p.age) / 12));
  const upside = Math.max(0, potential - overall) * youth * 1.4;
  return base + upside;
}

export type TeamTier = 'title' | 'contender' | 'playoff' | 'playin' | 'rebuild' | 'tank';

/**
 * Where a team stands this season, derived on the fly (no snapshot state):
 * contending/buying/selling/rebuilding status, its win-now weight, and the
 * players it protects or shops. Used by scouting, valuation, acceptance, CPU
 * trades, CPU offers and the Trade screen, so they all agree.
 */
export interface TeamDirection {
  teamId: string;
  tier: TeamTier;
  mode: FranchiseDirection;
  /** 1 = all-in on winning now, ~0 = building for the future */
  winNowWeight: number;
  strength: number;
  blendedPct: number;
  /** Composite status score: current quality, salary situation, future outlook. */
  statusScore: number;
  /** -1 (capped out / dead money) to +1 (cap room and healthy books). */
  salaryScore: number;
  /** -1 (old, no picks, thin youth) to +1 (young core and extra picks). */
  futureScore: number;
  /** Players the team will not move without a star-level return */
  untouchableIds: string[];
  /** Veterans / expiring pieces the team would move */
  shoppingIds: string[];
}

export interface TeamDirectionOptions {
  salaryCap?: number;
  futurePicks?: FutureDraftPick[];
}

export interface PlayerAssetValues {
  /** Value of the player for the rest of this season */
  now: number;
  /** Value of his remaining contract control beyond this season */
  future: number;
  /** Direction-weighted total used to compare packages */
  total: number;
}

export interface TradeContext {
  teams: Team[];
  players: Player[];
  picks: FutureDraftPick[];
  seasonYear: number;
  salaryCap: number;
  teamById: Map<string, Team>;
  playerById: Map<string, Player>;
  rosterByTeam: Map<string, Player[]>;
  directionByTeam: Map<string, TeamDirection>;
  playerValues: Map<string, PlayerAssetValues>;
  pickValues: Map<string, number>;
  /** Cached rosterStrength per team for this context's players array. */
  teamStrength?: Map<string, number>;
  /** Draft order and class strength for the next draft, when known. */
  draftMarket?: DraftPickMarket | null;
}

const TIER_WIN_NOW_WEIGHT: Record<TeamTier, number> = {
  title: 0.92,
  contender: 0.82,
  playoff: 0.68,
  playin: 0.52,
  rebuild: 0.28,
  tank: 0.12,
};

/** Teams building for the future: selling veterans now or rebuilding. */
export function isSellerTeam(dir: TeamDirection | undefined): boolean {
  return dir !== undefined && (dir.mode === 'selling' || dir.mode === 'rebuilding');
}

/**
 * Direction weighting used to price trade assets. Selling teams value young
 * players and draft picks like rebuilders, while their winNowWeight still
 * describes their place in the standings and rotation plans.
 */
export function tradeAssetWinNowWeight(dir: TeamDirection | undefined): number {
  if (!dir) return 0.5;
  return isSellerTeam(dir) ? Math.min(dir.winNowWeight, 0.3) : dir.winNowWeight;
}

/**
 * Young player a seller (selling or rebuilding) treats as a cornerstone and
 * keeps unless blown away: age 22 or less with 82+ potential or 80+ OVR, or
 * age 23-24 with 85+ potential or 80+ OVR. Low-upside 23-24 year olds are
 * ordinary trade assets, like real teams treat them.
 */
function isYoungCornerstone(p: Player): boolean {
  if (p.age <= 22) return p.ratings.potential >= 82 || p.ratings.overall >= 80;
  if (p.age <= 24) return p.ratings.potential >= 85 || p.ratings.overall >= 80;
  return false;
}

function computeTeamDirection(
  team: Team,
  sortedRoster: Player[],
  options: TeamDirectionOptions = {}
): TeamDirection {
  const cap = options.salaryCap ?? BASE_SALARY_CAP;
  const futurePicks = options.futurePicks ?? [];
  const strength = rosterStrengthOf(sortedRoster);
  const prior = rosterPriorPct(strength);
  const gp = team.wins + team.losses;
  const blendedPct = (team.wins + prior * EARLY_PRIOR_GAMES) / (gp + EARLY_PRIOR_GAMES);

  // Current quality: win rate (already blended with the roster-strength
  // prior) plus a small direct roster-strength term.
  const strengthPct = rosterPriorPct(strength);
  const currentScore = 0.9 * blendedPct + 0.1 * strengthPct;

  // Salary situation: cap room is an asset; apron penalties and dead money
  // limit what the team can add now and next season.
  const payroll = sortedRoster.reduce(
    (sum, p) => sum + getContractCapHit(p.contract),
    0
  );
  const dead = (team.deadMoney ?? []).reduce((sum, d) => sum + d.annualSalary, 0);
  const ratio = cap > 0 ? payroll / cap : 1;
  let salaryScore: number;
  if (ratio >= SECOND_APRON_RATIO) {
    salaryScore = -0.8 - Math.min(0.2, (ratio - SECOND_APRON_RATIO) * 2);
  } else if (ratio >= FIRST_APRON_RATIO) {
    salaryScore =
      -0.45 -
      Math.min(
        0.35,
        ((ratio - FIRST_APRON_RATIO) / (SECOND_APRON_RATIO - FIRST_APRON_RATIO)) * 0.35
      );
  } else if (ratio >= 1) {
    salaryScore = -Math.min(
      0.45,
      ((ratio - 1) / (FIRST_APRON_RATIO - 1)) * 0.45
    );
  } else {
    salaryScore = Math.min(0.3, ((1 - ratio) / 0.15) * 0.3);
  }
  if (cap > 0) salaryScore -= Math.min(0.25, (dead / cap) * 1.5);
  salaryScore = clampNum(salaryScore, -1, 1);

  // Future outlook: young talent, age of the core, and draft-pick capital.
  const young = [...sortedRoster]
    .filter((p) => p.age <= 25)
    .sort(
      (a, b) =>
        b.ratings.potential + b.ratings.overall -
        (a.ratings.potential + a.ratings.overall)
    )
    .slice(0, 4);
  const youngScore =
    young.length === 0
      ? -0.25
      : clampNum(
          ((young.reduce((sum, p) => sum + p.ratings.potential, 0) / young.length) - 76) *
            0.035 +
            ((young.reduce((sum, p) => sum + p.ratings.overall, 0) / young.length) - 73) *
              0.02,
          -0.25,
          0.5
        );
  const core = sortedRoster.slice(0, 5);
  const coreAge =
    core.length > 0 ? core.reduce((sum, p) => sum + p.age, 0) / core.length : 28;
  const ageScore = clampNum((28 - coreAge) * 0.055, -0.45, 0.3);
  let pickScore = 0;
  if (futurePicks.length > 0) {
    const years = new Set(futurePicks.map((fp) => fp.seasonYear)).size;
    const expected = Math.max(1, years);
    const teamFirsts = futurePicks.filter(
      (fp) => fp.ownerTeamId === team.id && fp.round === 1
    ).length;
    pickScore = clampNum((teamFirsts - expected) * 0.08, -0.25, 0.3);
  }
  const futureScore = clampNum(youngScore + ageScore + pickScore, -1, 1);

  // Salary and future move the status line, but current quality carries the
  // most weight so a bad team with cap room is not called a contender.
  const outlook = clampNum(0.55 * futureScore + 0.45 * salaryScore, -1, 1);
  const statusScore = clampNum(currentScore + 0.14 * outlook, 0, 1);

  // Legacy saves kept 'contender'/'bubble' in franchisePlan; accept them here.
  const rawPlan = team.franchisePlan?.direction as string | undefined;
  const planDirection: FranchiseDirection | undefined =
    rawPlan === 'contender'
      ? 'contending'
      : rawPlan === 'bubble'
        ? undefined
        : (rawPlan as FranchiseDirection | undefined);
  const mode: FranchiseDirection =
    planDirection ??
    (statusScore >= 0.58
      ? 'contending'
      : statusScore >= 0.5
        ? 'buying'
        : statusScore > 0.4
          ? 'selling'
          : 'rebuilding');
  let tier: TeamTier;
  if (mode === 'contending') {
    tier = statusScore >= 0.66 || (strength >= 80 && statusScore >= 0.6) ? 'title' : 'contender';
  } else if (mode === 'buying') {
    tier = 'playoff';
  } else if (mode === 'selling') {
    tier = 'playin';
  } else {
    tier = statusScore >= 0.3 ? 'rebuild' : 'tank';
  }
  const winNowWeight = TIER_WIN_NOW_WEIGHT[tier];

  const top5 = sortedRoster.slice(0, 5).map((p) => p.id);
  const top2 = sortedRoster.slice(0, 2).map((p) => p.id);
  const starters = team.startingLineupIds ?? [];
  const untouchableIds: string[] = [];
  const shoppingIds: string[] = [];
  for (const p of sortedRoster) {
    const brokenPromise = rolePromiseKept(p, team) === false;
    let untouchable = false;
    if (brokenPromise) {
      // A broken promise removes the untouchable tag: the player is available.
      untouchable = false;
    } else if (winNowWeight >= 0.6) {
      // Win-now teams keep their core stars: top-two players at 84+ OVR and
      // 86+ starters. Role starters and bench players are available for
      // upgrades or fair packages, like real contenders and buyers.
      const coreSlot = starters.includes(p.id) || top5.includes(p.id);
      untouchable =
        (top2.includes(p.id) && p.ratings.overall >= 84) ||
        (coreSlot && p.ratings.overall >= TRADE_STAR_OVR);
    } else if (winNowWeight <= 0.3 || mode === 'selling') {
      // Rebuilders and sellers keep young cornerstones, not veteran stars.
      untouchable = isYoungCornerstone(p);
    } else {
      untouchable = top2.includes(p.id) && p.ratings.overall >= 84;
    }
    if (untouchable) {
      untouchableIds.push(p.id);
      continue;
    }
    let score = 0;
    if (p.age >= 31) score += 2;
    if (p.contract.yearsRemaining <= 1) score += 2;
    if ((winNowWeight <= 0.3 || mode === 'selling') && (p.age >= 27 || p.ratings.overall >= 78)) score += 2;
    if (winNowWeight > 0.3 && p.age >= 28 && p.ratings.overall <= 76) score += 1;
    // A broken role promise makes the player a trade candidate.
    if (brokenPromise) score += 3;
    if (score > 0) shoppingIds.push(p.id);
  }

  return {
    teamId: team.id,
    tier,
    mode,
    winNowWeight,
    strength,
    blendedPct,
    statusScore,
    salaryScore,
    futureScore,
    untouchableIds,
    shoppingIds,
  };
}

/** Team direction for one team (roster-strength early read + record + outlook). */
export function getTeamDirection(
  teamId: string,
  teams: Team[],
  players: Player[],
  options: TeamDirectionOptions = {}
): TeamDirection | null {
  const team = teams.find((t) => t.id === teamId);
  if (!team) return null;
  const roster = players
    .filter((p) => p.teamId === team.id)
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
  return computeTeamDirection(team, roster, options);
}

/** Precomputes rosters, directions and value caches for one trade evaluation. */
export function buildTradeContext(
  teams: Team[],
  players: Player[],
  picks: FutureDraftPick[] = [],
  seasonYear = 2026,
  salaryCap = BASE_SALARY_CAP,
  draftMarket?: DraftPickMarket | null
): TradeContext {
  const rosterByTeam = new Map<string, Player[]>();
  for (const t of teams) rosterByTeam.set(t.id, []);
  for (const p of players) {
    if (p.teamId && rosterByTeam.has(p.teamId)) {
      rosterByTeam.get(p.teamId)!.push(p);
    }
  }
  for (const roster of rosterByTeam.values()) {
    roster.sort((a, b) => b.ratings.overall - a.ratings.overall);
  }
  const directionByTeam = new Map<string, TeamDirection>();
  for (const t of teams) {
    directionByTeam.set(
      t.id,
      computeTeamDirection(t, rosterByTeam.get(t.id) ?? [], {
        salaryCap,
        futurePicks: picks,
      })
    );
  }
  return {
    teams,
    players,
    picks,
    seasonYear,
    salaryCap,
    teamById: new Map(teams.map((t) => [t.id, t])),
    playerById: new Map(players.map((p) => [p.id, p])),
    rosterByTeam,
    directionByTeam,
    playerValues: new Map(),
    pickValues: new Map(),
    teamStrength: new Map(),
    draftMarket: draftMarket ?? null,
  };
}

function positionsOf(p: Player): Position[] {
  return p.secondaryPosition && p.secondaryPosition !== p.position
    ? [p.position, p.secondaryPosition]
    : [p.position];
}

/** Age decline risk applied to the player's current value (the sim declines 30+). */
function ageRiskMultiplier(age: number): number {
  if (age <= 29) return 1;
  if (age === 30) return 0.96;
  if (age === 31) return 0.92;
  if (age === 32) return 0.87;
  if (age === 33) return 0.81;
  if (age === 34) return 0.74;
  if (age === 35) return 0.66;
  return 0.58;
}

/** How much of the player's value projects to survive into future seasons. */
function ageFutureKeep(age: number): number {
  if (age <= 24) return 1;
  if (age <= 27) return 0.95;
  if (age <= 29) return 0.85;
  if (age <= 31) return 0.65;
  if (age <= 33) return 0.45;
  return 0.25;
}

/** Durability, injury history and current injuries discount (or slightly boost) value. */
function injuryRiskMultiplier(p: Player): number {
  let risk = (72 - p.ratings.durability) / 150;
  const history = p.injuryHistory ?? [];
  const major = history.filter((h) => h.daysOut >= 21).length;
  risk += Math.min(0.25, history.length * 0.025 + major * 0.05);
  if (p.injury && p.injury.daysRemaining > 0) {
    risk += p.injury.seasonEnding ? 0.35 : Math.min(0.15, p.injury.daysRemaining / 120);
  }
  if (p.age >= 32) risk *= 1.25;
  return clampNum(1 - risk, 0.62, 1.05);
}

/** Fit for an incoming player: positional need, upgrade size, and dead weight. */
function positionalNeedFactor(p: Player, teamId: string, ctx: TradeContext): number {
  const roster = ctx.rosterByTeam.get(teamId) ?? [];
  if (roster.length === 0) return 1;
  const pPositions = positionsOf(p);
  const peers = roster.filter(
    (pl) => pl.id !== p.id && positionsOf(pl).some((pos) => pPositions.includes(pos))
  );
  if (peers.length === 0) return 1.25;
  const best = Math.max(...peers.map((pl) => pl.ratings.overall));
  const diff = p.ratings.overall - best;
  // Rotation depth still matters, but a player behind a good starter keeps
  // real value as a bench piece or salary matcher instead of a deep discount.
  let need = clampNum(1 + diff * 0.035, 0.72, 1.25);
  // A thin position group (fewer than two players who can play it) adds need.
  const primaryPeers = peers.filter((pl) => positionsOf(pl).includes(p.position));
  if (primaryPeers.length < 2) need = Math.min(1.25, need + 0.08);
  if (p.ratings.overall <= best - 5) need = Math.min(need, 0.9);
  if (peers.filter((pl) => pl.ratings.overall >= 62).length >= 3) need *= 0.95;

  // Dead-weight discount: a player who would not crack the rotation (below the
  // team's 12th-best OVR) is worth little no matter his pedigree.
  const rotationCutoff = roster[11]?.ratings.overall ?? 55;
  if (p.ratings.overall <= rotationCutoff - 1) need *= 0.42;
  return need;
}

/** Own-team retention: win-now teams put a premium on core pieces. */
function ownTeamFit(p: Player, team: Team, dir: TeamDirection, roster: Player[]): number {
  if (dir.winNowWeight >= 0.6) {
    const core =
      (team.startingLineupIds ?? []).includes(p.id) ||
      roster.slice(0, 5).some((x) => x.id === p.id);
    // Win-now teams hold stars hardest; rotation players carry a small premium.
    if (core) return p.ratings.overall >= TRADE_STAR_OVR ? 1.22 : 1.06;
  }
  if (isSellerTeam(dir) && p.age <= 24 && p.ratings.overall >= 78) return 1.15;
  return 1;
}

/** Role, minutes and current-season production adjust value away from pure ratings. */
function roleProductionFactor(p: Player): number {
  let factor = 1;
  if (p.rotationMinutes >= 28) factor += 0.04;
  else if (p.rotationMinutes > 0 && p.rotationMinutes <= 16) factor -= 0.04;
  else if (p.rotationMinutes <= 0) factor -= 0.03;
  const gp = p.seasonStats?.gamesPlayed ?? 0;
  if (gp >= 10) {
    const ppg = p.seasonStats.points / gp;
    const rpg = p.seasonStats.rebounds / gp;
    const apg = p.seasonStats.assists / gp;
    const impact = ppg + rpg * 0.8 + apg;
    // Expected box-score impact grows with overall (about 18 for a 75, 27 for
    // an 85). A hot or cold season moves value by at most 5%.
    const expected = (p.ratings.overall - 55) * 0.9;
    factor += clampNum((impact - expected) / 200, -0.05, 0.05);
  }
  return factor;
}

/**
 * Value of one player for one team. Two components drive direction checks:
 * `now` (current-season quality + this year's contract net) and `future`
 * (years of team control, discounted for age). `total` weights them by the
 * team's win-now weight. Contracts are symmetric: bargains add value for each
 * guaranteed year, overpays subtract; a player option counts as half a year
 * (a team option is fully guaranteed for the team).
 */
function playerAssetValues(p: Player, teamId: string, ctx: TradeContext): PlayerAssetValues {
  const cacheKey = `${teamId}:${p.id}`;
  const cached = ctx.playerValues.get(cacheKey);
  if (cached) return cached;
  const dir = ctx.directionByTeam.get(teamId);
  const team = ctx.teamById.get(teamId);
  const roster = ctx.rosterByTeam.get(teamId) ?? [];
  const evaluation = p.teamId !== teamId && getYearsInLeague(p) <= 1
    ? { ...p, ratings: scoutedRatings(p, 0.7) } : p;
  const base = playerTradeValue(evaluation);
  let fit: number;
  if (p.teamId === teamId) {
    fit = team && dir ? ownTeamFit(p, team, dir, roster) : 1;
  } else {
    fit = positionalNeedFactor(p, teamId, ctx);
    // Acquiring a true star carries a modest premium: teams pay up for stars.
    if (p.ratings.overall >= TRADE_STAR_OVR) fit *= 1.08;
  }
  const scheme = schemeFitForPlayer(p, team?.strategy);
  const qualityNow =
    base * roleProductionFactor(p) * ageRiskMultiplier(p.age) * injuryRiskMultiplier(p) * fit * scheme;

  const fair = estimateFreeAgentSalary(p, capScaleFor(ctx.salaryCap));
  const perYearSurplus =
    clampNum((fair - p.contract.annualSalary) / 1_000_000, -30, 30) *
    CONTRACT_VALUE_PER_MILLION;
  const guaranteedYears = Math.max(
    0,
    p.contract.yearsRemaining - (p.contract.playerOption ? 0.5 : 0)
  );
  const control = clampNum(guaranteedYears - 1, 0, 3);
  const qualityFuture =
    control > 0 ? qualityNow * (0.45 + 0.35 * control) * ageFutureKeep(p.age) : 0;
  const winNow = tradeAssetWinNowWeight(dir);
  const now = qualityNow + (guaranteedYears > 0 ? perYearSurplus : 0);
  const future = qualityFuture + perYearSurplus * control;
  // Contract surplus/deficit counts for every guaranteed year regardless of
  // direction: a bad multi-year deal hurts a win-now team too.
  let total =
    winNow * qualityNow + (1 - winNow) * qualityFuture + perYearSurplus * guaranteedYears;
  // Rebuilders and sellers also value expiring salary as next-season cap relief.
  if (
    isSellerTeam(dir) &&
    p.contract.yearsRemaining <= 1 &&
    p.contract.annualSalary > 0 &&
    guaranteedYears > 0
  ) {
    total += clampNum(p.contract.annualSalary / 5_000_000, 0, 6);
  }
  const result = { now, future, total };
  ctx.playerValues.set(cacheKey, result);
  return result;
}

/** Pick value for one team: rebuilding teams value picks more than win-now teams. */
function pickValueForTeam(fp: FutureDraftPick, teamId: string, ctx: TradeContext): number {
  const cacheKey = `${teamId}:${pickStateKey(fp)}`;
  const cached = ctx.pickValues.get(cacheKey);
  if (cached !== undefined) return cached;
  const winNow = tradeAssetWinNowWeight(ctx.directionByTeam.get(teamId));
  // Second-round picks are small filler in real deals, not main value.
  const roundFactor = fp.round === 2 ? 0.85 : 1;
  const value =
    evaluateDraftPickTradeValue(
      fp,
      ctx.teams,
      ctx.seasonYear,
      ctx.players,
      ctx.teamStrength,
      ctx.draftMarket
    ) *
    (1 - 0.4 * winNow) *
    roundFactor;
  ctx.pickValues.set(cacheKey, value);
  return value;
}

/**
 * Team-relative trade value (direction-weighted total) for one player.
 * Prefer passing a `ctx` when valuing several assets in one action.
 */
export function playerTradeValueForTeam(
  p: Player,
  teamId: string,
  players: Player[],
  teams: Team[],
  salaryCap = BASE_SALARY_CAP,
  ctx?: TradeContext
): number {
  const context = ctx ?? buildTradeContext(teams, players, [], 2026, salaryCap);
  return playerAssetValues(p, teamId, context).total;
}

/** Team-relative trade value for one future draft pick. */
export function draftPickTradeValueForTeam(
  fp: FutureDraftPick,
  teamId: string,
  players: Player[],
  teams: Team[],
  seasonYear: number,
  salaryCap = BASE_SALARY_CAP,
  ctx?: TradeContext,
  draftMarket?: DraftPickMarket | null
): number {
  const context = ctx ?? buildTradeContext(teams, players, [fp], seasonYear, salaryCap, draftMarket);
  return pickValueForTeam(fp, teamId, context);
}

export interface TradeAcceptance {
  accepted: boolean;
  /** Value the partner receives in the deal (its own valuation) */
  incoming: number;
  /** Value the partner gives up (its own valuation) */
  outgoing: number;
  /** Short reasons the partner declines; empty when accepted */
  reasons: string[];
}

const isBlueChipYoung = (p: Player): boolean => p.age <= 24 && p.ratings.potential >= 82;

/**
 * Single source of truth for whether a CPU team accepts a trade package.
 * Used by executeTrade, the Trade screen verdict, CPU-vs-CPU trades and CPU
 * offers. Rules (tuned to how real teams act in each status):
 *  - value in must cover value out (no lowball slack on star/core/first deals),
 *  - win-now core stars need a star-level player back; a seller's young
 *    cornerstone needs a big overpay,
 *  - sellers (selling or rebuilding) move stars for fair value plus picks or
 *    young players; win-now teams need another star or a big package,
 *  - direction fit: win-now teams won't move rotation starters for futures,
 *    sellers want a first-round pick or young player for core players.
 */
export function evaluateTradeAcceptance(
  partnerTeamId: string,
  incomingPlayerIds: string[],
  incomingPickIds: string[],
  outgoingPlayerIds: string[],
  outgoingPickIds: string[],
  players: Player[],
  teams: Team[],
  futurePicks: FutureDraftPick[] = [],
  seasonYear = 2026,
  salaryCap = BASE_SALARY_CAP,
  ctx?: TradeContext,
  pickSwaps: Record<string, string> = {}
): TradeAcceptance {
  const context = ctx ?? buildTradeContext(teams, players, futurePicks, seasonYear, salaryCap);
  const dir = context.directionByTeam.get(partnerTeamId);
  const partner = context.teamById.get(partnerTeamId);
  if (!dir || !partner) {
    return { accepted: true, incoming: 0, outgoing: 0, reasons: [] };
  }
  const byId = context.playerById;
  const incomingPlayers = incomingPlayerIds
    .map((id) => byId.get(id))
    .filter((p): p is Player => Boolean(p));
  const outgoingPlayers = outgoingPlayerIds
    .map((id) => byId.get(id))
    .filter((p): p is Player => Boolean(p));
  const incomingPicks = futurePicks.filter((fp) => incomingPickIds.includes(fp.id));
  const outgoingPicks = futurePicks.filter((fp) => outgoingPickIds.includes(fp.id));

  let incoming = 0;
  let outgoing = 0;
  let incomingNow = 0;
  let outgoingNow = 0;
  for (const p of incomingPlayers) {
    const v = playerAssetValues(p, partnerTeamId, context);
    incoming += v.total;
    incomingNow += v.now;
  }
  for (const p of outgoingPlayers) {
    const v = playerAssetValues(p, partnerTeamId, context);
    outgoing += v.total;
    outgoingNow += v.now;
  }
  for (const fp of incomingPicks) {
    const v = pickValueForTeam(fp, partnerTeamId, context);
    incoming += v;
  }
  for (const fp of outgoingPicks) {
    const v = pickValueForTeam(fp, partnerTeamId, context);
    outgoing += v;
  }
  // Swap rights: the holder may take the better of the granted pick and its
  // own pick in that draft. A swap granted or transferred to the partner is
  // incoming value; a swap granted by the partner, or an existing swap right
  // the partner trades away, is an outgoing cost.
  for (const [pickId, holderId] of Object.entries(pickSwaps)) {
    const grantorPick = futurePicks.find((fp) => fp.id === pickId);
    if (!grantorPick) continue;
    const currentHolder = grantorPick.swap?.holderTeamId;
    if (holderId === partnerTeamId && currentHolder !== partnerTeamId) {
      const swapValue = evaluatePickSwapValue(
        grantorPick,
        partnerTeamId,
        futurePicks,
        teams,
        seasonYear,
        players,
        context.draftMarket
      );
      const weighted = swapValue * (1 - 0.4 * tradeAssetWinNowWeight(dir));
      incoming += weighted;
    } else if (
      (currentHolder === partnerTeamId && holderId !== partnerTeamId) ||
      (currentHolder === undefined && grantorPick.ownerTeamId === partnerTeamId)
    ) {
      const holderForValue = currentHolder === partnerTeamId ? partnerTeamId : holderId;
      const swapValue = evaluatePickSwapValue(
        grantorPick,
        holderForValue,
        futurePicks,
        teams,
        seasonYear,
        players,
        context.draftMarket
      );
      const weighted = swapValue * (1 - 0.4 * tradeAssetWinNowWeight(dir));
      outgoing += weighted;
    }
  }

  const reasons: string[] = [];
  const bestOut = outgoingPlayers.reduce<Player | null>(
    (best, p) => (!best || p.ratings.overall > best.ratings.overall ? p : best),
    null
  );
  const bestIn = incomingPlayers.reduce<Player | null>(
    (best, p) => (!best || p.ratings.overall > best.ratings.overall ? p : best),
    null
  );
  const outgoingHasUntouchable = outgoingPlayers.some((p) =>
    dir.untouchableIds.includes(p.id)
  );
  const dealsStar = (bestOut?.ratings.overall ?? 0) >= TRADE_STAR_OVR;
  const incomingFirsts = incomingPicks.filter((fp) => fp.round === 1).length;
  const notable =
    dealsStar ||
    outgoingHasUntouchable ||
    outgoingPlayers.some((p) => p.ratings.overall >= TRADE_CORE_OVR) ||
    incomingPlayers.some((p) => p.ratings.overall >= TRADE_CORE_OVR) ||
    incomingFirsts > 0 ||
    outgoingPicks.some((fp) => fp.round === 1);

  // 1. Value in must cover value out. Only bench / second-round deals get a
  // small tolerance; star, core and first-round deals must win on value.
  const tolerance = dealsStar || outgoingHasUntouchable ? 1 : notable ? 0.98 : 0.97;
  if (incoming + 0.01 < outgoing * tolerance) {
    reasons.push('they want more value in return');
  }

  // 2. Untouchable players.
  if (outgoingHasUntouchable) {
    for (const p of outgoingPlayers) {
      if (!dir.untouchableIds.includes(p.id)) continue;
      if (!isSellerTeam(dir) && dir.winNowWeight > 0.3) {
        const replacement = incomingPlayers.find(
          (x) => x.ratings.overall >= Math.max(84, p.ratings.overall - 2)
        );
        if (!replacement) {
          reasons.push(
            `${p.firstName} ${p.lastName} is a core piece — they need a star-level player back`
          );
          break;
        }
      } else {
        const futureAssets = incomingFirsts >= 2 || incomingPlayers.some(isBlueChipYoung);
        if (incoming < outgoing * 1.25 || !futureAssets) {
          reasons.push(
            `${p.firstName} ${p.lastName} is a young cornerstone — they need a big overpay`
          );
          break;
        }
      }
    }
  }

  // 3. Best-player premium. Sellers (selling or rebuilding) trade a star for
  // a realistic rebuild package: fair value plus picks or young players. A
  // high-upside young player counts as a comparable star back. Win-now teams
  // moving a star without one coming back need a big package.
  const gp = partner.wins + partner.losses;
  const winPct = gp > 0 ? partner.wins / gp : 0.5;
  const sellerStar = bestOut !== null && isSellerTeam(dir);
  const losingVetStar =
    bestOut !== null &&
    bestOut.age >= 29 &&
    dir.winNowWeight <= 0.3 &&
    gp >= 40 &&
    winPct < 0.4;
  const youngStarBack =
    bestIn !== null &&
    bestOut !== null &&
    bestIn.age <= 24 &&
    bestIn.ratings.potential >= Math.max(84, bestOut.ratings.overall - 2);
  const comparableStar =
    bestIn !== null &&
    bestOut !== null &&
    (bestIn.ratings.overall >= bestOut.ratings.overall - 2 || youngStarBack);
  if (bestOut && dealsStar && !comparableStar) {
    if (sellerStar) {
      const futureAssets =
        incomingFirsts >= 1 ||
        incomingPlayers.some((x) => x.age <= 25) ||
        incomingPlayers.some(isBlueChipYoung);
      if (incoming < outgoing * 1.05 || !futureAssets) {
        reasons.push(
          losingVetStar
            ? `${bestOut.firstName} ${bestOut.lastName} is a veteran star on a losing team — they want fair value and a first-round pick or a young player`
            : `${bestOut.firstName} ${bestOut.lastName} is a star — they want fair value plus a first-round pick or young players`
        );
      }
    } else {
      const futureAssets =
        incomingFirsts >= 1 ||
        incomingPlayers.some(isBlueChipYoung) ||
        incomingPlayers.some((x) => x.age <= 25 && x.ratings.potential >= 82);
      if (incoming < outgoing * 1.1 || !futureAssets) {
        reasons.push(
          `${bestOut.firstName} ${bestOut.lastName} is a star — they need another star, or a big package of first-round picks and young players`
        );
      }
    }
  }

  // 4. Direction fit.
  if (dir.winNowWeight >= 0.6) {
    const partnerStarters = new Set(partner.startingLineupIds ?? []);
    const givesRotationPlayer = outgoingPlayers.some(
      (p) => p.ratings.overall >= TRADE_CORE_OVR || partnerStarters.has(p.id)
    );
    // A clear upgrade (the best incoming player is better than the best
    // outgoing player) counts as a win-now return even if total now-value dips.
    const clearUpgrade =
      bestIn !== null && bestOut !== null && bestIn.ratings.overall >= bestOut.ratings.overall;
    if (givesRotationPlayer && incomingNow + 0.01 < outgoingNow && !clearUpgrade) {
      reasons.push('they are trying to win now — they need a win-now player back');
    }
  } else if (isSellerTeam(dir)) {
    const wantsFuture =
      outgoingPlayers.some((p) => p.ratings.overall >= TRADE_CORE_OVR) ||
      outgoingPlayers.some((p) => p.age <= 25 && p.ratings.potential >= 80);
    const hasFutureAsset = incomingFirsts >= 1 || incomingPlayers.some((p) => p.age <= 25);
    if (wantsFuture && !hasFutureAsset) {
      reasons.push(
        dir.mode === 'selling'
          ? 'they are selling — they want a first-round pick or a young player'
          : 'they are rebuilding — they want a first-round pick or a young player'
      );
    }
  }

  const uniqueReasons = Array.from(new Set(reasons));
  return {
    accepted: uniqueReasons.length === 0,
    incoming,
    outgoing,
    reasons: uniqueReasons,
  };
}

/**
 * Pre-flight validation for a trade — runs every hard rule executeTrade
 * enforces (asset presence/ownership, roster limits, salary matching,
 * Stepien). Returns an error message, or null when the trade is valid.
 * The UI uses this to warn before proposing; executeTrade calls it too.
 */
export interface TradeCounter {
  /** User assets in the counter (the original offer plus the add-ons) */
  userPlayerIds: string[];
  userPickIds: string[];
  /** Partner assets in the counter (unchanged from the declined offer) */
  partnerPlayerIds: string[];
  partnerPickIds: string[];
  /** Assets the counter adds to the user's side of the offer */
  addedPlayerIds: string[];
  addedPickIds: string[];
}

/**
 * Builds a counteroffer for a declined proposal: keeps the partner's outgoing
 * assets the user asked for and adds the cheapest user assets (players and/or
 * picks) that make the partner accept and the deal pass every hard rule.
 * Returns null when no simple add-on makes the deal work (for example when the
 * partner will not move a core piece at any price).
 */
export function buildTradeCounterOffer(
  userTeamId: string,
  partnerTeamId: string,
  userOutgoingPlayerIds: string[],
  partnerOutgoingPlayerIds: string[],
  userOutgoingPickIds: string[],
  partnerOutgoingPickIds: string[],
  players: Player[],
  teams: Team[],
  futurePicks: FutureDraftPick[] = [],
  seasonYear = 2026,
  salaryCap = BASE_SALARY_CAP,
  draftMarket?: DraftPickMarket | null,
  isOffseason = false
): TradeCounter | null {
  const partner = teams.find((t) => t.id === partnerTeamId);
  if (!partner || partner.ownerUserId) return null;
  const ctx = buildTradeContext(teams, players, futurePicks, seasonYear, salaryCap, draftMarket);

  const accepts = (userPlayers: string[], userPicks: string[]): boolean => {
    const verdict = evaluateTradeAcceptance(
      partnerTeamId,
      userPlayers,
      userPicks,
      partnerOutgoingPlayerIds,
      partnerOutgoingPickIds,
      players,
      teams,
      futurePicks,
      seasonYear,
      salaryCap,
      ctx
    );
    if (!verdict.accepted) return false;
    return (
      validateTrade(
        userTeamId,
        partnerTeamId,
        userPlayers,
        partnerOutgoingPlayerIds,
        players,
        teams,
        futurePicks,
        userPicks,
        partnerOutgoingPickIds,
        salaryCap,
        {},
        {},
        undefined,
        isOffseason
      ) === null
    );
  };
  // A valid, accepted offer needs no counter.
  if (accepts(userOutgoingPlayerIds, userOutgoingPickIds)) return null;

  const playerValue = (p: Player) => playerTradeValueForTeam(p, partnerTeamId, players, teams, salaryCap, ctx);
  const pickValue = (fp: FutureDraftPick) =>
    draftPickTradeValueForTeam(fp, partnerTeamId, players, teams, seasonYear, salaryCap, ctx);

  const userRoster = ctx.rosterByTeam.get(userTeamId) ?? [];
  const addPlayers = userRoster
    .filter((p) => !userOutgoingPlayerIds.includes(p.id))
    .sort((a, b) => playerValue(a) - playerValue(b))
    .slice(0, 8);
  const addPicks = futurePicks
    .filter((fp) => fp.ownerTeamId === userTeamId && !userOutgoingPickIds.includes(fp.id))
    .sort((a, b) => pickValue(a) - pickValue(b))
    .slice(0, 4);

  const combos: { players: Player[]; picks: FutureDraftPick[]; cost: number }[] = [];
  for (const p of addPlayers) {
    combos.push({ players: [p], picks: [], cost: playerValue(p) });
  }
  for (const fp of addPicks) {
    combos.push({ players: [], picks: [fp], cost: pickValue(fp) });
  }
  for (const p of addPlayers) {
    for (const fp of addPicks) {
      combos.push({ players: [p], picks: [fp], cost: playerValue(p) + pickValue(fp) });
    }
  }
  for (let i = 0; i < addPlayers.length; i++) {
    for (let j = i + 1; j < addPlayers.length; j++) {
      combos.push({
        players: [addPlayers[i], addPlayers[j]],
        picks: [],
        cost: playerValue(addPlayers[i]) + playerValue(addPlayers[j]),
      });
    }
  }
  for (let i = 0; i < addPicks.length; i++) {
    for (let j = i + 1; j < addPicks.length; j++) {
      combos.push({
        players: [],
        picks: [addPicks[i], addPicks[j]],
        cost: pickValue(addPicks[i]) + pickValue(addPicks[j]),
      });
    }
  }
  combos.sort((a, b) => a.cost - b.cost);

  for (const c of combos.slice(0, 60)) {
    const userPlayers = [...userOutgoingPlayerIds, ...c.players.map((p) => p.id)];
    const userPicks = [...userOutgoingPickIds, ...c.picks.map((fp) => fp.id)];
    if (!accepts(userPlayers, userPicks)) continue;
    return {
      userPlayerIds: userPlayers,
      userPickIds: userPicks,
      partnerPlayerIds: partnerOutgoingPlayerIds,
      partnerPickIds: partnerOutgoingPickIds,
      addedPlayerIds: c.players.map((p) => p.id),
      addedPickIds: c.picks.map((fp) => fp.id),
    };
  }
  return null;
}

/** One realistic trade package found for a player. */
export interface TradeFinderPackage {
  partnerTeamId: string;
  userPlayerIds: string[];
  userPickIds: string[];
  partnerPlayerIds: string[];
  partnerPickIds: string[];
  /** Package values from the user's perspective (incoming / outgoing) */
  userIncomingValue: number;
  userOutgoingValue: number;
  /** Package values from the partner's perspective (incoming / outgoing) */
  partnerIncomingValue: number;
  partnerOutgoingValue: number;
  /** Swap rights in the package (pickId -> holder team id); the pick stays with its owner */
  pickSwaps?: Record<string, string>;
  /** Protections the CPU partner attaches to its own outgoing first-round picks */
  pickProtections?: Record<string, PickProtection>;
}

/**
 * Trade Finder: finds realistic valid trade packages for one player.
 *
 * If the player is on the user's team, packages send him out and bring back
 * assets from one CPU team. If he is on another team, packages bring him in
 * and send assets from the user's team. Every package must pass every hard
 * rule (validateTrade) and the full acceptance rule for the CPU partner, so
 * the CPU team says yes. The user's side must also get fair neutral market
 * value (95%-220% of what he gives up), so one-sided ripoffs are never shown.
 * Results are sorted by how balanced the values are and capped at maxResults.
 */
export function findTradePackages(
  userTeamId: string,
  playerId: string,
  teams: Team[],
  players: Player[],
  futurePicks: FutureDraftPick[] = [],
  seasonYear = 2026,
  salaryCap = BASE_SALARY_CAP,
  maxResults = 5,
  draftMarket?: DraftPickMarket | null,
  isOffseason = false
): TradeFinderPackage[] {
  const target = players.find((p) => p.id === playerId);
  if (!target || !target.teamId) return [];
  if (!teams.some((t) => t.id === userTeamId)) return [];
  const userIsSelling = target.teamId === userTeamId;
  const partnerIds = userIsSelling
    ? teams.filter((t) => t.id !== userTeamId && !t.ownerUserId).map((t) => t.id)
    : teams
        .filter((t) => t.id === target.teamId && !t.ownerUserId)
        .map((t) => t.id);
  if (partnerIds.length === 0) return [];

  const ctx = buildTradeContext(teams, players, futurePicks, seasonYear, salaryCap, draftMarket);
  const playerVal = (p: Player, teamId: string) =>
    playerTradeValueForTeam(p, teamId, players, teams, salaryCap, ctx);
  const pickVal = (fp: FutureDraftPick, teamId: string) =>
    draftPickTradeValueForTeam(fp, teamId, players, teams, seasonYear, salaryCap, ctx);
  // Neutral market values used for the user's side of the fairness check.
  // Cached by pick state so protected variants do not collide with the base pick.
  const neutralPickCache = new Map<string, number>();
  const neutralPickVal = (fp: FutureDraftPick): number => {
    const key = pickStateKey(fp);
    const cached = neutralPickCache.get(key);
    if (cached !== undefined) return cached;
    const value = evaluateDraftPickTradeValue(fp, teams, seasonYear, players, undefined, draftMarket);
    neutralPickCache.set(key, value);
    return value;
  };
  const playerById = ctx.playerById;
  const pickById = new Map(futurePicks.map((fp) => [fp.id, fp]));

  // Small pool of players to offer: the best tradeable players plus players
  // whose salary is closest to the target's (for salary matching).
  const bundlePlayerIds = (teamId: string, excludeId: string | undefined): Player[] => {
    const roster = (ctx.rosterByTeam.get(teamId) ?? []).filter((p) => p.id !== excludeId);
    // Untouchable players stay in the pool: the acceptance rule decides
    // whether a package is enough to move one.
    const offerable = roster;
    const byValue = [...offerable]
      .sort((a, b) => playerVal(b, teamId) - playerVal(a, teamId))
      .slice(0, 4);
    const bySalary = [...offerable]
      .sort(
        (a, b) =>
          Math.abs(a.contract.annualSalary - target.contract.annualSalary) -
          Math.abs(b.contract.annualSalary - target.contract.annualSalary)
      )
      .slice(0, 4);
    const out: Player[] = [];
    for (const p of [...byValue, ...bySalary]) {
      if (!out.some((x) => x.id === p.id)) out.push(p);
    }
    return out.slice(0, 8);
  };

  const bundlePickIds = (teamId: string): FutureDraftPick[] => {
    const owned = futurePicks
      .filter((fp) => fp.ownerTeamId === teamId)
      .sort((a, b) => pickVal(b, teamId) - pickVal(a, teamId));
    const out: FutureDraftPick[] = [];
    for (const fp of [...owned.slice(0, 3), owned[owned.length - 1]]) {
      if (fp && !out.some((x) => x.id === fp.id)) out.push(fp);
    }
    return out.slice(0, 4);
  };

  const bundlesFor = (teamId: string, excludeId: string | undefined) => {
    const pool = bundlePlayerIds(teamId, excludeId);
    const picks = bundlePickIds(teamId);
    const bundles: { players: string[]; picks: string[] }[] = [];
    for (const p of pool) bundles.push({ players: [p.id], picks: [] });
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        bundles.push({ players: [pool[i].id, pool[j].id], picks: [] });
      }
    }
    for (const p of pool.slice(0, 6)) {
      for (const fp of picks.slice(0, 3)) {
        bundles.push({ players: [p.id], picks: [fp.id] });
      }
    }
    for (const fp of picks) bundles.push({ players: [], picks: [fp.id] });
    if (picks.length >= 2) {
      bundles.push({ players: [], picks: picks.slice(0, 2).map((fp) => fp.id) });
    }
    if (picks.length >= 3) {
      bundles.push({ players: [], picks: picks.slice(0, 3).map((fp) => fp.id) });
    }
    return bundles;
  };

  interface Candidate {
    userPlayers: string[];
    userPicks: string[];
    partnerPlayers: string[];
    partnerPicks: string[];
    userIncomingValue: number;
    userOutgoingValue: number;
    partnerIncomingValue: number;
    partnerOutgoingValue: number;
    pickSwaps?: Record<string, string>;
    pickProtections?: Record<string, PickProtection>;
    balance: number;
  }

  const found: { pkg: TradeFinderPackage; balance: number }[] = [];
  const seen = new Set<string>();
  const targetNeutral = playerTradeValue(target);
  const encumbered = encumberedPickKeys(futurePicks);
  const eligibleOwnFirst = (fp: FutureDraftPick, teamId: string) =>
    fp.round === 1 &&
    fp.originalTeamId === teamId &&
    fp.ownerTeamId === teamId &&
    fp.protection === undefined &&
    fp.swap === undefined &&
    !encumbered.has(pickKey(fp.seasonYear, 1, teamId));
  // Swap rights a team can grant: its own eligible firsts when the holder
  // also owns its own eligible first in the same draft.
  const swapGrantsFrom = (grantorId: string, holderId: string): FutureDraftPick[] =>
    futurePicks
      .filter(
        (fp) =>
          eligibleOwnFirst(fp, grantorId) &&
          futurePicks.some(
            (own) => own.seasonYear === fp.seasonYear && eligibleOwnFirst(own, holderId)
          )
      )
      .sort((a, b) => a.seasonYear - b.seasonYear)
      .slice(0, 2);
  // Neutral market value of a swap right for the holder.
  const swapValueCache = new Map<string, number>();
  const swapNeutralValue = (fp: FutureDraftPick, holderId: string): number => {
    const key = `${pickStateKey(fp)}|${holderId}`;
    const cached = swapValueCache.get(key);
    if (cached !== undefined) return cached;
    const picksWithSwap = futurePicks.map((x) =>
      x.id === fp.id ? { ...x, swap: { holderTeamId: holderId } } : x
    );
    const value = evaluatePickSwapValue(fp, holderId, picksWithSwap, teams, seasonYear, players, draftMarket);
    swapValueCache.set(key, value);
    return value;
  };
  // Protections the CPU partner can attach to its own outgoing first-round
  // pick (same options the CPU uses in its trade offers). A protected pick is
  // worth less to the user, but also costs the partner less to give up.
  const protectionOptions = (fp: FutureDraftPick): PickProtection[] => [
    { topN: 4, throughYear: fp.seasonYear, fallback: 'unprotected' },
    { topN: 8, throughYear: fp.seasonYear, fallback: 'second' },
    { lottery: true, throughYear: fp.seasonYear, fallback: 'second' },
  ];

  for (const partnerId of partnerIds) {
    const targetValueForPartner = playerVal(target, partnerId);
    const partnerWinNow = tradeAssetWinNowWeight(ctx.directionByTeam.get(partnerId));
    const bundles = userIsSelling
      ? bundlesFor(partnerId, undefined)
      : bundlesFor(userTeamId, target.id);
    // Selling: other user assets the user can add alongside the shopped player
    // (best players by value, cheapest salary filler and best picks).
    const extraChoices: { players: string[]; picks: string[] }[] = [
      { players: [], picks: [] },
    ];
    if (userIsSelling) {
      const userPool = (ctx.rosterByTeam.get(userTeamId) ?? []).filter(
        (p) => p.id !== target.id
      );
      const topPlayers = [...userPool]
        .sort((a, b) => playerTradeValue(b) - playerTradeValue(a))
        .slice(0, 2);
      const cheapPlayer = [...userPool]
        .sort((a, b) => a.contract.annualSalary - b.contract.annualSalary)
        .slice(0, 1);
      const extraPlayers: Player[] = [];
      for (const p of [...topPlayers, ...cheapPlayer]) {
        if (!extraPlayers.some((x) => x.id === p.id)) extraPlayers.push(p);
      }
      const extraPicks = futurePicks
        .filter((fp) => fp.ownerTeamId === userTeamId)
        .sort((a, b) => neutralPickVal(b) - neutralPickVal(a))
        .slice(0, 2);
      for (const p of extraPlayers) extraChoices.push({ players: [p.id], picks: [] });
      for (const fp of extraPicks) extraChoices.push({ players: [], picks: [fp.id] });
    }
    // Extra-asset values for this partner, computed once.
    const extraInfo = extraChoices.map((extra) => ({
      extra,
      neutral:
        extra.players.reduce((s, id) => s + playerTradeValue(playerById.get(id)!), 0) +
        extra.picks.reduce((s, id) => s + neutralPickVal(pickById.get(id)!), 0),
      partnerValue:
        extra.players.reduce((s, id) => s + playerVal(playerById.get(id)!, partnerId), 0) +
        extra.picks.reduce((s, id) => s + pickVal(pickById.get(id)!, partnerId), 0),
    }));
    // Swap rights the other side can add: the CPU grants the user a swap on its
    // own first when the user is selling; the user grants the CPU a swap on its
    // own first when the user is buying.
    const swapHolder = userIsSelling ? userTeamId : partnerId;
    const swapChoices = swapGrantsFrom(userIsSelling ? partnerId : userTeamId, swapHolder);
    const candidates: Candidate[] = [];
    for (const bundle of bundles) {
      const bundleNeutral =
        bundle.players.reduce((s, id) => s + playerTradeValue(playerById.get(id)!), 0) +
        bundle.picks.reduce((s, id) => s + neutralPickVal(pickById.get(id)!), 0);
      const bundlePartnerValue =
        bundle.players.reduce((s, id) => s + playerVal(playerById.get(id)!, partnerId), 0) +
        bundle.picks.reduce((s, id) => s + pickVal(pickById.get(id)!, partnerId), 0);
      // The partner can also protect its own first-round picks it sends when
      // the user is selling (the protection travels with the pick).
      const protectionChoices = userIsSelling
        ? Array.from(new Set(bundle.picks))
            .map((id) => pickById.get(id))
            .filter((fp): fp is FutureDraftPick => fp !== undefined && eligibleOwnFirst(fp, partnerId))
            .slice(0, 2)
            .flatMap((fp) =>
              protectionOptions(fp).map((protection) => ({ protectPick: fp, protection }))
            )
        : [];
      const variants: {
        swapPick?: FutureDraftPick;
        protectPick?: FutureDraftPick;
        protection?: PickProtection;
      }[] = [{}, ...swapChoices.map((fp) => ({ swapPick: fp })), ...protectionChoices];
      for (const variant of variants) {
        const swapValue = variant.swapPick ? swapNeutralValue(variant.swapPick, swapHolder) : 0;
        const swapPartnerValue = swapValue * (1 - 0.4 * partnerWinNow);
        const pickSwaps = variant.swapPick ? { [variant.swapPick.id]: swapHolder } : undefined;
        let userBundleValue = bundleNeutral;
        let partnerBundleValue = bundlePartnerValue;
        let pickProtections: Record<string, PickProtection> | undefined;
        if (variant.protectPick && variant.protection) {
          const protectedPick: FutureDraftPick = {
            ...variant.protectPick,
            protection: { ...variant.protection },
          };
          userBundleValue =
            bundleNeutral -
            neutralPickVal(variant.protectPick) +
            neutralPickVal(protectedPick);
          partnerBundleValue =
            bundlePartnerValue -
            pickVal(variant.protectPick, partnerId) +
            neutralPickVal(protectedPick) * (1 - 0.4 * partnerWinNow);
          pickProtections = { [variant.protectPick.id]: { ...variant.protection } };
        }
        const userIncoming = userBundleValue + swapValue;
        const partnerOutgoing = partnerBundleValue + swapPartnerValue;
        for (const info of extraInfo) {
          const extra = info.extra;
          // Value prefilter: the user's side uses neutral market values and the
          // partner's side uses its own team-relative values. The full rules run
          // below only for the best-balanced candidates.
          const userIn = userIsSelling ? userIncoming : targetNeutral;
          const userOut = userIsSelling ? targetNeutral + info.neutral : userIncoming;
          const partnerIn = userIsSelling
            ? targetValueForPartner + info.partnerValue
            : partnerOutgoing;
          const partnerOut = userIsSelling
            ? partnerOutgoing
            : targetValueForPartner;
          if (userIn + 0.01 < userOut * 0.85) continue;
          if (partnerIn + 0.01 < partnerOut * 0.9) continue;
          if (userIn > userOut * 2.2 + 5) continue;
          if (partnerIn > partnerOut * 2.2 + 5) continue;
          const balance = Math.abs(userIn - userOut) + Math.abs(partnerIn - partnerOut);
          candidates.push(
            userIsSelling
              ? {
                  userPlayers: [target.id, ...extra.players],
                  userPicks: extra.picks,
                  partnerPlayers: bundle.players,
                  partnerPicks: bundle.picks,
                  userIncomingValue: userIn,
                  userOutgoingValue: userOut,
                  partnerIncomingValue: partnerIn,
                  partnerOutgoingValue: partnerOut,
                  ...(pickSwaps ? { pickSwaps } : {}),
                  ...(pickProtections ? { pickProtections } : {}),
                  balance,
                }
              : {
                  userPlayers: bundle.players,
                  userPicks: bundle.picks,
                  partnerPlayers: [target.id],
                  partnerPicks: [],
                  userIncomingValue: userIn,
                  userOutgoingValue: userOut,
                  partnerIncomingValue: partnerIn,
                  partnerOutgoingValue: partnerOut,
                  ...(pickSwaps ? { pickSwaps } : {}),
                  balance,
                }
          );
        }
      }
    }
    candidates.sort((a, b) => a.balance - b.balance);
    // Keep two slots for packages where the user adds assets alongside the
    // shopped player, so those are tried as well as one-for-one deals.
    const hasUserExtra = (c: Candidate) =>
      userIsSelling && c.userPlayers.length + c.userPicks.length > 1;
    const preferred: Candidate[] = [];
    if (userIsSelling) {
      for (const c of candidates) {
        if (preferred.length >= 2) break;
        if (hasUserExtra(c)) preferred.push(c);
      }
    }
    const preferredSet = new Set(preferred);
    const ordered = [...preferred, ...candidates.filter((c) => !preferredSet.has(c))];
    let checkedForPartner = 0;
    for (const c of ordered) {
      if (checkedForPartner >= 12) break;
      const swapKey = c.pickSwaps ? Object.keys(c.pickSwaps).join(',') : '';
      const protectionKey = c.pickProtections
        ? Object.entries(c.pickProtections)
            .map(([id, p]) => `${id}:${p.lottery ? 'L' : p.topN}`)
            .join(',')
        : '';
      const key = `${partnerId}:${c.userPlayers.join(',')}:${c.partnerPlayers.join(',')}:${c.userPicks.join(',')}:${c.partnerPicks.join(',')}:${swapKey}:${protectionKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      checkedForPartner += 1;
      if (
        validateTrade(
          userTeamId,
          partnerId,
          c.userPlayers,
          c.partnerPlayers,
          players,
          teams,
          futurePicks,
          c.userPicks,
          c.partnerPicks,
          salaryCap,
          c.pickProtections ?? {},
          c.pickSwaps ?? {},
          undefined,
          isOffseason
        ) !== null
      ) {
        continue;
      }
      // Valuation sees the new protection on the pick the partner sends.
      const accPicks = c.pickProtections
        ? futurePicks.map((fp) =>
            c.pickProtections![fp.id]
              ? { ...fp, protection: { ...c.pickProtections![fp.id] } }
              : fp
          )
        : futurePicks;
      const accCtx = c.pickProtections
        ? { ...ctx, picks: accPicks, pickValues: new Map<string, number>() }
        : ctx;
      const partnerAcc = evaluateTradeAcceptance(
        partnerId,
        c.userPlayers,
        c.userPicks,
        c.partnerPlayers,
        c.partnerPicks,
        players,
        teams,
        accPicks,
        seasonYear,
        salaryCap,
        accCtx,
        c.pickSwaps ?? {}
      );
      if (!partnerAcc.accepted) continue;
      // The user's side must also get fair market value (at least 95% of what
      // he gives up, by neutral value). This keeps one-sided ripoffs out.
      if (c.userIncomingValue + 0.01 < c.userOutgoingValue * 0.95) continue;
      found.push({
        pkg: {
          partnerTeamId: partnerId,
          userPlayerIds: c.userPlayers,
          userPickIds: c.userPicks,
          partnerPlayerIds: c.partnerPlayers,
          partnerPickIds: c.partnerPicks,
          userIncomingValue: c.userIncomingValue,
          userOutgoingValue: c.userOutgoingValue,
          partnerIncomingValue: partnerAcc.incoming,
          partnerOutgoingValue: partnerAcc.outgoing,
          ...(c.pickSwaps ? { pickSwaps: c.pickSwaps } : {}),
          ...(c.pickProtections ? { pickProtections: c.pickProtections } : {}),
        },
        balance:
          Math.abs(c.userIncomingValue - c.userOutgoingValue) +
          Math.abs(partnerAcc.incoming - partnerAcc.outgoing),
      });
    }
  }

  found.sort((a, b) => a.balance - b.balance);
  const out: TradeFinderPackage[] = [];
  const isDuplicate = (x: TradeFinderPackage, p: TradeFinderPackage) =>
    x.partnerTeamId === p.partnerTeamId &&
    x.userPlayerIds.join(',') === p.userPlayerIds.join(',') &&
    x.partnerPlayerIds.join(',') === p.partnerPlayerIds.join(',') &&
    [...x.userPickIds].sort().join(',') === [...p.userPickIds].sort().join(',') &&
    [...x.partnerPickIds].sort().join(',') === [...p.partnerPickIds].sort().join(',') &&
    (x.pickSwaps ? Object.keys(x.pickSwaps).join(',') : '') ===
      (p.pickSwaps ? Object.keys(p.pickSwaps).join(',') : '') &&
    (x.pickProtections ? Object.entries(x.pickProtections).map(([id, pr]) => `${id}:${pr.lottery ? 'L' : pr.topN}`).join(',') : '') ===
      (p.pickProtections ? Object.entries(p.pickProtections).map(([id, pr]) => `${id}:${pr.lottery ? 'L' : pr.topN}`).join(',') : '');
  for (const f of found) {
    const p = f.pkg;
    // Avoid near-duplicate packages from the same partner.
    if (out.some((x) => isDuplicate(x, p))) continue;
    out.push(p);
    if (out.length >= maxResults) break;
  }
  // Reserve a result slot for a package type when the cut has none: when
  // selling, one for a package that sends other user assets along with the
  // shopped player, and one for a package with a protected partner pick.
  const reserve = (
    pred: (p: TradeFinderPackage) => boolean,
    slot: number
  ) => {
    if (slot < 0 || slot >= out.length) return;
    if (out.some(pred)) return;
    const kept = out.filter((_, i) => i !== slot);
    const hit = found.find(
      (f) => pred(f.pkg) && !kept.some((x) => isDuplicate(x, f.pkg))
    );
    if (hit) out[slot] = hit.pkg;
  };
  if (maxResults >= 2 && userIsSelling) {
    reserve((p) => p.userPlayerIds.length + p.userPickIds.length > 1, out.length - 1);
    reserve(
      (p) => Boolean(p.pickProtections && Object.keys(p.pickProtections).length > 0),
      out.length >= 3 ? out.length - 2 : -1
    );
  }
  return out;
}

/**
 * Hard rules for NBA-style pick protections in a trade (shared by the 2-team
 * and 3-team validators). `outgoingPicks` lists every pick sent in the deal
 * with the team sending it. Returns an error message, or null when valid.
 */
export function validateProtectionRules(
  outgoingPicks: { pickId: string; senderId: string }[],
  pickProtections: Record<string, PickProtection>,
  futurePicks: FutureDraftPick[],
  encumbered: Set<string> = encumberedPickKeys(futurePicks),
  /** Swap rights granted in the same deal (pick id -> holder); targets cannot conflict. */
  pickSwaps: Record<string, string> = {}
): string | null {
  for (const [pickId, protection] of Object.entries(pickProtections)) {
    if (protection === undefined) continue;
    const fp = futurePicks.find((p) => p.id === pickId);
    if (!fp) return 'A protected pick was not found.';
    if (fp.round !== 1) return 'Only first-round picks can be protected.';
    const sent = outgoingPicks.find((o) => o.pickId === pickId);
    if (!sent) {
      return 'A pick can only be protected when it is traded in the same deal.';
    }
    if (fp.ownerTeamId !== sent.senderId) {
      return 'One or more draft picks are not owned by the sending team.';
    }
    if (sent.senderId !== fp.originalTeamId) {
      return 'Only a team\'s own first-round pick can carry a protection.';
    }
    if (fp.protection !== undefined) {
      return 'That pick already carries a protection.';
    }
    if (fp.swap !== undefined) {
      return 'A pick with swap rights cannot carry a protection.';
    }
    if (pickSwaps[pickId] !== undefined) {
      return 'A pick traded with swap rights cannot carry a protection.';
    }
    const hasTopN = protection.topN !== undefined;
    const hasLottery = protection.lottery === true;
    if (hasTopN === hasLottery) {
      return 'Choose either a top-N or a lottery protection.';
    }
    if (hasTopN) {
      const topN = protection.topN as number;
      if (!Number.isInteger(topN) || topN < 1 || topN > 29) {
        return 'A top-N protection must protect between 1 and 29 picks.';
      }
      // 3-2-1 lottery rule: top-12 through top-15 protections are banned on
      // newly traded picks from the 2027 draft onward.
      if (fp.seasonYear >= 2027 && topN >= 12 && topN <= 15) {
        return 'Top-12 through top-15 protections are not allowed on traded picks from the 2027 draft (3-2-1 lottery rule).';
      }
    }
    if (protection.fallback !== 'unprotected' && protection.fallback !== 'second') {
      return 'A protection fallback must be unprotected or a second-round pick.';
    }
    if (
      !Number.isInteger(protection.throughYear) ||
      protection.throughYear < fp.seasonYear ||
      protection.throughYear > fp.seasonYear + 2
    ) {
      return 'A protection can cover only the next 1 to 3 drafts.';
    }
    for (const target of protectionTargets(fp.seasonYear, fp.originalTeamId, protection)) {
      const tp = futurePicks.find(
        (p) =>
          p.seasonYear === target.seasonYear &&
          p.round === target.round &&
          p.originalTeamId === target.originalTeamId
      );
      if (!tp) {
        return `No ${target.seasonYear} ${target.round === 1 ? 'first' : 'second'}-round pick is available for the protection rollover.`;
      }
      if (tp.ownerTeamId !== fp.originalTeamId) {
        return 'The original team must still own its next-year picks for the protection rollover.';
      }
      if (tp.swap !== undefined) {
        return 'A pick with swap rights cannot be a protection rollover target.';
      }
      if (tp.protection !== undefined) {
        return 'The protection rollover pick already carries a protection.';
      }
      // A rollover target cannot also be a swap pick or the holder's own pick
      // in the same deal (the two rights would collide when the draft resolves).
      if (pickSwaps[tp.id] !== undefined) {
        return 'A protection rollover pick cannot also carry swap rights in the same deal.';
      }
      const swapCounterparty = Object.entries(pickSwaps).some(([swapPickId, holderId]) => {
        if (tp.round !== 1 || holderId !== tp.originalTeamId) return false;
        const swapPick = futurePicks.find((p) => p.id === swapPickId);
        return swapPick !== undefined && swapPick.seasonYear === tp.seasonYear;
      });
      if (swapCounterparty) {
        return 'A protection rollover pick cannot also be used in a swap in the same deal.';
      }
      if (outgoingPicks.some((o) => o.pickId === tp.id)) {
        return 'A protection rollover pick cannot also be traded in the same deal.';
      }
      if (encumbered.has(pickKey(tp.seasonYear, tp.round, tp.originalTeamId))) {
        return 'The protection rollover pick is already committed to another protection.';
      }
    }
  }
  for (const { pickId, senderId } of outgoingPicks) {
    const fp = futurePicks.find((p) => p.id === pickId);
    if (fp && encumbered.has(pickKey(fp.seasonYear, fp.round, fp.originalTeamId))) {
      return 'A pick committed as the rollover for a protected pick cannot be traded.';
    }
    if (fp && fp.swap !== undefined) {
      return 'A pick with swap rights cannot be traded.';
    }
    // A team that holds a swap right in a draft keeps its own first in that draft
    // so the swap always has a pick to swap with.
    if (
      fp &&
      fp.round === 1 &&
      fp.originalTeamId === senderId &&
      futurePicks.some(
        (p) =>
          p.seasonYear === fp.seasonYear &&
          p.round === 1 &&
          p.swap?.holderTeamId === senderId &&
          // The sender may trade the swap right away in the same deal.
          pickSwaps[p.id] === undefined
      )
    ) {
      return 'A team holding a swap right cannot trade its own first-round pick in that draft.';
    }
  }
  return null;
}

/**
 * Hard rules for pick swap rights in a trade (shared by the 2-team and 3-team
 * validators). A team grants the right to swap a first-round pick it owns
 * (the pick stays with it) to another team in the deal, which must still own
 * its own unprotected first-round pick in the same draft.
 */
export function validateSwapRules(
  teamIds: string[],
  outgoingPickIds: string[],
  pickSwaps: Record<string, string>,
  futurePicks: FutureDraftPick[],
  encumbered: Set<string> = encumberedPickKeys(futurePicks),
  /** Protections created in the same deal; a swap's picks cannot be rollover targets. */
  pickProtections: Record<string, PickProtection> = {}
): string | null {
  const isProtectionTarget = (pick: FutureDraftPick): boolean => {
    for (const [protectedId, protection] of Object.entries(pickProtections)) {
      if (!protection) continue;
      const protectedPick = futurePicks.find((p) => p.id === protectedId);
      if (!protectedPick) continue;
      const targets = protectionTargets(
        protectedPick.seasonYear,
        protectedPick.originalTeamId,
        protection
      );
      if (
        targets.some(
          (t) =>
            t.seasonYear === pick.seasonYear &&
            t.round === pick.round &&
            t.originalTeamId === pick.originalTeamId
        )
      ) {
        return true;
      }
    }
    return false;
  };
  for (const [pickId, holderId] of Object.entries(pickSwaps)) {
    const fp = futurePicks.find((p) => p.id === pickId);
    if (!fp) return 'A pick with swap rights was not found.';
    if (fp.round !== 1) return 'Only first-round picks can carry swap rights.';
    if (outgoingPickIds.includes(pickId)) {
      return 'A pick traded in the deal cannot also carry a swap right.';
    }
    if (fp.protection !== undefined) {
      return 'A protected pick cannot carry swap rights.';
    }
    if (encumbered.has(pickKey(fp.seasonYear, fp.round, fp.originalTeamId))) {
      return 'A pick committed as the rollover for a protected pick cannot carry swap rights.';
    }
    // A team holding a swap right can trade it to another team in the deal;
    // the underlying pick stays with its owner.
    if (fp.swap !== undefined) {
      const currentHolder = fp.swap.holderTeamId;
      if (!teamIds.includes(currentHolder)) {
        return 'Only the team that holds a swap right can trade it.';
      }
      if (holderId === currentHolder) {
        return 'That pick already carries swap rights.';
      }
      if (!teamIds.includes(holderId)) {
        return teamIds.length === 2
          ? 'Swap rights must go to the other team in the deal.'
          : 'Swap rights must go to another team in the deal.';
      }
      if (holderId === fp.ownerTeamId) {
        return 'A team cannot swap its own first-round pick.';
      }
      const ownPick = futurePicks.find(
        (p) =>
          p.seasonYear === fp.seasonYear && p.round === 1 && p.originalTeamId === holderId
      );
      if (!ownPick) {
        return 'No matching first-round pick is available for the swap.';
      }
      if (ownPick.ownerTeamId !== holderId) {
        return 'The other team must still own its own first-round pick in that draft for the swap.';
      }
      if (ownPick.protection !== undefined || ownPick.swap !== undefined) {
        return 'The other team\'s pick must be unprotected and not already in a swap.';
      }
      if (encumbered.has(pickKey(ownPick.seasonYear, ownPick.round, ownPick.originalTeamId))) {
        return 'A pick committed as the rollover for a protected pick cannot be used in a swap.';
      }
      if (isProtectionTarget(ownPick)) {
        return 'A protection rollover pick cannot be used in a swap in the same deal.';
      }
      if (outgoingPickIds.includes(ownPick.id)) {
        return 'The team holding a swap cannot trade its own first-round pick in the same draft.';
      }
      if (
        futurePicks.some(
          (p) =>
            p.id !== fp.id &&
            p.seasonYear === fp.seasonYear &&
            p.round === 1 &&
            (p.swap?.holderTeamId === holderId || pickSwaps[p.id] === holderId)
        )
      ) {
        return 'A team can hold only one swap right in a draft.';
      }
      continue;
    }
    const grantorId = fp.ownerTeamId;
    if (!teamIds.includes(grantorId)) {
      return 'Only a team\'s own first-round pick can carry swap rights.';
    }
    if (!teamIds.includes(holderId) || holderId === grantorId) {
      return teamIds.length === 2
        ? 'Swap rights must go to the other team in the deal.'
        : 'Swap rights must go to another team in the deal.';
    }
    // Any first-round pick the grantor owns can carry swap rights, including a
    // pick acquired from another team; the holder swaps it with its own pick.
    if (isProtectionTarget(fp)) {
      return 'A pick carrying swap rights cannot be a protection rollover target in the same deal.';
    }
    const ownPick = futurePicks.find(
      (p) =>
        p.seasonYear === fp.seasonYear && p.round === 1 && p.originalTeamId === holderId
    );
    if (!ownPick) {
      return 'No matching first-round pick is available for the swap.';
    }
    if (ownPick.ownerTeamId !== holderId) {
      return 'The other team must still own its own first-round pick in that draft for the swap.';
    }
    if (ownPick.protection !== undefined || ownPick.swap !== undefined) {
      return 'The other team\'s pick must be unprotected and not already in a swap.';
    }
    if (encumbered.has(pickKey(ownPick.seasonYear, ownPick.round, ownPick.originalTeamId))) {
      return 'A pick committed as the rollover for a protected pick cannot be used in a swap.';
    }
    if (isProtectionTarget(ownPick)) {
      return 'A protection rollover pick cannot be used in a swap in the same deal.';
    }
    if (outgoingPickIds.includes(ownPick.id)) {
      return 'The team holding a swap cannot trade its own first-round pick in the same draft.';
    }
    if (
      futurePicks.some(
        (p) =>
          p.id !== fp.id &&
          p.seasonYear === fp.seasonYear &&
          p.round === 1 &&
          (p.swap?.holderTeamId === holderId || pickSwaps[p.id] === holderId)
      )
    ) {
      return 'A team can hold only one swap right in a draft.';
    }
    if (pickSwaps[ownPick.id] === grantorId) {
      return 'A swap between the same two picks cannot go both ways.';
    }
    // No multi-team swap chains: a team that already holds a swap right in a
    // draft cannot grant another swap in that same draft (directly or via a
    // swap in this deal). Otherwise the two swaps can move a slot neither team owns.
    const grantorHoldsSwap =
      futurePicks.some(
        (p) =>
          p.id !== fp.id &&
          p.seasonYear === fp.seasonYear &&
          p.round === 1 &&
          p.swap?.holderTeamId === grantorId
      ) ||
      Object.entries(pickSwaps).some(([otherId, otherHolder]) => {
        if (otherId === fp.id || otherHolder !== grantorId) return false;
        const other = futurePicks.find((p) => p.id === otherId);
        return (
          other !== undefined &&
          other.seasonYear === fp.seasonYear &&
          other.round === 1 &&
          other.ownerTeamId !== otherHolder
        );
      });
    if (grantorHoldsSwap) {
      return 'A team that holds a swap right in a draft cannot grant another swap in that draft.';
    }
  }
  return null;
}

export function validateTrade(
  teamAId: string,
  teamBId: string,
  outgoingFromAIds: string[],
  outgoingFromBIds: string[],
  players: Player[],
  teams: Team[],
  futurePicks: FutureDraftPick[] = [],
  outgoingPicksFromAIds: string[] = [],
  outgoingPicksFromBIds: string[] = [],
  salaryCap = BASE_SALARY_CAP,
  pickProtections: Record<string, PickProtection> = {},
  pickSwaps: Record<string, string> = {},
  /** Draft in progress: picks in that draft cannot add protections or swap rights. */
  lockedPickRightsSeasonYear?: number,
  /** Offseason: teams may trade below the minimum roster size and carry up to 20 players. */
  isOffseason = false
): string | null {
  if (teamAId === teamBId) {
    return 'You cannot trade with your own team.';
  }
  if (lockedPickRightsSeasonYear !== undefined) {
    const rightIds = [...Object.keys(pickProtections), ...Object.keys(pickSwaps)];
    if (
      rightIds.some(
        (id) => futurePicks.find((fp) => fp.id === id)?.seasonYear === lockedPickRightsSeasonYear
      )
    ) {
      return 'Protections and swap rights cannot be added to picks in the current draft.';
    }
  }
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const teamA = teamById.get(teamAId);
  const teamB = teamById.get(teamBId);
  const teamLabel = (teamId: string) => {
    const t = teamById.get(teamId);
    return t ? `${t.city} ${t.name}` : 'the other team';
  };
  const teamALabel = teamLabel(teamAId);
  const teamBLabel = teamLabel(teamBId);
  const swapGrantors = new Set<string>();
  for (const [pickId, holderId] of Object.entries(pickSwaps)) {
    const fp = futurePicks.find((p) => p.id === pickId);
    if (!fp) continue;
    if (fp.swap) {
      // Existing swap right: the current holder is the team giving it up.
      // A no-op entry (holder unchanged) still counts both sides as present
      // so the swap rules report the real error.
      swapGrantors.add(fp.swap.holderTeamId);
      if (fp.swap.holderTeamId === holderId) swapGrantors.add(fp.ownerTeamId);
    } else if (fp.ownerTeamId !== holderId) {
      swapGrantors.add(fp.ownerTeamId);
    }
  }
  const hasAssetsA =
    outgoingFromAIds.length > 0 ||
    outgoingPicksFromAIds.length > 0 ||
    swapGrantors.has(teamAId);
  const hasAssetsB =
    outgoingFromBIds.length > 0 ||
    outgoingPicksFromBIds.length > 0 ||
    swapGrantors.has(teamBId);
  if (!hasAssetsA || !hasAssetsB) {
    return 'Select at least one player or draft pick from each team.';
  }
  if (
    new Set(outgoingFromAIds).size !== outgoingFromAIds.length ||
    new Set(outgoingFromBIds).size !== outgoingFromBIds.length ||
    new Set(outgoingPicksFromAIds).size !== outgoingPicksFromAIds.length ||
    new Set(outgoingPicksFromBIds).size !== outgoingPicksFromBIds.length
  ) {
    return 'Duplicate assets in trade.';
  }

  // One pass over the player pool collects both rosters' ids/counts, cap
  // hits (including outgoing salaries) and payroll before the trade.
  const outASet = new Set(outgoingFromAIds);
  const outBSet = new Set(outgoingFromBIds);
  const rosterAIds = new Set<string>();
  const rosterBIds = new Set<string>();
  let rosterCountA = 0;
  let rosterCountB = 0;
  let payrollBeforeA = 0;
  let payrollBeforeB = 0;
  let outASalary = 0;
  let outBSalary = 0;
  let standardOutA = 0;
  let standardOutB = 0;
  let twoWayCountA = 0;
  let twoWayCountB = 0;
  let twoWayOutA = 0;
  let twoWayOutB = 0;
  for (const p of players) {
    if (p.teamId === teamAId) {
      rosterAIds.add(p.id);
      const standard = !isTwoWayPlayer(p);
      if (standard) rosterCountA += 1;
      else twoWayCountA += 1;
      const hit = getContractCapHit(p.contract);
      payrollBeforeA += hit;
      if (outASet.has(p.id)) {
        outASalary += hit;
        if (standard) standardOutA += 1;
        else twoWayOutA += 1;
      }
    } else if (p.teamId === teamBId) {
      rosterBIds.add(p.id);
      const standard = !isTwoWayPlayer(p);
      if (standard) rosterCountB += 1;
      else twoWayCountB += 1;
      const hit = getContractCapHit(p.contract);
      payrollBeforeB += hit;
      if (outBSet.has(p.id)) {
        outBSalary += hit;
        if (standard) standardOutB += 1;
        else twoWayOutB += 1;
      }
    }
  }
  payrollBeforeA += (teamA?.deadMoney ?? []).reduce((sum, d) => sum + d.annualSalary, 0);
  payrollBeforeB += (teamB?.deadMoney ?? []).reduce((sum, d) => sum + d.annualSalary, 0);

  // Every outgoing player must actually be on the team sending him
  if (
    !outgoingFromAIds.every((id) => rosterAIds.has(id)) ||
    !outgoingFromBIds.every((id) => rosterBIds.has(id))
  ) {
    return 'One or more players are not on the expected roster.';
  }

  // No-trade clauses: a player with one must approve the destination. He
  // compares the receiving team's record and roster strength to his current
  // situation and vetoes clearly worse landing spots.
  const vetoA = ntcVetoedPlayers(teamAId, teamBId, outgoingFromAIds, teams, players);
  const vetoB = ntcVetoedPlayers(teamBId, teamAId, outgoingFromBIds, teams, players);
  if (vetoA.length > 0 || vetoB.length > 0) {
    const veto = [...vetoA, ...vetoB][0];
    return veto.consent.reason;
  }

  // Every outgoing pick must actually be owned by the team sending it
  const picksAIds = new Set<string>();
  const picksBIds = new Set<string>();
  for (const fp of futurePicks) {
    if (fp.ownerTeamId === teamAId) picksAIds.add(fp.id);
    else if (fp.ownerTeamId === teamBId) picksBIds.add(fp.id);
  }
  if (
    !outgoingPicksFromAIds.every((id) => picksAIds.has(id)) ||
    !outgoingPicksFromBIds.every((id) => picksBIds.has(id))
  ) {
    return 'One or more draft picks are not owned by the sending team.';
  }

  // NBA-style pick protections and pick swaps (rules shared with the 3-team
  // validator). Protections: a team's own first-round pick traded in this deal
  // can carry a top-N or lottery protection for 1 to 3 drafts; the protection
  // travels with the pick and its next-year targets must exist, stay owned by
  // the original team and not be committed to another protection. Swaps: a
  // team can give the other team the right to swap a first-round pick it owns
  // with the other team's own first-round pick in the same draft; the granting
  // team keeps its pick.
  const encumbered = encumberedPickKeys(futurePicks);
  const protectionError = validateProtectionRules(
    [
      ...outgoingPicksFromAIds.map((pickId) => ({ pickId, senderId: teamAId })),
      ...outgoingPicksFromBIds.map((pickId) => ({ pickId, senderId: teamBId })),
    ],
    pickProtections,
    futurePicks,
    encumbered,
    pickSwaps
  );
  if (protectionError) return protectionError;
  const swapError = validateSwapRules(
    [teamAId, teamBId],
    [...outgoingPicksFromAIds, ...outgoingPicksFromBIds],
    pickSwaps,
    futurePicks,
    encumbered,
    pickProtections
  );
  if (swapError) return swapError;

  // Roster limits count standard players only (two-way deals are separate).
  const newCountA = rosterCountA - standardOutA + standardOutB;
  const newCountB = rosterCountB - standardOutB + standardOutA;

  // A trade may not push a team past a limit, but it may move a team back toward
  // it (the offseason limit is 20 standard players; the season limit is 15).
  const rosterLimit = isOffseason ? OFFSEASON_MAX_ROSTER_SIZE : MAX_ROSTER_SIZE;
  if (
    (newCountA > rosterLimit && newCountA > rosterCountA) ||
    (newCountB > rosterLimit && newCountB > rosterCountB)
  ) {
    const over = [
      newCountA > rosterLimit && newCountA > rosterCountA ? teamALabel : null,
      newCountB > rosterLimit && newCountB > rosterCountB ? teamBLabel : null,
    ]
      .filter(Boolean)
      .join(' and ');
    return `Trade exceeds max roster size (${rosterLimit}) for ${over}. Two-way players do not count toward the limit.`;
  }
  if (
    !isOffseason &&
    ((newCountA < MIN_ROSTER_SIZE && newCountA < rosterCountA) ||
      (newCountB < MIN_ROSTER_SIZE && newCountB < rosterCountB))
  ) {
    const under = [
      newCountA < MIN_ROSTER_SIZE && newCountA < rosterCountA ? teamALabel : null,
      newCountB < MIN_ROSTER_SIZE && newCountB < rosterCountB ? teamBLabel : null,
    ]
      .filter(Boolean)
      .join(' and ');
    return `Trade leaves ${under} below ${MIN_ROSTER_SIZE} players.`;
  }
  // Two-way deals are separate from the 15-man limit, but each team can carry
  // at most two of them. Like the standard roster limit, a trade can move a
  // team back toward the limit but not push it further past it.
  const newTwoWayA = twoWayCountA - twoWayOutA + twoWayOutB;
  const newTwoWayB = twoWayCountB - twoWayOutB + twoWayOutA;
  if (
    (newTwoWayA > MAX_TWO_WAY_PLAYERS && newTwoWayA > twoWayCountA) ||
    (newTwoWayB > MAX_TWO_WAY_PLAYERS && newTwoWayB > twoWayCountB)
  ) {
    return `Trade exceeds the two-way limit (${MAX_TWO_WAY_PLAYERS} per team).`;
  }

  const payrollAfterA = payrollBeforeA - outASalary + outBSalary;
  const payrollAfterB = payrollBeforeB - outBSalary + outASalary;

  // NBA-style salary matching: cap space absorbs mismatched salary, so the
  // 125% + $100K rule only binds a team whose post-trade payroll lands over
  // the cap. Under-cap teams can take on extra salary outright (real
  // "absorb a contract for assets" trades). Still only enforced when both
  // sides send players — pick-only deals let the pick side absorb salary.
  const bothSidesSendPlayers = outgoingFromAIds.length > 0 && outgoingFromBIds.length > 0;
  const secondApron = secondApronLine(salaryCap);
  if (bothSidesSendPlayers && (outASalary > 0 || outBSalary > 0)) {
    // Second apron: a team over 130% of the cap cannot take back more salary
    // than it sends (no 125% + $100K matching for it).
    if (payrollAfterA > secondApron && outBSalary > outASalary) {
      return `Second apron: ${teamALabel} cannot take back more salary than it sends.`;
    }
    if (payrollAfterB > secondApron && outASalary > outBSalary) {
      return `Second apron: ${teamBLabel} cannot take back more salary than it sends.`;
    }
    if (
      payrollAfterA > salaryCap &&
      outBSalary > outASalary * 1.25 + 100_000
    ) {
      return `Salaries do not match within the 125% + $100K trade rule — ${teamALabel} would be over the cap.`;
    }
    if (
      payrollAfterB > salaryCap &&
      outASalary > outBSalary * 1.25 + 100_000
    ) {
      return `Salaries do not match within the 125% + $100K trade rule — ${teamBLabel} would be over the cap.`;
    }
  }
  // Salary absorption (NBA-style): a team that takes back salary without
  // sending a player (pick-only return) can cover it only with its cap room
  // and/or its traded player exception. There is no other payroll ceiling on
  // trades — a team that sends players back is limited only by the
  // 125% + $100K match above, so over-cap teams can make salary-matched trades
  // and under-cap teams can absorb contracts outright.
  const absorption = (
    teamId: string,
    sentPlayerCount: number,
    incoming: number,
    payrollBefore: number
  ): { ok: boolean; tpeUsed: number } => {
    if (sentPlayerCount > 0 || incoming <= 0) return { ok: true, tpeUsed: 0 };
    const capRoom = Math.max(0, salaryCap - payrollBefore);
    // Second apron teams cannot use a traded player exception.
    const tpe =
      payrollBefore > secondApron
        ? 0
        : (teamById.get(teamId)?.tradeExceptionAmount ?? 0);
    const tpeUsed = Math.min(tpe, Math.max(0, incoming - capRoom));
    return { ok: incoming <= capRoom + tpe, tpeUsed };
  };
  const absorbA = absorption(teamAId, outgoingFromAIds.length, outBSalary, payrollBeforeA);
  const absorbB = absorption(teamBId, outgoingFromBIds.length, outASalary, payrollBeforeB);
  if (!absorbA.ok) {
    return `${teamALabel} cannot absorb the incoming salary — no cap room or trade exception covers it.`;
  }
  if (!absorbB.ok) {
    return `${teamBLabel} cannot absorb the incoming salary — no cap room or trade exception covers it.`;
  }

  const outPickASet = new Set(outgoingPicksFromAIds);
  const outPickBSet = new Set(outgoingPicksFromBIds);
  const hasOutgoingFirst = futurePicks.some(
    (fp) => fp.round === 1 && (outPickASet.has(fp.id) || outPickBSet.has(fp.id))
  );
  if (hasOutgoingFirst) {
    const updatedFuturePicks = futurePicks.map((fp) => {
      if (outPickASet.has(fp.id)) return { ...fp, ownerTeamId: teamBId };
      if (outPickBSet.has(fp.id)) return { ...fp, ownerTeamId: teamAId };
      return fp;
    });

    const stepienA = violatesStepienRule(teamAId, updatedFuturePicks, outgoingPicksFromAIds, futurePicks);
    const stepienB = violatesStepienRule(teamBId, updatedFuturePicks, outgoingPicksFromBIds, futurePicks);
    if (stepienA || stepienB) {
      const who = [stepienA ? teamALabel : null, stepienB ? teamBLabel : null]
        .filter(Boolean)
        .join(' and ');
      return `Stepien Rule: ${who} cannot trade consecutive future 1st-round picks.`;
    }
  }

  return null;
}

export function executeTrade(
  teamAId: string,
  teamBId: string,
  outgoingFromAIds: string[],
  outgoingFromBIds: string[],
  players: Player[],
  teams: Team[],
  futurePicks: FutureDraftPick[] = [],
  outgoingPicksFromAIds: string[] = [],
  outgoingPicksFromBIds: string[] = [],
  currentSeasonYear?: number,
  salaryCap = BASE_SALARY_CAP,
  pickProtections: Record<string, PickProtection> = {},
  pickSwaps: Record<string, string> = {},
  draftMarket?: DraftPickMarket | null,
  lockedPickRightsSeasonYear?: number,
  /** Offseason: teams may trade below the minimum roster size and fill later. */
  isOffseason = false
): ActionResult<{ players: Player[]; teams: Team[]; futurePicks: FutureDraftPick[] }> {
  const validationError = validateTrade(
    teamAId,
    teamBId,
    outgoingFromAIds,
    outgoingFromBIds,
    players,
    teams,
    futurePicks,
    outgoingPicksFromAIds,
    outgoingPicksFromBIds,
    salaryCap,
    pickProtections,
    pickSwaps,
    lockedPickRightsSeasonYear,
    isOffseason
  );
  if (validationError) {
    return { ok: false, error: validationError };
  }

  const outASalary = players
    .filter((p) => outgoingFromAIds.includes(p.id))
    .reduce((s, p) => s + getContractCapHit(p.contract), 0);
  const outBSalary = players
    .filter((p) => outgoingFromBIds.includes(p.id))
    .reduce((s, p) => s + getContractCapHit(p.contract), 0);

  const outPickASet = new Set(outgoingPicksFromAIds);
  const outPickBSet = new Set(outgoingPicksFromBIds);
  const transferPick = (fp: FutureDraftPick, newOwner: string): FutureDraftPick => {
    const protection = pickProtections[fp.id];
    const nextPick: FutureDraftPick = { ...fp, ownerTeamId: newOwner };
    // A pick sent back to its original team loses its old protection (it only
    // applies while another team holds the pick); a new protection is ignored.
    delete nextPick.protection;
    if (protection && newOwner !== fp.originalTeamId) {
      nextPick.protection = { ...protection };
    }
    return nextPick;
  };
  const updatedFuturePicks = futurePicks.map((fp) => {
    const swapHolder = pickSwaps[fp.id];
    if (outPickASet.has(fp.id)) return transferPick(fp, teamBId);
    if (outPickBSet.has(fp.id)) return transferPick(fp, teamAId);
    if (swapHolder) return { ...fp, swap: { holderTeamId: swapHolder } };
    return fp;
  });

  const inferYear =
    currentSeasonYear ??
    (futurePicks.length > 0 ? Math.min(...futurePicks.map((p) => p.seasonYear)) - 1 : 2026);

  // AI trade acceptance, valued from the partner's own perspective (needs,
  // direction, contracts, age/injury risk, pick timing). See
  // evaluateTradeAcceptance — the Trade screen uses the same function, so the
  // verdict banner always matches what executeTrade will do.
  const partnerTeam = teams.find((t) => t.id === teamBId);
  if (partnerTeam && !partnerTeam.ownerUserId) {
    // Attach any new protections to the picks the CPU partner evaluates, so
    // a protected first-round pick counts at its protected (lower) value.
    const picksForAcceptance = futurePicks.map((fp) => {
      const protection = pickProtections[fp.id];
      return protection ? { ...fp, protection: { ...protection } } : fp;
    });
    const acceptanceCtx = buildTradeContext(
      teams,
      players,
      picksForAcceptance,
      inferYear,
      salaryCap,
      draftMarket
    );
    const acceptance = evaluateTradeAcceptance(
      teamBId,
      outgoingFromAIds,
      outgoingPicksFromAIds,
      outgoingFromBIds,
      outgoingPicksFromBIds,
      players,
      teams,
      picksForAcceptance,
      inferYear,
      salaryCap,
      acceptanceCtx,
      pickSwaps
    );
    if (!acceptance.accepted) {
      return {
        ok: false,
        error: `${partnerTeam.city} ${partnerTeam.name} declined: ${
          acceptance.reasons[0] ?? 'offer value is too low'
        }.`,
      };
    }
  }

  const outASet = new Set(outgoingFromAIds);
  const outBSet = new Set(outgoingFromBIds);

  const movedPlayers = players.map((p) => {
    if (outASet.has(p.id)) return { ...p, teamId: teamBId };
    if (outBSet.has(p.id)) return { ...p, teamId: teamAId };
    return p;
  });
  const updatedPlayers = clampTeamRotationMinutes(
    clampTeamRotationMinutes(movedPlayers, teamAId),
    teamBId
  );

  // Traded player exceptions: a team that sends out more salary than it takes
  // back (and receives a player) earns an exception up to the mid-level amount.
  // An absorbing team (no players sent) spends the part of its exception that
  // covers salary above its cap room.
  const tpeCap = midLevelExceptionAmount(salaryCap);
  const tpeFor = (sent: number, received: number, gotPlayer: boolean) =>
    gotPlayer && sent > received ? Math.min(sent - received, tpeCap) : 0;
  const tpeA = tpeFor(outASalary, outBSalary, outgoingFromBIds.length > 0);
  const tpeB = tpeFor(outBSalary, outASalary, outgoingFromAIds.length > 0);
  const tpeUsedBy = (
    payrollBefore: number,
    sentPlayerCount: number,
    incoming: number,
    teamId: string
  ) => {
    if (sentPlayerCount > 0 || incoming <= 0) return 0;
    const capRoom = Math.max(0, salaryCap - payrollBefore);
    // Second apron teams cannot use a traded player exception.
    const tpe =
      payrollBefore > secondApronLine(salaryCap)
        ? 0
        : (teams.find((t) => t.id === teamId)?.tradeExceptionAmount ?? 0);
    return Math.min(tpe, Math.max(0, incoming - capRoom));
  };
  // Payroll before the trade (players have not moved yet in this array).
  const payrollBeforeA = getTeamPayroll(teamAId, players, teams);
  const payrollBeforeB = getTeamPayroll(teamBId, players, teams);
  const tpeUsedA = tpeUsedBy(payrollBeforeA, outgoingFromAIds.length, outBSalary, teamAId);
  const tpeUsedB = tpeUsedBy(payrollBeforeB, outgoingFromBIds.length, outASalary, teamBId);
  const nextTpe = (current: number | undefined, grant: number, used: number) => {
    const remaining = Math.max(0, (current ?? 0) - used);
    return grant > 0 ? Math.max(remaining, grant) : remaining;
  };

  // Ensure both teams still have valid starters
  const updatedTeams = teams.map((t) => {
    if (t.id === teamAId && (tpeA > 0 || tpeUsedA > 0)) {
      t = { ...t, tradeExceptionAmount: nextTpe(t.tradeExceptionAmount, tpeA, tpeUsedA) };
    }
    if (t.id === teamBId && (tpeB > 0 || tpeUsedB > 0)) {
      t = { ...t, tradeExceptionAmount: nextTpe(t.tradeExceptionAmount, tpeB, tpeUsedB) };
    }
    if (t.id !== teamAId && t.id !== teamBId) return t;
    return repairStartingLineup(t, updatedPlayers);
  });

  return {
    ok: true,
    data: {
      players: updatedPlayers,
      teams: sanitizeTradeBlock(updatedTeams, updatedPlayers),
      futurePicks: updatedFuturePicks,
    },
  };
}

/**
 * Most years an extension can add to the player's current contract: the 5-year
 * extension limit or his current career horizon, whichever is smaller, minus
 * the years already on the deal. No fixed age cutoff applies: a 37-year-old
 * who intends to keep playing into his 40s can extend; a player who intends to
 * stop when this deal ends gets 0.
 */
export function getExtensionMaxYearsToAdd(player: Player): number {
  const seasonsLeft = getCareerHorizonYears(player);
  const maxTotalYears = Math.min(MAX_EXTENSION_TOTAL_YEARS, seasonsLeft);
  return Math.max(0, maxTotalYears - player.contract.yearsRemaining);
}

/**
 * Annual salary a player wants for an extension that adds `yearsToAdd` years:
 * the asking price for that length (higher away from his preferred length)
 * with the 5% hometown extension discount, floored at his minimum salary.
 */
export function getExtensionAsk(player: Player, capScale = 1, yearsToAdd?: number): number {
  const pref = getContractLengthPreference(player);
  const added =
    yearsToAdd === undefined
      ? Math.max(1, Math.min(pref.preferredYears, Math.max(1, getExtensionMaxYearsToAdd(player))))
      : Math.max(1, Math.round(yearsToAdd));
  const ask = getContractAsk(player, capScale, added);
  return Math.max(minimumSalaryFor(player), Math.round((ask * 0.95) / 100_000) * 100_000);
}

/** The default extension: his preferred years added, at the discounted asking price. */
export function getExtensionOffer(player: Player, capScale = 1): {
  annualSalary: number;
  yearsToAdd: number;
  newTotalYears: number;
} {
  const pref = getContractLengthPreference(player);
  const maxAdded = getExtensionMaxYearsToAdd(player);
  const yearsToAdd = Math.min(pref.preferredYears, maxAdded);
  const newTotalYears = player.contract.yearsRemaining + yearsToAdd;
  const annualSalary = getExtensionAsk(
    player,
    capScale,
    yearsToAdd > 0 ? yearsToAdd : pref.preferredYears
  );
  return { annualSalary, yearsToAdd, newTotalYears };
}

export interface ExtensionTerms {
  /** Years added to the current contract (1 .. getExtensionMaxYearsToAdd(player)) */
  years: number;
  /** Offered annual salary for the new contract */
  salary: number;
  /** Ask for a no-trade clause (adds the NTC salary premium to the ask) */
  noTrade?: boolean;
}

/**
 * Extends a player's contract on the user's roster (eligible when yearsRemaining <= 2).
 * Pass `terms` to negotiate the added years and salary: the player accepts when
 * the offered salary is at least his extension ask for those years. Without
 * `terms` he signs his preferred extension at the asking price.
 */
export function extendPlayerContract(
  playerId: string,
  teamId: string,
  players: Player[],
  salaryCap: number,
  teams?: Team[],
  terms?: ExtensionTerms
): ActionResult<Player[]> {
  const target = players.find((p) => p.id === playerId && p.teamId === teamId);
  if (!target) {
    return { ok: false, error: 'Player is not on your roster.' };
  }
  if (target.contract.yearsRemaining > 2) {
    return {
      ok: false,
      error: 'Only players with 2 or fewer years remaining are extension-eligible.',
    };
  }
  if (refusesContract(target)) {
    return { ok: false, error: 'He refuses to re-sign because his morale is too low.' };
  }
  const wantsOut = motivationWantsOutReason(target, teams?.find((t) => t.id === teamId));
  if (wantsOut) {
    return { ok: false, error: `He will not re-sign: ${wantsOut}.` };
  }

  const capScale = capScaleFor(salaryCap);
  const maxAdded = getExtensionMaxYearsToAdd(target);
  if (maxAdded <= 0) {
    return {
      ok: false,
      error: 'Player does not plan to play beyond his current contract.',
    };
  }
  const pref = getContractLengthPreference(target);
  const added = terms ? Math.round(terms.years) : Math.min(pref.preferredYears, maxAdded);
  if (!Number.isFinite(added) || added < 1 || added > maxAdded) {
    return {
      ok: false,
      error: `Extensions can add 1 to ${maxAdded} year${maxAdded === 1 ? '' : 's'}.`,
    };
  }
  // A no-trade clause costs the player security, so he asks for a premium.
  const wantsNTC = Boolean(terms?.noTrade);
  const baseAsk = getExtensionAsk(target, capScale, added);
  const requiredSalary = Math.min(
    maxSalaryFor(salaryCap),
    wantsNTC ? ntcAdjustedSalary(baseAsk) : baseAsk
  );
  let annualSalary = requiredSalary;
  if (terms) {
    const offered = Math.round(terms.salary / 100_000) * 100_000;
    if (!Number.isFinite(offered) || offered < minimumSalaryFor(target)) {
      return { ok: false, error: minimumSalaryError(target) };
    }
    if (offered > maxSalaryFor(salaryCap)) {
      return {
        ok: false,
        error: `Offers cannot exceed the maximum salary ($${(maxSalaryFor(salaryCap) / 1_000_000).toFixed(1)}M).`,
      };
    }
    if (offered < requiredSalary) {
      return {
        ok: false,
        error: `Offer rejected. He wants at least $${(requiredSalary / 1_000_000).toFixed(1)}M/yr for ${added} more year${added === 1 ? '' : 's'}.`,
      };
    }
    annualSalary = offered;
  }
  const newTotalYears = target.contract.yearsRemaining + added;
  const newContract = {
    ...buildContract(
      target.age,
      annualSalary,
      newTotalYears,
      target.contract.playerOption,
      Boolean(target.contract.teamOption)
    ),
    ...(wantsNTC ? { noTrade: true } : {}),
    signedThisOffseason: true,
  };
  const currentPayroll = getTeamPayroll(teamId, players, teams);
  const projectedPayroll =
    currentPayroll - getContractCapHit(target.contract) + getContractCapHit(newContract);

  // Bird-rights style extension allows up to 130% of cap (or a minimum salary)
  if (annualSalary > minimumSalaryFor(target) && projectedPayroll > secondApronLine(salaryCap)) {
    return {
      ok: false,
      error: 'Extension exceeds the second apron (130% of salary cap).',
    };
  }

  const updated = players.map((p) =>
    p.id === playerId ? { ...p, contract: newContract } : p
  );

  return { ok: true, data: updated };
}
