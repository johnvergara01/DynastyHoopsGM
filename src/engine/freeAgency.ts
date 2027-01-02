import { isHumanTeam } from './teamControl';
import { projectedPayroll } from './cpuAI';
import { schemeFitForPlayer } from './teamStyle';
import {
  ActionResult,
  acceptsContractOffer,
  buildContract,
  capScaleFor,
  firstYearCapHit,
  getAcceptableSalary,
  getContractAsk,
  getContractCapHit,
  getContractLengthPreference,
  getSalaryFloor,
  isBlockedFromTeam,
  maxSalaryFor,
  MAX_ROSTER_SIZE,
  OFFSEASON_MAX_ROSTER_SIZE,
  midLevelExceptionAmount,
  minimumSalaryError,
  minimumSalaryFor,
  secondApronLine,
  signFreeAgent,
} from './gmActions';
import {
  MAX_TWO_WAY_PLAYERS,
  isTwoWayEligible,
  twoWaySalaryFor,
} from './twoWay';
import {
  getMorale,
  MORALE_BASELINE,
  MORALE_DAILY_STEP,
  MORALE_MAX,
  MORALE_MIN,
  refusesContract,
} from './morale';
import { getMotivation } from './motivation';
import { isTwoWayPlayer } from './twoWayRules';
import { addRotationMinutes } from './rotation';
import { cpuWantsNoTradeClause, ntcAdjustedSalary, NTC_SALARY_PREMIUM } from './noTradeClause';
import { FreeAgentOffer, LeagueSnapshot, OffseasonState, Player, Team } from './types';

/** Days of offseason free agency (about two weeks on the league calendar). */
export const FREE_AGENCY_DAYS = 14;
const AI_ROSTER_TARGET = 14;
/** Free agents at or above this rating can draw a rival offer during the offseason. */
const RIVAL_INTEREST_OVR = 73;
/** Free-agency signing news only covers players at or above this overall. */
const FA_SIGNING_NEWS_MIN_OVR = 83;

const shuffle = <T>(arr: T[]): T[] => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/** Deterministic 0..1 hash, so rival interest never changes between renders or retries. */
function hash01(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10_000) / 10_000;
}

const faValue = (p: Player): number =>
  p.ratings.overall + (p.age <= 24 ? Math.max(0, p.ratings.potential - p.ratings.overall) * 0.3 : 0);

/** Bounded preferences can offset a small salary difference between viable bids. */
export function freeAgentTeamPreference(player: Player, team: Team, players: Player[], years: number): number {
  const roster = players.filter((p) => p.teamId === team.id && !isTwoWayPlayer(p));
  const peers = roster.filter((p) => p.position === player.position || p.secondaryPosition === player.position);
  const ahead = peers.filter((p) => p.ratings.overall >= player.ratings.overall).length;
  const role = Math.max(-1, Math.min(1, 0.8 - ahead * 0.55));
  const direction = team.franchisePlan?.direction;
  const contention = direction === 'contending' ? 1 : direction === 'rebuilding' ? -1 : 0;
  const ageWeight = Math.max(-1, Math.min(1, (player.age - 26) / 7));
  const continuity = player.lastTeamId === team.id ? 1 : 0;
  const security = Math.min(1, Math.max(0, (years - 1) / 3));
  // Motivation weights the fit: winning-first players care about contention,
  // stats-first players about their role, loyal players about staying, and
  // security-minded players about guaranteed years. Money-first players care
  // mostly about the salary itself, so fit matters less to them.
  const motivation = getMotivation(player);
  const contentionTerm =
    motivation === 'winning' ? contention * 0.05 : contention * ageWeight * 0.025;
  const roleWeight = motivation === 'stats' ? 0.055 : 0.025;
  const continuityWeight = motivation === 'loyalty' ? 0.06 : 0.025;
  const securityWeight = motivation === 'security' ? 0.04 : 0.01;
  const fitScale = motivation === 'money' ? 0.4 : 1;
  const bound = motivation ? 0.1 : 0.06;
  const scheme = schemeFitForPlayer(player, team.strategy);
  const fit =
    role * roleWeight + contentionTerm + continuity * continuityWeight + security * securityWeight - 0.005 +
    (scheme - 1) * 0.25;
  return Math.max(-bound, Math.min(bound, fit * fitScale));
}

export interface RivalOffer {
  teamId: string;
  salary: number;
  years: number;
}

/** True when a multi-year offer would cross the second apron in a later season. */
function futureCapStrain(
  team: Team,
  players: Player[],
  salary: number,
  years: number,
  cap: number,
  minSalary: number
): boolean {
  if (years <= 1 || salary <= minSalary) return false;
  for (let year = 1; year < Math.min(years, 4); year++) {
    const base = projectedPayroll(team, players, year);
    const apron = secondApronLine(cap * Math.pow(1.03, year));
    if (base <= apron && base + salary > apron) return true;
  }
  return false;
}

/**
 * Best rival offer a CPU team would make for a free agent during the offseason
 * free-agency phase. Deterministic for a given snapshot/day: the UI shows it and
 * the next simulated free-agency day resolves pending user offers against it.
 * Returns null when no team is bidding (or outside the offseason FA phase).
 */
export interface RivalOfferContext {
  rosterCountByTeam: Map<string, number>;
  payrollByTeam: Map<string, number>;
  rosterByTeam: Map<string, Player[]>;
}

