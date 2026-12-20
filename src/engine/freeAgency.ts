import {
  capScaleFor,
  estimateFreeAgentSalary,
  getContractAsk,
  getSalaryFloor,
  MAX_ROSTER_SIZE,
  midLevelExceptionAmount,
  MIN_VETERAN_SALARY,
} from './gmActions';
import { LeagueSnapshot, OffseasonState, Player } from './types';

export const FREE_AGENCY_DAYS = 10;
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

function contractYearsForAge(age: number): number {
  if (age <= 25) return 3 + Math.floor(Math.random() * 2); // 3-4
  if (age <= 30) return 2 + Math.floor(Math.random() * 2); // 2-3
  return 1 + Math.floor(Math.random() * 2); // 1-2
}

export interface RivalOffer {
  teamId: string;
  salary: number;
  years: number;
}

/**
 * Best rival offer a CPU team would make for a free agent during the offseason
 * free-agency phase. Deterministic for a given snapshot: the UI can show it and
 * the signing flow can require the user to beat it. Returns null when no team
 * is bidding (or outside the offseason FA phase).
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
  const ask = getContractAsk(player, capScale);
  const years = player.age <= 25 ? 3 : player.age <= 30 ? 2 : 1;
  const rollKey = `${playerId}:${off.seasonYear}:${off.freeAgencyDay}`;

  // Roster count + payroll are the same for every team on this call, so build
  // them once instead of filtering all players for each team (the offseason
  // screen calls this for every free agent).
  const rosterCountByTeam = new Map<string, number>();
  const payrollByTeam = new Map<string, number>();
  for (const p of snapshot.players) {
    if (!p.teamId) continue;
    rosterCountByTeam.set(p.teamId, (rosterCountByTeam.get(p.teamId) ?? 0) + 1);
    payrollByTeam.set(p.teamId, (payrollByTeam.get(p.teamId) ?? 0) + p.contract.annualSalary);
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
    // True cap room only (or the vet minimum) — over-cap signings must use an exception.
    const fitsCap = ask <= MIN_VETERAN_SALARY || payroll + ask <= cap;
    const usesTpe = !fitsCap && (team.tradeExceptionAmount ?? 0) >= ask;
    const usesMle = !fitsCap && !usesTpe && !team.usedMidLevelException && ask <= mle;
    if (!fitsCap && !usesTpe && !usesMle) continue;

    const premium = 1.05 + 0.1 * hash01(`${rollKey}:${team.id}:bid`);
    const salary = Math.round((ask * premium) / 100_000) * 100_000;
    if (!best || salary > best.salary) {
      best = { teamId: team.id, salary, years };
    }
  }
  return best;
}

/**
 * One day of free agency: each CPU team may sign the best free agent it can
 * pay for. CPU teams use the same cap tools as the user: cap room, the
 * traded-player exception, and the mid-level exception (one per season).
 * The user acts first (their signings are instant), but star free agents draw
 * rival offers the user must beat (see bestRivalOffer).
 */
export function simulateFreeAgencyDay(snapshot: LeagueSnapshot): LeagueSnapshot {
  const off = snapshot.offseason;
  if (!off || off.phase !== 'freeAgency') return snapshot;
  if (off.freeAgencyDay >= off.freeAgencyDays) return snapshot;

  const players = [...snapshot.players];
  const teams = [...snapshot.teams];
  const indexById = new Map<string, number>();
  const rosterCount = new Map<string, number>();
  const payroll = new Map<string, number>();
  players.forEach((p, i) => {
    indexById.set(p.id, i);
    if (p.teamId) {
      rosterCount.set(p.teamId, (rosterCount.get(p.teamId) ?? 0) + 1);
      payroll.set(p.teamId, (payroll.get(p.teamId) ?? 0) + p.contract.annualSalary);
    }
  });

  let pool = players.filter((p) => p.teamId === null && !p.onWaivers).sort((a, b) => faValue(b) - faValue(a));
  const news = [...off.news];
  const day = off.freeAgencyDay + 1;
  const cap = snapshot.league.salaryCap;
  const capScale = capScaleFor(cap);
  const floor = getSalaryFloor(cap);
  const mle = midLevelExceptionAmount(cap);

  for (const baseTeam of shuffle(snapshot.teams)) {
    if (baseTeam.id === snapshot.userTeamId || baseTeam.ownerUserId) continue;
    if (pool.length === 0) break;

    const count = rosterCount.get(baseTeam.id) ?? 0;
    const teamPayroll = payroll.get(baseTeam.id) ?? 0;
    const underFloor = teamPayroll < floor;
    // Teams below the salary floor can carry a full 15-man roster; everyone else stops at 14.
    if (count >= (underFloor ? MAX_ROSTER_SIZE : AI_ROSTER_TARGET)) continue;
    const chance = underFloor ? 0.9 : count < 11 ? 0.6 : count < 13 ? 0.35 : 0.12;
    if (Math.random() > chance) continue;

    // True cap room only (or the vet minimum) — over-cap signings must use an exception.
    const fitsCap = (sal: number) => sal <= MIN_VETERAN_SALARY || teamPayroll + sal <= cap;
    const target = pool.find((fa) => {
      const sal = estimateFreeAgentSalary(fa, capScale);
      if (fitsCap(sal)) return true;
      if ((baseTeam.tradeExceptionAmount ?? 0) >= sal) return true;
      if (!baseTeam.usedMidLevelException && sal <= mle) return true;
      return false;
    });
    if (!target) continue;

    const sal = estimateFreeAgentSalary(target, capScale);
    let usedException: 'tpe' | 'mle' | null = null;
    if (!fitsCap(sal)) {
      if ((baseTeam.tradeExceptionAmount ?? 0) >= sal) usedException = 'tpe';
      else if (!baseTeam.usedMidLevelException && sal <= mle) usedException = 'mle';
      else continue;
    }
    let team = baseTeam;
    if (usedException === 'tpe') team = { ...team, tradeExceptionAmount: 0 };
    if (usedException === 'mle') team = { ...team, usedMidLevelException: true };
    if (team !== baseTeam) {
      const teamIdx = teams.findIndex((t) => t.id === team.id);
      if (teamIdx >= 0) teams[teamIdx] = team;
    }

    const years = contractYearsForAge(target.age);
    const idx = indexById.get(target.id) as number;
    players[idx] = {
      ...target,
      teamId: team.id,
      rotationMinutes: 8,
      contract: { annualSalary: sal, yearsRemaining: years, playerOption: false },
    };
    rosterCount.set(team.id, count + 1);
    payroll.set(team.id, teamPayroll + sal);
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
