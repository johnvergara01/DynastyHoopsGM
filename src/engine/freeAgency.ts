import {
  ActionResult,
  acceptsContractOffer,
  buildContract,
  capScaleFor,
  estimateFreeAgentSalary,
  firstYearCapHit,
  getAcceptableSalary,
  getContractAsk,
  getContractCapHit,
  getContractLengthPreference,
  getSalaryFloor,
  MAX_ROSTER_SIZE,
  midLevelExceptionAmount,
  minimumSalaryError,
  minimumSalaryFor,
  secondApronLine,
  signFreeAgent,
} from './gmActions';
import { FreeAgentOffer, LeagueSnapshot, OffseasonState, Player } from './types';

/** Days of offseason free agency (about two weeks on the league calendar). */
export const FREE_AGENCY_DAYS = 14;
const AI_ROSTER_TARGET = 14;
/** Free agents at or above this rating can draw a rival offer during the offseason. */
const RIVAL_INTEREST_OVR = 73;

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

export interface RivalOffer {
  teamId: string;
  salary: number;
  years: number;
}

/**
 * Best rival offer a CPU team would make for a free agent during the offseason
 * free-agency phase. Deterministic for a given snapshot/day: the UI shows it and
 * the next simulated free-agency day resolves pending user offers against it.
 * Returns null when no team is bidding (or outside the offseason FA phase).
 */