/**
 * Builds the roster-count and payroll maps bestRivalOffer needs. A caller that
 * checks several free agents against one unchanged snapshot can build this once
 * and pass it to every call (the context must match the snapshot's players/teams).
 */
export function buildRivalOfferContext(
  players: Player[],
  teams: Team[]
): RivalOfferContext {
  const rosterCountByTeam = new Map<string, number>();
  const payrollByTeam = new Map<string, number>();
  const rosterByTeam = new Map<string, Player[]>();
  for (const p of players) {
    if (!p.teamId) continue;
    const roster = rosterByTeam.get(p.teamId) ?? [];
    roster.push(p);
    rosterByTeam.set(p.teamId, roster);
    // Roster counts cover standard players only (two-way deals do not count).
    if (!isTwoWayPlayer(p)) {
      rosterCountByTeam.set(p.teamId, (rosterCountByTeam.get(p.teamId) ?? 0) + 1);
    }
    payrollByTeam.set(p.teamId, (payrollByTeam.get(p.teamId) ?? 0) + getContractCapHit(p.contract));
  }
  for (const t of teams) {
    const dead = (t.deadMoney ?? []).reduce((sum, d) => sum + d.annualSalary, 0);
    if (dead > 0) payrollByTeam.set(t.id, (payrollByTeam.get(t.id) ?? 0) + dead);
  }
  return { rosterCountByTeam, payrollByTeam, rosterByTeam };
}

export function bestRivalOffer(
  snapshot: LeagueSnapshot,
  playerId: string,
  context?: RivalOfferContext
): RivalOffer | null {
  const off = snapshot.offseason;
  if (!off || off.phase !== 'freeAgency') return null;
  const player = snapshot.players.find((p) => p.id === playerId);
  if (!player || player.teamId !== null || player.onWaivers) return null;
  // A player who is too unhappy refuses every offer, rival offers included.
  if (refusesContract(player)) return null;
  if (player.ratings.overall < RIVAL_INTEREST_OVR) return null;

  const cap = snapshot.league.salaryCap;
  const capScale = capScaleFor(cap);
  const mle = midLevelExceptionAmount(cap);
  const pref = getContractLengthPreference(player);
  const rollKey = `${playerId}:${off.seasonYear}:${off.freeAgencyDay}`;
  const minSalary = minimumSalaryFor(player);
  const maxSalary = maxSalaryFor(cap);
  const askByYears = new Map<number, number>();
  const askForYears = (years: number): number => {
    let ask = askByYears.get(years);
    if (ask === undefined) {
      ask = getContractAsk(player, capScale, years);
      askByYears.set(years, ask);
    }
    return ask;
  };

  // Roster count + payroll are the same for every team; build them once per call
  // (or reuse maps built by the caller for several free agents on one snapshot).
  const { rosterCountByTeam, payrollByTeam, rosterByTeam } =
    context ?? buildRivalOfferContext(snapshot.players, snapshot.teams);

  let best: RivalOffer | null = null;
  let bestScore = -Infinity;
  for (const team of snapshot.teams) {
    if (isHumanTeam(team, snapshot.userTeamId)) continue;
    if (isBlockedFromTeam(player, team.id, off.seasonYear)) continue;
    const rosterCount = rosterCountByTeam.get(team.id) ?? 0;
    if (rosterCount >= OFFSEASON_MAX_ROSTER_SIZE) continue;
    // Teams with an open rotation spot chase harder than teams with a full roster.
    const interestChance = rosterCount < AI_ROSTER_TARGET ? 0.55 : 0.2;
    if (hash01(`${rollKey}:${team.id}`) >= interestChance) continue;

    const payroll = payrollByTeam.get(team.id) ?? 0;
    // CPU teams sometimes offer fewer years than the player prefers (a prove-it
    // deal); older players get short deals so the cap sheet stays flexible.
    const teamKey = `${rollKey}:${team.id}`;
    let years =
      pref.preferredYears > 1 && hash01(`${teamKey}:years`) < 0.3
        ? pref.preferredYears - 1
        : pref.preferredYears;
    if (player.age <= 25 && pref.preferredYears < 3) years = pref.preferredYears + 1;
    if (player.age >= 33) years = 1;
    else if (player.age >= 30) years = Math.min(years, 2);
    const ask = askForYears(years);
    // Minimum deals stay at the player's minimum; everyone else bids 5-15% over the ask.
    const premium = 1.05 + 0.1 * hash01(`${teamKey}:bid`);
    const rawSalary =
      ask <= minSalary ? ask : Math.round((ask * premium) / 100_000) * 100_000;
    const salary = Math.min(rawSalary, maxSalary);
    // True cap room only (or a minimum deal) — over-cap signings must use an exception.
    const charge = firstYearCapHit(player.age, salary, years);
    if (futureCapStrain(team, snapshot.players, salary, years, cap, minSalary)) continue;
    const overSecondApron = payroll > secondApronLine(cap);
    const fitsCap = charge <= minSalary || payroll + charge <= cap;
    // Second apron teams cannot use the MLE or a TPE.
    const usesTpe =
      !fitsCap && !overSecondApron && (team.tradeExceptionAmount ?? 0) >= charge;
    const usesMle =
      !fitsCap && !usesTpe && !overSecondApron && !team.usedMidLevelException && charge <= mle;
    if (!fitsCap && !usesTpe && !usesMle) continue;

    const score = salary * (1 + freeAgentTeamPreference(player, team, rosterByTeam.get(team.id) ?? [], years));
    if (score > bestScore) {
      bestScore = score;
      best = { teamId: team.id, salary, years };
    }
  }
  return best;
}

