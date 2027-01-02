/**
 * Trade valuation, acceptance, counteroffers and CPU trade directions.
 * Split from gmActions.ts; gmActions re-exports every symbol.
 */


import {
  BASE_SALARY_CAP,
  FIRST_APRON_RATIO,
  SECOND_APRON_RATIO,
  TRADE_STAR_OVR,
  capScaleFor,
  estimateFreeAgentSalary,
  getContractCapHit,
  getYearsInLeague
} from './contracts';
import { scoutedRatings } from './prospectScouting';
import {
  DraftPickMarket,
  FranchiseDirection,
  FutureDraftPick,
  OffseasonPhase,
  PickProtection,
  Player,
  Position,
  Team
} from './types';
import { pickStateKey } from './pickStateKey';
import { rolePromiseKept } from './motivation';
import { schemeFitForPlayer } from './teamStyle';

// ---------------------------------------------------------------------------
// Trade valuation & acceptance
// ---------------------------------------------------------------------------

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
 * First draft year the Stepien rule checks. The draft in progress (draft
 * phase) and the draft just finished (free agency) are not future drafts, so
 * their picks do not count for or against the rule.
 */
export function stepienStartYear(
  seasonYear: number,
  offseasonPhase?: OffseasonPhase
): number {
  return offseasonPhase === 'draft' || offseasonPhase === 'freeAgency'
    ? seasonYear + 2
    : seasonYear + 1;
}

/**
 * True when some outcome of the outstanding protections leaves this team with
 * no first-round pick in either year of a consecutive pair. Each protection
 * resolves on its own; picks already promised as rollover targets are handled
 * by the protection that encumbers them, not counted as extra cover.
 */
function canAvoidConsecutivePair(
  teamId: string,
  picks: FutureDraftPick[],
  y1: number,
  y2: number,
  isFutureYear: (seasonYear: number) => boolean
): boolean {
  const encumbered = encumberedPickKeys(picks);
  const inPair = (year: number) => year === y1 || year === y2;
  for (const p of picks) {
    if (p.round !== 1) continue;
    const protection = p.protection;
    const ownProtectedElsewhere =
      p.originalTeamId === teamId && p.ownerTeamId !== teamId && protection !== undefined;
    const acquiredProtected =
      p.ownerTeamId === teamId && p.originalTeamId !== teamId && protection !== undefined;
    if (ownProtectedElsewhere && protection) {
      // This team's own pick, protected and held by another team. If the
      // protection first fails in year k, the team keeps its protected picks
      // before k and its rollover targets after k. If it holds through the
      // last protected year, the team keeps only the protected years.
      const y0 = p.seasonYear;
      const lastYear = Math.min(protection.throughYear, y0 + 2);
      const lastFirstTarget = protection.fallback === 'second' ? lastYear : lastYear + 1;
      let canAvoid = false;
      for (let failYear = y0; failYear <= lastYear + 1; failYear++) {
        let hasFirst = false;
        for (let year = y0; year < failYear; year++) {
          if (isFutureYear(year) && inPair(year)) hasFirst = true;
        }
        for (let year = failYear + 1; year <= lastFirstTarget; year++) {
          if (isFutureYear(year) && inPair(year)) hasFirst = true;
        }
        if (!hasFirst) {
          canAvoid = true;
          break;
        }
      }
      if (!canAvoid) return false;
    } else if (acquiredProtected && protection) {
      // A protected pick from another team: it pays a first in the first year
      // the protection fails, or the final rollover first, or a second-round
      // pick when the protection holds every year.
      const y0 = p.seasonYear;
      const lastYear = Math.min(protection.throughYear, y0 + 2);
      let canAvoid = false;
      for (let year = y0; year <= lastYear; year++) {
        if (!(isFutureYear(year) && inPair(year))) {
          canAvoid = true;
          break;
        }
      }
      if (!canAvoid) {
        if (protection.fallback === 'second') {
          canAvoid = true;
        } else {
          const year = lastYear + 1;
          canAvoid = !(isFutureYear(year) && inPair(year));
        }
      }
      if (!canAvoid) return false;
    } else if (p.ownerTeamId === teamId && isFutureYear(p.seasonYear)) {
      const isCover =
        (p.originalTeamId === teamId || protection === undefined) &&
        !encumbered.has(pickKey(p.seasonYear, p.round, p.originalTeamId));
      if (isCover && inPair(p.seasonYear)) return false;
    }
  }
  return true;
}

/**
 * Stepien-style check: a team cannot trade away its first-round picks in
 * consecutive future draft years (unless it still owns another 1st in at least one of those years).
 * `startYear` is the first draft year that counts as a future draft (see `stepienStartYear`).
 * Only gaps this trade causes are blocked: a gap that already existed (for
 * example from an old protection rollover) does not block an unrelated trade.
 */
export function violatesStepienRule(
  teamId: string,
  postTradePicks: FutureDraftPick[],
  outgoingPickIds: string[],
  allPicks: FutureDraftPick[],
  startYear?: number
): boolean {
  const isFutureYear = (seasonYear: number) => startYear === undefined || seasonYear >= startYear;
  const outgoingFirsts = allPicks.filter(
    (p) => outgoingPickIds.includes(p.id) && p.round === 1 && isFutureYear(p.seasonYear)
  );
  if (outgoingFirsts.length === 0) return false;

  const futureYears = Array.from(
    new Set(postTradePicks.filter((p) => isFutureYear(p.seasonYear)).map((p) => p.seasonYear))
  ).sort((a, b) => a - b);
  for (let i = 0; i < futureYears.length - 1; i++) {
    const y1 = futureYears[i];
    const y2 = futureYears[i + 1];
    if (
      canAvoidConsecutivePair(teamId, postTradePicks, y1, y2, isFutureYear) &&
      !canAvoidConsecutivePair(teamId, allPicks, y1, y2, isFutureYear)
    ) {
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