export function bestRivalOffer(snapshot: LeagueSnapshot, playerId: string): RivalOffer | null {
  const off = snapshot.offseason;
  if (!off || off.phase !== 'freeAgency') return null;
  const player = snapshot.players.find((p) => p.id === playerId);
  if (!player || player.teamId !== null || player.onWaivers) return null;
  if (player.ratings.overall < RIVAL_INTEREST_OVR) return null;

  const cap = snapshot.league.salaryCap;
  const capScale = capScaleFor(cap);
  const mle = midLevelExceptionAmount(cap);
  const pref = getContractLengthPreference(player);
  const rollKey = `${playerId}:${off.seasonYear}:${off.freeAgencyDay}`;

  // Roster count + payroll are the same for every team on this call, so build
  // them once instead of filtering all players for each team (the offseason
  // screen calls this for every free agent).
  const rosterCountByTeam = new Map<string, number>();
  const payrollByTeam = new Map<string, number>();
  for (const p of snapshot.players) {
    if (!p.teamId) continue;
    rosterCountByTeam.set(p.teamId, (rosterCountByTeam.get(p.teamId) ?? 0) + 1);
    payrollByTeam.set(p.teamId, (payrollByTeam.get(p.teamId) ?? 0) + getContractCapHit(p.contract));
  }

  let best: RivalOffer | null = null;
  for (const team of snapshot.teams) {
    if (team.id === snapshot.userTeamId || team.ownerUserId) continue;
    const rosterCount = rosterCountByTeam.get(team.id) ?? 0;
    if (rosterCount >= MAX_ROSTER_SIZE) continue;
    // Teams with an open rotation spot chase harder than teams with a full roster.
    const interestChance = rosterCount < AI_ROSTER_TARGET ? 0.55 : 0.2;
    if (hash01(`${rollKey}:${team.id}`) >= interestChance) continue;

    const payroll = payrollByTeam.get(team.id) ?? 0;
    // CPU teams sometimes offer fewer years than the player prefers (a prove-it deal).
    const teamKey = `${rollKey}:${team.id}`;
    const years =
      pref.preferredYears > 1 && hash01(`${teamKey}:years`) < 0.3
        ? pref.preferredYears - 1
        : pref.preferredYears;
    const ask = getContractAsk(player, capScale, years);
    // Minimum deals stay at the player's minimum; everyone else bids 5-15% over the ask.
    const minSalary = minimumSalaryFor(player);
    const premium = 1.05 + 0.1 * hash01(`${teamKey}:bid`);
    const salary =
      ask <= minSalary ? ask : Math.round((ask * premium) / 100_000) * 100_000;
    // True cap room only (or a minimum deal) — over-cap signings must use an exception.
    const charge = firstYearCapHit(player.age, salary, years);
    const overSecondApron = payroll > secondApronLine(cap);
    const fitsCap = charge <= minSalary || payroll + charge <= cap;
    // Second apron teams cannot use the MLE or a TPE.
    const usesTpe =
      !fitsCap && !overSecondApron && (team.tradeExceptionAmount ?? 0) >= charge;
    const usesMle =
      !fitsCap && !usesTpe && !overSecondApron && !team.usedMidLevelException && charge <= mle;
    if (!fitsCap && !usesTpe && !usesMle) continue;

    if (!best || salary > best.salary) {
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
  years: number
): ActionResult<LeagueSnapshot> {
  const off = snapshot.offseason;
  if (!off || off.phase !== 'freeAgency') {
    return { ok: false, error: 'Offers can only be made during offseason free agency.' };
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

  const cap = snapshot.league.salaryCap;
  const offerYears = Math.max(1, Math.min(4, Math.round(years)));
  const offerSalary = Math.round(salary / 100_000) * 100_000;
  if (offerSalary < minimumSalaryFor(player)) {
    return { ok: false, error: minimumSalaryError(player) };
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
    offerSalary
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
      offerSalary
    );
    if (!withMle.ok) return { ok: false, error: withMle.error ?? direct.error };
  }

  const rest = (off.userOffers ?? []).filter((o) => o.playerId !== playerId);
  const offer: FreeAgentOffer = { playerId, salary: offerSalary, years: offerYears };
  return {
    ok: true,
    data: { ...snapshot, offseason: { ...off, userOffers: [...rest, offer] } },
  };
}

/** Withdraws the user's pending offer for a free agent. */
export function withdrawFreeAgentOffer(snapshot: LeagueSnapshot, playerId: string): LeagueSnapshot {
  const off = snapshot.offseason;
  if (!off || !off.userOffers?.some((o) => o.playerId === playerId)) return snapshot;
  return {
    ...snapshot,
    offseason: { ...off, userOffers: off.userOffers.filter((o) => o.playerId !== playerId) },
  };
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

  let players = [...snapshot.players];
  let teams = [...snapshot.teams];
  const news = [...off.news];
  const day = off.freeAgencyDay + 1;
  const cap = snapshot.league.salaryCap;
  const capScale = capScaleFor(cap);
  const floor = getSalaryFloor(cap);
  const mle = midLevelExceptionAmount(cap);
  const userTeamId = snapshot.userTeamId;

  // 1. Resolve the user's pending offers. Each player considers every offer on
  // the table (the user's and the best rival offer for the day), accepts or
  // rejects each one, and signs with the highest offer he would accept.
  for (const offer of off.userOffers ?? []) {
    const player = players.find((p) => p.id === offer.playerId);
    if (!player || player.teamId !== null || player.onWaivers) continue;
    const name = `${player.firstName} ${player.lastName}`;
    const rival = bestRivalOffer({ ...snapshot, players, teams }, player.id);
    const userAccepted = acceptsContractOffer(
      player,
      offer.salary,
      offer.years,
      capScale,
      off.freeAgencyDay
    );
    const rivalAccepted =
      rival !== null &&
      acceptsContractOffer(player, rival.salary, rival.years, capScale, off.freeAgencyDay);
    const userPreferred =
      userAccepted && (!rival || !rivalAccepted || offer.salary >= rival.salary);

    if (userPreferred) {
      let result = signFreeAgent(
        player.id,
        userTeamId,
        players,
        teams,
        cap,
        offer.years,
        false,
        offer.salary
      );
      let usedMle = false;
      if (!result.ok) {
        const retry = signFreeAgent(
          player.id,
          userTeamId,
          players,
          teams,
          cap,
          offer.years,
          true,
          offer.salary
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
        news.unshift(
          `FA Day ${day} - You sign ${name} (${player.position}, ${player.ratings.overall} OVR)${usedMle ? ' (MLE)' : ''}: ${offer.years}y, $${(offer.salary / 1e6).toFixed(1)}M`
        );
        continue;
      }
      if (!rival || !rivalAccepted) {
        news.unshift(
          `FA Day ${day} - Your offer for ${name} fell through: ${result.error ?? 'not possible'}`
        );
        continue;
      }
      // The user's offer no longer fits (for example, the roster filled up) —
      // let the rival bid take him.
    }

    const rivalTeam =
      rival && rivalAccepted ? teams.find((t) => t.id === rival.teamId) : undefined;
    if (rival && rivalTeam) {
      const rosterCount = players.filter((p) => p.teamId === rivalTeam.id).length;
      const teamPayroll = players
        .filter((p) => p.teamId === rivalTeam.id)
        .reduce((sum, p) => sum + getContractCapHit(p.contract), 0);
      const sal = rival.salary;
      const charge = firstYearCapHit(player.age, sal, rival.years);
      const overSecondApron = teamPayroll > secondApronLine(cap);
      const fitsCap = charge <= minimumSalaryFor(player) || teamPayroll + charge <= cap;
      let usedException: 'tpe' | 'mle' | null = null;
      if (!fitsCap && !overSecondApron) {
        if ((rivalTeam.tradeExceptionAmount ?? 0) >= charge) usedException = 'tpe';
        else if (!rivalTeam.usedMidLevelException && charge <= mle) usedException = 'mle';
      }
      if (rosterCount >= MAX_ROSTER_SIZE || (!fitsCap && !usedException)) {
        news.unshift(`FA Day ${day} - ${name} stays a free agent`);
        continue;
      }

      players = players.map((p) =>
        p.id === player.id
          ? {
              ...p,
              teamId: rivalTeam.id,
              rotationMinutes: 8,
              contract: buildContract(player.age, sal, rival.years),
            }
          : p
      );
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
      news.unshift(
        `FA Day ${day} - ${rivalTeam.abbreviation} outbids you for ${name} (${player.position}, ${player.ratings.overall} OVR)${tag}: ${rival.years}y, $${(sal / 1e6).toFixed(1)}M`
      );
      continue;
    }

    // Nobody signed him: tell the user when his offer was rejected.
    if (!userAccepted) {
      const pref = getContractLengthPreference(player);
      const demand = getAcceptableSalary(
        player,
        capScale,
        pref.preferredYears,
        off.freeAgencyDay
      );
      news.unshift(
        `FA Day ${day} - ${name} rejected your offer (he wants about $${(demand / 1e6).toFixed(1)}M/yr for ${pref.preferredYears}y)`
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
      rosterCount.set(p.teamId, (rosterCount.get(p.teamId) ?? 0) + 1);
      payroll.set(p.teamId, (payroll.get(p.teamId) ?? 0) + getContractCapHit(p.contract));
    }
  });

  let pool = players
    .filter((p) => p.teamId === null && !p.onWaivers)
    .sort((a, b) => faValue(b) - faValue(a));

  for (const baseTeam of shuffle(snapshot.teams)) {
    if (baseTeam.id === userTeamId || baseTeam.ownerUserId) continue;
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
    // accepts the offer only if it meets what he will take on this day.
    const yearsFor = (fa: Player) => {
      const pref = getContractLengthPreference(fa).preferredYears;
      if (pref > 1 && hash01(`${fa.id}:${day}:${baseTeam.id}:years`) < 0.3) return pref - 1;
      return pref;
    };
    const overSecondApron = teamPayroll > secondApronLine(cap);
    const target = pool.find((fa) => {
      const sal = estimateFreeAgentSalary(fa, capScale);
      const charge = firstYearCapHit(fa.age, sal, yearsFor(fa));
      const exceptionFits =
        !overSecondApron &&
        ((baseTeam.tradeExceptionAmount ?? 0) >= charge ||
          (!baseTeam.usedMidLevelException && charge <= mle));
      const fits = fitsCap(charge, fa) || exceptionFits;
      if (!fits) return false;
      return acceptsContractOffer(fa, sal, yearsFor(fa), capScale, off.freeAgencyDay);
    });
    if (!target) continue;

    const sal = estimateFreeAgentSalary(target, capScale);
    const years = yearsFor(target);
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
    players[idx] = {
      ...target,
      teamId: team.id,
      rotationMinutes: 8,
      contract: buildContract(target.age, sal, years),
    };
    rosterCount.set(team.id, count + 1);
    payroll.set(team.id, teamPayroll + charge);
    pool = pool.filter((p) => p.id !== target.id);

    if (target.ratings.overall >= 72) {
      const tag = usedException === 'mle' ? ' (MLE)' : usedException === 'tpe' ? ' (TPE)' : '';
      news.unshift(
        `FA Day ${day} - ${team.abbreviation} signs ${target.firstName} ${target.lastName} (${target.position}, ${target.ratings.overall} OVR)${tag}: ${years}y, $${(sal / 1e6).toFixed(1)}M`
      );
    }
  }

  const nextOff: OffseasonState = {
    ...off,
    freeAgencyDay: day,
    news: news.slice(0, 80),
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