/**
 * Submits (or replaces) the user's offer for a free agent during offseason free
 * agency. The player does not sign at once: pending offers are resolved when the
 * next free-agency day is simulated, against the rival offers for that day.
 */
export function submitFreeAgentOffer(
  snapshot: LeagueSnapshot,
  playerId: string,
  salary: number,
  years: number,
  options?: { noTrade?: boolean }
): ActionResult<LeagueSnapshot> {
  if (!Number.isFinite(salary) || !Number.isFinite(years)) {
    return { ok: false, error: 'Enter a valid salary and contract length.' };
  }
  const off = snapshot.offseason;
  if (!off) {
    return { ok: false, error: 'The offseason has not started.' };
  }
  if (off.phase !== 'freeAgency') {
    return { ok: false, error: 'Free-agent offers open after the draft.' };
  }
  if (off.freeAgencyDay >= off.freeAgencyDays) {
    return { ok: false, error: 'Free agency is over.' };
  }
  const player = snapshot.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, error: 'Player not found.' };
  if (player.teamId !== null) {
    return { ok: false, error: 'Player is already on a roster.' };
  }
  if (player.onWaivers) {
    return { ok: false, error: 'Player is on waivers and cannot be signed yet.' };
  }
  if (refusesContract(player)) {
    return { ok: false, error: 'He refuses to sign because his morale is too low.' };
  }

  const cap = snapshot.league.salaryCap;
  const offerYears = Math.max(1, Math.min(4, Math.round(years)));
  const offerSalary = Math.round(salary / 100_000) * 100_000;
  if (offerSalary < minimumSalaryFor(player)) {
    return { ok: false, error: minimumSalaryError(player) };
  }
  if (offerSalary > maxSalaryFor(cap)) {
    return {
      ok: false,
      error: `Offers cannot exceed the maximum salary ($${(maxSalaryFor(cap) / 1_000_000).toFixed(1)}M).`,
    };
  }
  // Length and salary are up to the player: any 1-4 year deal at or above his
  // minimum salary can be offered, and the player decides on the next day.

  // Reject offers the user could not legally sign right now (roster size, cap
  // room, TPE, MLE) so a pending offer never fails silently on resolution.
  const direct = signFreeAgent(
    playerId,
    snapshot.userTeamId,
    snapshot.players,
    snapshot.teams,
    cap,
    offerYears,
    false,
    offerSalary,
    snapshot.league.seasonYear,
    false,
    true
  );
  if (!direct.ok) {
    const withMle = signFreeAgent(
      playerId,
      snapshot.userTeamId,
      snapshot.players,
      snapshot.teams,
      cap,
      offerYears,
      true,
      offerSalary,
      snapshot.league.seasonYear,
      false,
      true
    );
    if (!withMle.ok) return { ok: false, error: withMle.error ?? direct.error };
  }

  const teamId = snapshot.userTeamId;
  const shared = snapshot.teams.some((t) => Boolean(t.ownerUserId));
  const rest = (off.userOffers ?? []).filter((o) => o.playerId !== playerId || (o.teamId ?? teamId) !== teamId);
  const offer: FreeAgentOffer = {
    playerId,
    salary: offerSalary,
    years: offerYears,
    ...(options?.noTrade ? { noTrade: true } : {}),
    ...(shared ? { teamId } : {}),
  };
  return {
    ok: true,
    data: { ...snapshot, offseason: { ...off, userOffers: [...rest, offer] } },
  };
}

/**
 * Negotiates a free-agent contract. In the offseason free-agency phase this
 * stores a pending offer (see submitFreeAgentOffer). In the regular season the
 * player answers at once: he signs if the salary meets his ask for that length
 * (plus the no-trade premium when requested); otherwise the offer is rejected.
 */
