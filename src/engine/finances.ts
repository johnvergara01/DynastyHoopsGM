/**
 * Team finances projection for the Roster screen: committed contracts, dead
 * money, and the cap situation for this season and the next five seasons.
 *
 * Pure: uses the same cap growth (3%/yr), contract escalators (3%/yr on deals
 * above the veteran minimum, skipped once for deals signed this offseason),
 * over-36 cap hits and dead-money expiry as `startNextSeason`. Projections
 * assume no new signings, trades, waiver claims or retirements.
 */
import {
  advanceDeadMoneyEntry,
  getApronTier,
  getContractCapHit,
  getYearsInLeague,
  firstApronLine,
  getSalaryFloor,
  minimumSalaryFor,
  rolloverContractToNextSeason,
  secondApronLine,
  type ApronTier,
} from './gmActions';
import type { DeadMoneyEntry, Player, PlayerContract, Team } from './types';

/** Seasons ahead shown after the current season (2026 → 2027 … 2031). */
export const FINANCE_FUTURE_YEARS = 5;
/** Yearly salary-cap growth used by `startNextSeason` (3%). */
export const SALARY_CAP_GROWTH_RATE = 1.03;
/** Contract escalator applied to standard deals at each league-year rollover. */
export { CONTRACT_ESCALATOR_RATE } from './gmActions';

export interface FinanceContractRow {
  playerId: string;
  name: string;
  position: string;
  age: number;
  /** Cap hit in this projected season (over-36 aware) */
  capHit: number;
  yearsRemaining: number;
  playerOption: boolean;
  teamOption: boolean;
  twoWay: boolean;
  over36: boolean;
  /** True in the final season of the deal */
  expiring: boolean;
}

export interface FinanceDeadMoneyRow {
  playerId: string;
  name: string;
  capHit: number;
  yearsRemaining: number;
}

export interface TeamFinanceSeason {
  seasonYear: number;
  salaryCap: number;
  /** Active contracts + dead money */
  payroll: number;
  activePayroll: number;
  deadMoney: number;
  /** salaryCap − payroll (negative = over the cap) */
  capSpace: number;
  salaryFloor: number;
  firstApron: number;
  secondApron: number;
  tier: ApronTier;
  contracts: FinanceContractRow[];
  deadMoneyRows: FinanceDeadMoneyRow[];
  /** Active contracts that end after this projected season */
  expiringCount: number;
}

interface TrackedContract {
  player: Player;
  contract: PlayerContract;
}

/**
 * Projects committed contracts and the cap situation for one team's roster.
 * Returns `futureYears + 1` seasons: the current season first, then the future.
 */
export function projectTeamFinances(
  teamId: string,
  players: Player[],
  teams: Team[],
  seasonYear: number,
  salaryCap: number,
  futureYears = FINANCE_FUTURE_YEARS
): TeamFinanceSeason[] {
  const team = teams.find((t) => t.id === teamId);
  const playerById = new Map(players.map((p) => [p.id, p]));

  let trackedDead: DeadMoneyEntry[] = (team?.deadMoney ?? [])
    .filter((d) => d.annualSalary > 0 && d.yearsRemaining > 0)
    .map((d) => ({
      ...d,
      ...(d.salaryByYear ? { salaryByYear: [...d.salaryByYear] } : {}),
    }));

  let tracked: TrackedContract[] = players
    .filter((p) => p.teamId === teamId && p.contract.yearsRemaining > 0)
    .map((p) => ({
      player: p,
      contract: {
        ...p.contract,
        ...(p.contract.salaryByYear ? { salaryByYear: [...p.contract.salaryByYear] } : {}),
        ...(p.contract.over36 ? { over36: { ...p.contract.over36 } } : {}),
      },
    }));

  const seasons: TeamFinanceSeason[] = [];
  let cap = salaryCap;

  for (let offset = 0; offset <= futureYears; offset += 1) {
    const contracts: FinanceContractRow[] = tracked
      .filter((c) => c.contract.yearsRemaining > 0)
      .map(({ player, contract }) => ({
        playerId: player.id,
        name: `${player.firstName} ${player.lastName}`,
        position: player.position,
        age: player.age + offset,
        capHit: getContractCapHit(contract),
        yearsRemaining: contract.yearsRemaining,
        playerOption: contract.playerOption,
        teamOption: Boolean(contract.teamOption),
        twoWay: Boolean(contract.twoWay),
        over36: Boolean(contract.over36),
        expiring: contract.yearsRemaining === 1,
      }))
      .sort((a, b) => b.capHit - a.capHit);

    const deadMoneyRows: FinanceDeadMoneyRow[] = trackedDead
      .filter((d) => d.yearsRemaining > 0)
      .map((d) => {
        const player = playerById.get(d.playerId);
        return {
          playerId: d.playerId,
          name: player ? `${player.firstName} ${player.lastName}` : 'Dead money',
          capHit: d.annualSalary,
          yearsRemaining: d.yearsRemaining,
        };
      });

    const activePayroll = contracts.reduce((sum, c) => sum + c.capHit, 0);
    const deadMoney = deadMoneyRows.reduce((sum, d) => sum + d.capHit, 0);
    const payroll = activePayroll + deadMoney;

    seasons.push({
      seasonYear: seasonYear + offset,
      salaryCap: cap,
      payroll,
      activePayroll,
      deadMoney,
      capSpace: cap - payroll,
      salaryFloor: getSalaryFloor(cap),
      firstApron: firstApronLine(cap),
      secondApron: secondApronLine(cap),
      tier: getApronTier(payroll, cap),
      contracts,
      deadMoneyRows,
      expiringCount: contracts.filter((c) => c.expiring).length,
    });

    tracked = tracked.map((t) => ({
      player: t.player,
      contract: rolloverContractToNextSeason(
        t.contract,
        minimumSalaryFor({
          ...t.player,
          age: t.player.age + offset + 1,
          yearsPro: getYearsInLeague(t.player) + offset + 1,
        })
      ),
    }));
    trackedDead = trackedDead
      .map((d) => advanceDeadMoneyEntry(d))
      .filter((d) => d.yearsRemaining > 0 && d.annualSalary > 0);
    cap = Math.round(cap * SALARY_CAP_GROWTH_RATE);
  }

  return seasons;
}
