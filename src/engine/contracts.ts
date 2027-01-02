/**
 * Cap, contract, salary and retirement rules. Split from gmActions.ts;
 * gmActions re-exports every symbol so existing imports keep working.
 */

import { DeadMoneyEntry, Player, PlayerContract, Team } from './types';
import { moraleAskFactor, refusesContract } from './morale';
import { getMotivation, motivationAskFactor } from './motivation';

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
/** Yearly raise applied to normal contracts that are not on a fixed schedule. */
export const CONTRACT_ESCALATOR_RATE = 1.03;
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
 * Adds over-36 cap terms when the rule applies: deals of 4+ seasons that
 * include a season at age 37 or older charge the late-season salary up front,
 * split evenly across the earlier seasons; late seasons then carry no cap hit.
 * The player still earns his full salary.
 */
function applyOver36(
  base: PlayerContract,
  playerAge: number,
  totalSalary: number,
  yearsRemaining: number
): PlayerContract {
  if (yearsRemaining < OVER_36_MIN_YEARS || totalSalary <= 0) return base;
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
        capHit: Math.round(totalSalary),
        zeroYears: yearsRemaining - 1,
      },
    };
  }
  return {
    ...base,
    over36: {
      capHit: Math.round(totalSalary / chargedSeasons),
      zeroYears,
    },
  };
}

/**
 * Builds a contract and, when the over-36 rule applies, its cap-hit terms.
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
  return applyOver36(base, playerAge, annualSalary * yearsRemaining, yearsRemaining);
}

/**
 * Builds a contract with a set salary for each season (index 0 = current
 * season). Used by extensions so the current deal keeps its price and the new
 * salary starts after it.
 */
export function buildContractFromSchedule(
  playerAge: number,
  salaryByYear: number[],
  playerOption = false,
  teamOption = false
): PlayerContract {
  const salaries = salaryByYear.map((s) => Math.max(0, Math.round(s)));
  const yearsRemaining = salaries.length;
  const base: PlayerContract = {
    annualSalary: salaries[0] ?? 0,
    yearsRemaining,
    playerOption: teamOption ? false : playerOption,
    ...(yearsRemaining > 1 ? { salaryByYear: salaries } : {}),
  };
  if (teamOption) base.teamOption = true;
  return applyOver36(
    base,
    playerAge,
    salaries.reduce((sum, s) => sum + s, 0),
    yearsRemaining
  );
}

/** Cap hit a contract carries in the current season (over-36 aware). */
export function getContractCapHit(contract: PlayerContract): number {
  if (!contract.over36) return contract.annualSalary;
  return contract.yearsRemaining > contract.over36.zeroYears ? contract.over36.capHit : 0;
}

const escalateSalary = (amount: number) =>
  Math.round((amount * CONTRACT_ESCALATOR_RATE) / 10_000) * 10_000;

/**
 * Season-end contract step (beginOffseason): removes one year and moves a
 * per-year salary schedule forward. Normal deals keep their current salary
 * here; the start-of-season step applies their escalator.
 */
export function advanceContractAtSeasonEnd(contract: PlayerContract): PlayerContract {
  const yearsRemaining = Math.max(0, contract.yearsRemaining - 1);
  if (yearsRemaining <= 0) {
    const { salaryByYear: _schedule, ...rest } = contract;
    return { ...rest, yearsRemaining: 0 };
  }
  if (contract.salaryByYear && contract.salaryByYear.length > 1) {
    const salaryByYear = contract.salaryByYear.slice(1);
    return {
      ...contract,
      annualSalary: salaryByYear[0] ?? contract.annualSalary,
      yearsRemaining,
      salaryByYear,
    };
  }
  const { salaryByYear: _schedule, ...rest } = contract;
  return { ...rest, yearsRemaining };
}

/**
 * Start-of-season contract step: a per-year salary schedule keeps its exact
 * amounts (the new-deal flag is cleared), while normal deals keep the 3%
 * escalator, the new-deal skip and the minimum-salary floor.
 */
export function startSeasonContract(
  contract: PlayerContract,
  minimumSalary: number
): PlayerContract {
  const { signedThisOffseason, ...stripped } = contract;
  if (stripped.salaryByYear && stripped.salaryByYear.length > 0) {
    let annualSalary = stripped.salaryByYear[0] ?? stripped.annualSalary;
    let salaryByYear = stripped.salaryByYear;
    if (minimumSalary > 0 && !stripped.twoWay && annualSalary < minimumSalary) {
      annualSalary = minimumSalary;
      salaryByYear = [minimumSalary, ...salaryByYear.slice(1)];
    }
    return { ...stripped, annualSalary, salaryByYear };
  }
  let next: PlayerContract;
  if (signedThisOffseason) {
    // Deals signed after the last season ended play at the agreed salary once.
    next = { ...stripped };
  } else if (stripped.annualSalary > MIN_VETERAN_SALARY) {
    next = {
      ...stripped,
      annualSalary: escalateSalary(stripped.annualSalary),
      ...(stripped.over36
        ? { over36: { ...stripped.over36, capHit: escalateSalary(stripped.over36.capHit) } }
        : {}),
    };
  } else {
    // Minimum deals stay flat.
    next = { ...stripped };
  }
  if (minimumSalary > 0 && !next.twoWay && next.annualSalary < minimumSalary) {
    next = { ...next, annualSalary: minimumSalary };
  }
  return next;
}

/**
 * One full league-year rollover for a contract (mirrors beginOffseason plus
 * startNextSeason). Used by the future-finances projection.
 */
export function rolloverContractToNextSeason(
  contract: PlayerContract,
  minimumSalary: number
): PlayerContract {
  const ended = advanceContractAtSeasonEnd(contract);
  if (ended.yearsRemaining <= 0) return ended;
  return startSeasonContract(ended, minimumSalary);
}

/** One league-year rollover for a dead-money entry (mirrors offseason). */
export function advanceDeadMoneyEntry(entry: DeadMoneyEntry): DeadMoneyEntry {
  const yearsRemaining = Math.max(0, entry.yearsRemaining - 1);
  if (yearsRemaining <= 0) {
    const { salaryByYear: _schedule, ...rest } = entry;
    return { ...rest, yearsRemaining: 0 };
  }
  if (entry.salaryByYear && entry.salaryByYear.length > 1) {
    const salaryByYear = entry.salaryByYear.slice(1);
    return {
      ...entry,
      annualSalary: salaryByYear[0] ?? entry.annualSalary,
      yearsRemaining,
      salaryByYear,
    };
  }
  const { salaryByYear: _schedule, ...rest } = entry;
  return { ...rest, yearsRemaining };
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

/** A star is a top-of-the-league player; the AI needs a premium to move one. */
export const TRADE_STAR_OVR = 86;