export function negotiateFreeAgentContract(
  snapshot: LeagueSnapshot,
  playerId: string,
  salary: number,
  years: number,
  options?: { noTrade?: boolean }
): ActionResult<LeagueSnapshot> {
  if (!Number.isFinite(salary) || !Number.isFinite(years)) {
    return { ok: false, error: 'Enter a valid salary and contract length.' };
  }
  if (snapshot.offseason) {
    return submitFreeAgentOffer(snapshot, playerId, salary, years, options);
  }
  const player = snapshot.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, error: 'Player not found.' };
  if (player.teamId !== null) {
    return { ok: false, error: 'Player is already on a roster.' };
  }
  if (player.onWaivers) {
    return { ok: false, error: 'Player is on waivers and cannot be signed yet.' };
  }
  if (refusesContract(player)) {
    return { ok: false, error: 'He refuses to sign because his morale is too low.' };
  }

  const cap = snapshot.league.salaryCap;
  const offerYears = Math.max(1, Math.min(4, Math.round(years)));
  const offerSalary = Math.round(salary / 100_000) * 100_000;
  if (offerSalary < minimumSalaryFor(player)) {
    return { ok: false, error: minimumSalaryError(player) };
  }
  if (offerSalary > maxSalaryFor(cap)) {
    return {
      ok: false,
      error: `Offers cannot exceed the maximum salary ($${(maxSalaryFor(cap) / 1_000_000).toFixed(1)}M).`,
    };
  }
  const capScale = capScaleFor(cap);
  const ask = getAcceptableSalary(player, capScale, offerYears, 0);
  const wantsNtc = Boolean(options?.noTrade);
  const required = Math.min(maxSalaryFor(cap), wantsNtc ? ntcAdjustedSalary(ask) : ask);
  if (offerSalary < required) {
    return {
      ok: false,
      error: `Offer rejected. He wants at least $${(required / 1_000_000).toFixed(1)}M/yr for ${offerYears} year${offerYears === 1 ? '' : 's'}${wantsNtc ? ' with a no-trade clause' : ''}.`,
    };
  }

  let result = signFreeAgent(
    playerId,
    snapshot.userTeamId,
    snapshot.players,
    snapshot.teams,
    cap,
    offerYears,
    false,
    offerSalary,
    snapshot.league.seasonYear,
    wantsNtc,
    false
  );
  if (!result.ok) {
    const retry = signFreeAgent(
      playerId,
      snapshot.userTeamId,
      snapshot.players,
      snapshot.teams,
      cap,
      offerYears,
      true,
      offerSalary,
      snapshot.league.seasonYear,
      wantsNtc,
      false
    );
    if (!retry.ok) return { ok: false, error: retry.error ?? result.error };
    result = retry;
  }
  if (!result.ok || !result.data) {
    return { ok: false, error: result.error ?? 'Could not sign the player.' };
  }
  return {
    ok: true,
    data: {
      ...snapshot,
      players: result.data.players,
      teams: result.data.teams,
    },
  };
}

/** Withdraws the user's pending offer for a free agent. */
export function withdrawFreeAgentOffer(snapshot: LeagueSnapshot, playerId: string): LeagueSnapshot {
  const off = snapshot.offseason;
  const isOwn = (o: FreeAgentOffer) => o.playerId === playerId && (o.teamId ?? snapshot.userTeamId) === snapshot.userTeamId;
  if (!off || !off.userOffers?.some(isOwn)) return snapshot;
  return { ...snapshot, offseason: { ...off, userOffers: off.userOffers.filter((o) => !isOwn(o)) } };
}

/** Moves free agents' morale toward the baseline by at most one daily step. */
function driftFreeAgentMorale(players: Player[]): Player[] {
  let changed = false;
  const next = players.map((p) => {
    if (p.teamId !== null) return p;
    const current = getMorale(p);
    if (current === MORALE_BASELINE) return p;
    const step = Math.max(
      -MORALE_DAILY_STEP,
      Math.min(MORALE_DAILY_STEP, MORALE_BASELINE - current)
    );
    const morale = Math.max(MORALE_MIN, Math.min(MORALE_MAX, Math.round(current + step)));
    if (p.morale === undefined && morale === MORALE_BASELINE) return p;
    changed = true;
    return { ...p, morale };
  });
  return changed ? next : players;
}

/**
 * One day of free agency. First the user's pending offers are resolved: each
 * player picks the higher of the user's offer and the best rival offer for the
 * day (the one the offseason screen shows), then signs under the normal cap
 * rules. Then each CPU team may sign the best free agent it can pay for, using
 * cap room, the traded-player exception, or the mid-level exception.
 */
