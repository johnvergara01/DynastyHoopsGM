import {
  capScaleFor,
  estimateFreeAgentSalary,
  getSalaryFloor,
  MAX_ROSTER_SIZE,
  MIN_VETERAN_SALARY,
} from './gmActions';
import { LeagueSnapshot, OffseasonState, Player } from './types';

export const FREE_AGENCY_DAYS = 10;
const AI_ROSTER_TARGET = 14;

const shuffle = <T>(arr: T[]): T[] => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const faValue = (p: Player): number =>
  p.ratings.overall + (p.age <= 24 ? Math.max(0, p.ratings.potential - p.ratings.overall) * 0.3 : 0);

function contractYearsForAge(age: number): number {
  if (age <= 25) return 3 + Math.floor(Math.random() * 2); // 3-4
  if (age <= 30) return 2 + Math.floor(Math.random() * 2); // 2-3
  return 1 + Math.floor(Math.random() * 2); // 1-2
}

/**
 * One day of free agency: each CPU team may sign the best free agent it can afford.
 * The user acts first (their signings are instant), so there are no bidding wars.
 */
export function simulateFreeAgencyDay(snapshot: LeagueSnapshot): LeagueSnapshot {
  const off = snapshot.offseason;
  if (!off || off.phase !== 'freeAgency') return snapshot;
  if (off.freeAgencyDay >= off.freeAgencyDays) return snapshot;

  const players = [...snapshot.players];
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

  for (const team of shuffle(snapshot.teams)) {
    if (team.id === snapshot.userTeamId || team.ownerUserId) continue;
    if (pool.length === 0) break;

    const count = rosterCount.get(team.id) ?? 0;
    const teamPayroll = payroll.get(team.id) ?? 0;
    const underFloor = teamPayroll < floor;
    // Teams below the salary floor can carry a full 15-man roster; everyone else stops at 14.
    if (count >= (underFloor ? MAX_ROSTER_SIZE : AI_ROSTER_TARGET)) continue;
    const chance = underFloor ? 0.9 : count < 11 ? 0.6 : count < 13 ? 0.35 : 0.12;
    if (Math.random() > chance) continue;

    const target = pool.find((fa) => {
      const sal = estimateFreeAgentSalary(fa, capScale);
      return sal <= MIN_VETERAN_SALARY || teamPayroll + sal <= cap * 1.1;
    });
    if (!target) continue;

    const sal = estimateFreeAgentSalary(target, capScale);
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
      news.unshift(
        `FA Day ${day} - ${team.abbreviation} signs ${target.firstName} ${target.lastName} (${target.position}, ${target.ratings.overall} OVR): ${years}y, $${(sal / 1e6).toFixed(1)}M`
      );
    }
  }

  const nextOff: OffseasonState = {
    ...off,
    freeAgencyDay: day,
    news: news.slice(0, 80),
  };
  return { ...snapshot, players, offseason: nextOff };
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