export function simulateFreeAgencyDay(snapshot: LeagueSnapshot): LeagueSnapshot {
  const off = snapshot.offseason;
  if (!off || off.phase !== 'freeAgency') return snapshot;
  if (off.freeAgencyDay >= off.freeAgencyDays) return snapshot;

  // Free agents drift back toward baseline morale each day, so a low-morale
  // player who refuses offers can recover during free agency.
  let players = driftFreeAgentMorale([...snapshot.players]);
  let teams = [...snapshot.teams];
  const news = [...off.news];
  const day = off.freeAgencyDay + 1;
  const cap = snapshot.league.salaryCap;
  const capScale = capScaleFor(cap);
  const floor = getSalaryFloor(cap);
  const mle = midLevelExceptionAmount(cap);
  const userTeamId = snapshot.userTeamId;
  // In shared leagues the news feed is read by every GM, so name the team
  // instead of writing "you" for another GM's offer. Single-player leagues
  // also store an ownerUserId for the local GM, so gate on the league mode.
  const sharedLeague =
    snapshot.league.multiplayer !== false && teams.some((t) => Boolean(t.ownerUserId));
  // Rival-offer lookup maps are reused across user offers until a signing
  // changes the player pool or team state.
  let rivalOfferContext: RivalOfferContext | null = null;
  const rivalContext = () => {
    if (!rivalOfferContext) rivalOfferContext = buildRivalOfferContext(players, teams);
    return rivalOfferContext;
  };

  // 1. Resolve the user's pending offers. Each player considers every offer on
  // the table (the user's and the best rival offer for the day), accepts or
  // rejects each one, and signs with the highest offer he would accept.
  // A no-trade clause costs the team ~8%: the player only grants it when the
  // offer clears his normal ask scaled up by the premium.
  const acceptanceSalary = (offer: FreeAgentOffer) =>
    offer.noTrade ? offer.salary / NTC_SALARY_PREMIUM : offer.salary;
  const offerScore = (offer: FreeAgentOffer) => {
    const player = players.find((p) => p.id === offer.playerId);
    const team = teams.find((t) => t.id === (offer.teamId ?? userTeamId));
    if (!player || !team || !acceptsContractOffer(player, acceptanceSalary(offer), offer.years, capScale, off.freeAgencyDay)) return -Infinity;
    return offer.salary * (1 + freeAgentTeamPreference(player, team, players, offer.years));
  };
  const orderedOffers = [...(off.userOffers ?? [])].sort((a, b) =>
    offerScore(b) - offerScore(a) || (a.teamId ?? userTeamId).localeCompare(b.teamId ?? userTeamId)
  );
  for (const offer of orderedOffers) {
    const offerTeamId = offer.teamId ?? userTeamId;
    const player = players.find((p) => p.id === offer.playerId);
    if (!player || player.teamId !== null || player.onWaivers) continue;
    const name = `${player.firstName} ${player.lastName}`;
    if (refusesContract(player)) {
      news.unshift(`FA Day ${day} - ${name} refuses to sign: his morale is too low`);
      continue;
    }
    const pref = getContractLengthPreference(player);
    const demand = getAcceptableSalary(player, capScale, pref.preferredYears, off.freeAgencyDay);
    const userTerms = `${offer.years}y, $${(offer.salary / 1e6).toFixed(1)}M`;
    const rival = bestRivalOffer({ ...snapshot, players, teams }, player.id, rivalContext());
    const userAccepted = acceptsContractOffer(
      player,
      acceptanceSalary(offer),
      offer.years,
      capScale,
      off.freeAgencyDay
    );
    const rivalAccepted =
      rival !== null &&
      acceptsContractOffer(player, rival.salary, rival.years, capScale, off.freeAgencyDay);
    const userTeam = teams.find((t) => t.id === offerTeamId);
    const teamTag = userTeam?.abbreviation ?? offerTeamId;
    const rivalClub = rival && teams.find((t) => t.id === rival.teamId);
    const userScore = offer.salary * (1 + (userTeam ? freeAgentTeamPreference(player, userTeam, players, offer.years) : 0));
    const rivalScore = rival ? rival.salary * (1 + (rivalClub ? freeAgentTeamPreference(player, rivalClub, players, rival.years) : 0)) : 0;
    const userPreferred = userAccepted && (!rival || !rivalAccepted || userScore >= rivalScore);
    let userSignError: string | undefined;

    if (userPreferred) {
      let result = signFreeAgent(
        player.id,
        offerTeamId,
        players,
        teams,
        cap,
        offer.years,
        false,
        offer.salary,
        snapshot.league.seasonYear,
        Boolean(offer.noTrade),
        true
      );
      let usedMle = false;
      if (!result.ok) {
        const retry = signFreeAgent(
          player.id,
          offerTeamId,
          players,
          teams,
          cap,
          offer.years,
          true,
          offer.salary,
          snapshot.league.seasonYear,
          Boolean(offer.noTrade),
          true
        );
        if (retry.ok) {
          result = retry;
          usedMle = true;
        } else {
          result = { ok: false, error: retry.error ?? result.error };
        }
      }
      if (result.ok && result.data) {
        players = result.data.players;
        teams = result.data.teams;
        rivalOfferContext = null;
        if (player.ratings.overall >= FA_SIGNING_NEWS_MIN_OVR) {
          news.unshift(
            sharedLeague
              ? `FA Day ${day} - ${teamTag} signs ${name} (${player.position}, ${player.ratings.overall} OVR)${usedMle ? ' (MLE)' : ''}: ${offer.years}y, $${(offer.salary / 1e6).toFixed(1)}M`
              : `FA Day ${day} - You sign ${name} (${player.position}, ${player.ratings.overall} OVR)${usedMle ? ' (MLE)' : ''}: ${offer.years}y, $${(offer.salary / 1e6).toFixed(1)}M`
          );
        }
        continue;
      }
      userSignError = result.error ?? 'not possible';
      if (!rival || !rivalAccepted) {
        news.unshift(
          sharedLeague
            ? `FA Day ${day} - ${teamTag}'s offer for ${name} fell through: ${userSignError} (offer: ${userTerms})`
            : `FA Day ${day} - Your offer for ${name} fell through: ${userSignError} (your offer: ${userTerms})`
        );
        continue;
      }
      // The user's offer no longer fits (for example, the roster filled up) —
      // let the rival bid take him.
    }

    const rivalTeam =
      rival && rivalAccepted ? teams.find((t) => t.id === rival.teamId) : undefined;
    if (rival && rivalTeam) {
      let rosterCount = 0;
      let teamPayroll = 0;
      for (const p of players) {
        if (p.teamId !== rivalTeam.id) continue;
        if (!isTwoWayPlayer(p)) rosterCount += 1;
        teamPayroll += getContractCapHit(p.contract);
      }
      teamPayroll += (rivalTeam.deadMoney ?? []).reduce(
        (sum, d) => sum + d.annualSalary,
        0
      );
      const sal = rival.salary;
      const charge = firstYearCapHit(player.age, sal, rival.years);
      const overSecondApron = teamPayroll > secondApronLine(cap);
      const fitsCap = charge <= minimumSalaryFor(player) || teamPayroll + charge <= cap;
      let usedException: 'tpe' | 'mle' | null = null;
      if (!fitsCap && !overSecondApron) {
        if ((rivalTeam.tradeExceptionAmount ?? 0) >= charge) usedException = 'tpe';
        else if (!rivalTeam.usedMidLevelException && charge <= mle) usedException = 'mle';
      }
      if (rosterCount >= OFFSEASON_MAX_ROSTER_SIZE || (!fitsCap && !usedException)) {
        news.unshift(`FA Day ${day} - ${name} stays a free agent`);
        continue;
      }

      const rivalContract = buildContract(player.age, sal, rival.years);
      const rivalNtc = cpuWantsNoTradeClause(
        player,
        rivalContract,
        cap,
        snapshot.league.seasonYear
      );
      const rivalSigningMinutes = addRotationMinutes(players, rivalTeam.id, 8);
      players = players.map((p) =>
        p.id === player.id
          ? {
              ...p,
              teamId: rivalTeam.id,
              rotationMinutes: rivalSigningMinutes,
              contract: {
                ...rivalContract,
                ...(rivalNtc ? { noTrade: true } : {}),
                signedThisOffseason: true,
              },
            }
          : p
      );
      rivalOfferContext = null;
      if (usedException) {
        teams = teams.map((t) =>
          t.id === rivalTeam.id
            ? usedException === 'tpe'
              ? {
                  ...t,
                  tradeExceptionAmount: Math.max(0, (t.tradeExceptionAmount ?? 0) - charge),
                }
              : { ...t, usedMidLevelException: true }
            : t
        );
      }
      const tag = usedException === 'mle' ? ' (MLE)' : usedException === 'tpe' ? ' (TPE)' : '';
      const offerLabel = sharedLeague ? `${teamTag} offer` : 'your offer';
      const userNote = !userAccepted
        ? `${offerLabel}: ${userTerms} — he wanted about $${(demand / 1e6).toFixed(1)}M/yr for ${pref.preferredYears}y`
        : userScore < rivalScore
          ? `${offerLabel}: ${userTerms} — ${rival.salary > offer.salary ? 'the rival paid more' : 'the rival offered a better fit'}`
          : `${offerLabel}: ${userTerms} could not be completed${userSignError ? `: ${userSignError}` : ''}`;
      // The better offer was accepted by the player but could not be completed
      // (roster full, cap, ...), so the rival signs him — not an outbid.
      const signedAfterUserFailed =
        userAccepted && userScore >= rivalScore && Boolean(userSignError);
      // Every offer in this loop came from a human GM, so the outcome is
      // always news — unlike CPU-only signings below, which stay OVR-gated.
      news.unshift(
        signedAfterUserFailed
          ? `FA Day ${day} - ${rivalTeam.abbreviation} signs ${name} (${player.position}, ${player.ratings.overall} OVR)${tag}: ${rival.years}y, $${(sal / 1e6).toFixed(1)}M (${userNote})`
          : `FA Day ${day} - ${rivalTeam.abbreviation} ${
              rival.salary > offer.salary
                ? sharedLeague
                  ? `outbids ${teamTag} for`
                  : 'outbids you for'
                : 'signs'
            } ${name} (${player.position}, ${player.ratings.overall} OVR)${tag}: ${rival.years}y, $${(sal / 1e6).toFixed(1)}M (${userNote})`
      );
      continue;
    }

    // Nobody signed him: tell the GM when the offer was rejected.
    if (!userAccepted) {
      news.unshift(
        sharedLeague
          ? `FA Day ${day} - ${name} rejected ${teamTag}'s offer (${teamTag} offer: ${userTerms} — he wants about $${(demand / 1e6).toFixed(1)}M/yr for ${pref.preferredYears}y)`
          : `FA Day ${day} - ${name} rejected your offer (your offer: ${userTerms} — he wants about $${(demand / 1e6).toFixed(1)}M/yr for ${pref.preferredYears}y)`
      );
    }
  }

  // 2. CPU signings for the day.
  const indexById = new Map<string, number>();
  const rosterCount = new Map<string, number>();
  const payroll = new Map<string, number>();
  players.forEach((p, i) => {
    indexById.set(p.id, i);
    if (p.teamId) {
      if (!isTwoWayPlayer(p)) rosterCount.set(p.teamId, (rosterCount.get(p.teamId) ?? 0) + 1);
      payroll.set(p.teamId, (payroll.get(p.teamId) ?? 0) + getContractCapHit(p.contract));
    }
  });
  for (const t of teams) {
    const dead = (t.deadMoney ?? []).reduce((sum, d) => sum + d.annualSalary, 0);
    if (dead > 0) payroll.set(t.id, (payroll.get(t.id) ?? 0) + dead);
  }

  let pool = players
    .filter(
      (p) =>
        p.teamId === null &&
        !p.onWaivers &&
        !(p.injury && p.injury.daysRemaining > 0)
    )
    .sort((a, b) => faValue(b) - faValue(a));

  // The same free agents are checked by every CPU team on this day: cache their
  // preferred length, asking price and acceptable salary per length once.
  const prefYearsCache = new Map<string, number>();
  const prefYearsFor = (fa: Player): number => {
    let pref = prefYearsCache.get(fa.id);
    if (pref === undefined) {
      pref = getContractLengthPreference(fa).preferredYears;
      prefYearsCache.set(fa.id, pref);
    }
    return pref;
  };
  const askCache = new Map<string, number>();
  const askFor = (fa: Player, years: number): number => {
    const key = `${fa.id}:${years}`;
    let ask = askCache.get(key);
    if (ask === undefined) {
      ask = getContractAsk(fa, capScale, years);
      askCache.set(key, ask);
    }
    return ask;
  };
  const acceptableCache = new Map<string, number>();
  const acceptableFor = (fa: Player, years: number): number => {
    const key = `${fa.id}:${years}`;
    let acceptable = acceptableCache.get(key);
    if (acceptable === undefined) {
      acceptable = getAcceptableSalary(fa, capScale, years, off.freeAgencyDay);
      acceptableCache.set(key, acceptable);
    }
    return acceptable;
  };

  for (const shuffledTeam of shuffle(teams)) {
    // Read the current team state each time: step 1 may have spent this team's
    // MLE or TPE, so a copy from snapshot.teams would be stale.
    const baseTeam = teams.find((t) => t.id === shuffledTeam.id) ?? shuffledTeam;
    if (isHumanTeam(baseTeam, userTeamId)) continue;
    if (pool.length === 0) break;

    const count = rosterCount.get(baseTeam.id) ?? 0;
    const teamPayroll = payroll.get(baseTeam.id) ?? 0;
    const underFloor = teamPayroll < floor;
    // Teams below the salary floor can carry a full 15-man roster; everyone else stops at 14.
    if (count >= (underFloor ? MAX_ROSTER_SIZE : AI_ROSTER_TARGET)) continue;
    const chance = underFloor ? 0.9 : count < 11 ? 0.6 : count < 13 ? 0.35 : 0.12;
    if (Math.random() > chance) continue;

    // True cap room only (or a minimum deal) — over-cap signings must use an exception.
    const fitsCap = (charge: number, fa: Player) =>
      charge <= minimumSalaryFor(fa) || teamPayroll + charge <= cap;
    // CPU teams sometimes offer fewer years than the player prefers; the player
    // accepts only if it meets what he will take on this day. Older players get
    // short deals, and long deals cannot push the team over a future apron.
    const yearsFor = (fa: Player) => {
      const pref = prefYearsFor(fa);
      let years = pref > 1 && hash01(`${fa.id}:${day}:${baseTeam.id}:years`) < 0.3 ? pref - 1 : pref;
      if (fa.age <= 25 && pref < 3) years = pref + 1;
      if (fa.age >= 33) years = 1;
      else if (fa.age >= 30) years = Math.min(years, 2);
      return Math.max(1, Math.min(4, years));
    };
    const overSecondApron = teamPayroll > secondApronLine(cap);
    const teamRoster = players.filter((p) => p.teamId === baseTeam.id);
    const positionDepth = (fa: Player) =>
      teamRoster.filter(
        (p) => p.position === fa.position || p.secondaryPosition === fa.position
      ).length;
    const eligible = (fa: Player) => {
      if (isBlockedFromTeam(fa, baseTeam.id, snapshot.league.seasonYear)) return false;
      if (refusesContract(fa)) return false;
      const years = yearsFor(fa);
      // CPU offers pay the player's ask (the same price acceptance checks),
      // so young/upside players and off-length deals are not undervalued.
      const sal = askFor(fa, years);
      const charge = firstYearCapHit(fa.age, sal, years);
      if (futureCapStrain(baseTeam, players, sal, years, cap, minimumSalaryFor(fa))) return false;
      const exceptionFits =
        !overSecondApron &&
        ((baseTeam.tradeExceptionAmount ?? 0) >= charge ||
          (!baseTeam.usedMidLevelException && charge <= mle));
      const fits = fitsCap(charge, fa) || exceptionFits;
      if (!fits) return false;
      return sal >= acceptableFor(fa, years);
    };
    let targetIdx = -1;
    let bestFit = -Infinity;
    let checked = 0;
    for (let i = 0; i < pool.length && checked < 12; i++) {
      const fa = pool[i];
      if (!eligible(fa)) continue;
      checked++;
      // Fill positions of need, avoid piling up players at a crowded spot,
      // value scheme fit, and do not sign a veteran who blocks a young player
      // at the same position.
      const needFit = Math.max(-3, 2 - positionDepth(fa));
      const covers = (p: Player) =>
        p.position === fa.position || p.secondaryPosition === fa.position;
      const youngAtPosition = teamRoster.some(
        (p) =>
          covers(p) &&
          p.age <= 24 &&
          (p.ratings.potential >= 78 || p.ratings.overall >= 74)
      );
      const blocksYoung = youngAtPosition && fa.age >= 27 && fa.ratings.overall <= 79;
      const schemeFit = (schemeFitForPlayer(fa, baseTeam.strategy) - 1) * 30;
      const fit =
        faValue(fa) +
        8 * freeAgentTeamPreference(fa, baseTeam, teamRoster, yearsFor(fa)) +
        needFit +
        schemeFit -
        (blocksYoung ? 4 : 0);
      if (fit > bestFit) { bestFit = fit; targetIdx = i; }
    }
    if (targetIdx === -1) continue;
    const target = pool[targetIdx];

    const years = yearsFor(target);
    const sal = askFor(target, years);
    const charge = firstYearCapHit(target.age, sal, years);
    let usedException: 'tpe' | 'mle' | null = null;
    if (!fitsCap(charge, target)) {
      if (overSecondApron) continue;
      if ((baseTeam.tradeExceptionAmount ?? 0) >= charge) usedException = 'tpe';
      else if (!baseTeam.usedMidLevelException && charge <= mle) usedException = 'mle';
      else continue;
    }
    let team = baseTeam;
    if (usedException === 'tpe') {
      team = {
        ...team,
        tradeExceptionAmount: Math.max(0, (baseTeam.tradeExceptionAmount ?? 0) - charge),
      };
    }
    if (usedException === 'mle') team = { ...team, usedMidLevelException: true };
    if (team !== baseTeam) {
      const teamIdx = teams.findIndex((t) => t.id === team.id);
      if (teamIdx >= 0) teams[teamIdx] = team;
    }

    const idx = indexById.get(target.id) as number;
    const newContract = buildContract(target.age, sal, years);
    const grantNtc = cpuWantsNoTradeClause(
      target,
      newContract,
      cap,
      snapshot.league.seasonYear
    );
    const signingMinutes = addRotationMinutes(players, team.id, 8);
    players[idx] = {
      ...target,
      teamId: team.id,
      rotationMinutes: signingMinutes,
      contract: {
        ...newContract,
        ...(grantNtc ? { noTrade: true } : {}),
        signedThisOffseason: true,
      },
    };
    rosterCount.set(team.id, count + 1);
    payroll.set(team.id, teamPayroll + charge);
    pool.splice(targetIdx, 1);

    if (target.ratings.overall >= FA_SIGNING_NEWS_MIN_OVR) {
      const tag = usedException === 'mle' ? ' (MLE)' : usedException === 'tpe' ? ' (TPE)' : '';
      const ntcTag = grantNtc ? ' (NTC)' : '';
      news.unshift(
        `FA Day ${day} - ${team.abbreviation} signs ${target.firstName} ${target.lastName} (${target.position}, ${target.ratings.overall} OVR)${tag}${ntcTag}: ${years}y, $${(sal / 1e6).toFixed(1)}M`
      );
    }
  }

  // 3. CPU teams fill open two-way slots with young free agents. Bounded: at
  // most MAX_TWO_WAY_PLAYERS per team, one attempt per team per day, and only
  // a coin-flip of days so the young free-agent pool is not drained at once.
  const twoWayCountByTeam = new Map<string, number>();
  for (const p of players) {
    if (p.teamId && p.contract.twoWay) {
      twoWayCountByTeam.set(p.teamId, (twoWayCountByTeam.get(p.teamId) ?? 0) + 1);
    }
  }
  for (const shuffledTeam of shuffle(teams)) {
    if (isHumanTeam(shuffledTeam, userTeamId)) continue;
    const team = teams.find((t) => t.id === shuffledTeam.id) ?? shuffledTeam;
    // Two-way slots are separate from the 15-man roster limit.
    if ((twoWayCountByTeam.get(team.id) ?? 0) >= MAX_TWO_WAY_PLAYERS) continue;
    if (hash01(`${team.id}:${day}:twoway`) >= 0.5) continue;
    const direction = team.franchisePlan?.direction;
    const developing = direction === 'rebuilding' || direction === 'selling';
    let idx = -1;
    let bestTwoWay = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const fa = pool[i];
      if (
        fa.teamId !== null ||
        fa.onWaivers ||
        !isTwoWayEligible(fa) ||
        refusesContract(fa) ||
        isBlockedFromTeam(fa, team.id, snapshot.league.seasonYear)
      ) {
        continue;
      }
      const upside = fa.ratings.potential - fa.ratings.overall;
      const value = developing
        ? fa.ratings.potential + upside * 0.5 + Math.max(0, 23 - fa.age) * 0.5
        : fa.ratings.overall + fa.ratings.potential * 0.3 + (schemeFitForPlayer(fa, team.strategy) - 1) * 30;
      if (value > bestTwoWay) {
        bestTwoWay = value;
        idx = i;
      }
    }
    if (idx === -1) continue;
    const target = pool[idx];
    const sal = twoWaySalaryFor(cap);
    const pIdx = indexById.get(target.id) as number;
    const twoWayMinutes = addRotationMinutes(players, team.id, 8);
    players[pIdx] = {
      ...target,
      teamId: team.id,
      rotationMinutes: twoWayMinutes,
      fatigue: 0,
      contract: {
        ...buildContract(target.age, sal, 1),
        twoWay: true,
        signedThisOffseason: true,
      },
    };
    twoWayCountByTeam.set(team.id, (twoWayCountByTeam.get(team.id) ?? 0) + 1);
    payroll.set(team.id, (payroll.get(team.id) ?? 0) + sal);
    pool.splice(idx, 1);
    if (target.ratings.overall >= FA_SIGNING_NEWS_MIN_OVR) {
      news.unshift(
        `FA Day ${day} - ${team.abbreviation} signs ${target.firstName} ${target.lastName} (${target.position}, ${target.ratings.overall} OVR) to a two-way contract`
      );
    }
  }

  const nextOff: OffseasonState = {
    ...off,
    freeAgencyDay: day,
    news: news.slice(0, 100),
    userOffers: [],
  };
  return { ...snapshot, players, teams, offseason: nextOff };
}

export function simulateFreeAgencyDays(snapshot: LeagueSnapshot, days: number): LeagueSnapshot {
  let current = snapshot;
  for (let i = 0; i < days; i++) {
    const off = current.offseason;
    if (!off || off.phase !== 'freeAgency' || off.freeAgencyDay >= off.freeAgencyDays) break;
    current = simulateFreeAgencyDay(current);
  }
  return current;
}
