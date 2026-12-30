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
  getApronTier,
  getContractCapHit,
  getYearsInLeague,
  firstApronLine,
  getSalaryFloor,
  minimumSalaryFor,
  secondApronLine,
  MIN_VETERAN_SALARY,
  type ApronTier,
} from './gmActions';
import type { Player, PlayerContract, Team } from './types';

/** Seasons ahead shown after the current season (2026 → 2027 … 2031). */
export const FINANCE_FUTURE_YEARS = 5;
/** Yearly salary-cap growth used by `startNextSeason` (3%). */
export const SALARY_CAP_GROWTH_RATE = 1.03;
/** Contract escalator applied to standard deals at each league-year rollover. */
export const CONTRACT_ESCALATOR_RATE = 1.03;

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

const escalate = (amount: number) =>
  Math.round((amount * CONTRACT_ESCALATOR_RATE) / 10_000) * 10_000;

/** One league-year rollover for a contract (mirrors `startNextSeason`). */
function advanceContract(contract: PlayerContract, minimumSalary: number): PlayerContract {
  const yearsRemaining = contract.yearsRemaining - 1;
  if (yearsRemaining <= 0) {
    return { ...contract, yearsRemaining: 0 };
  }
  let next: PlayerContract;
  if (contract.signedThisOffseason) {
    // Deals signed after the last season ended play at the agreed salary once.
    const { signedThisOffseason: _signed, ...stripped } = contract;
    next = { ...stripped, yearsRemaining };
  } else if (contract.annualSalary > MIN_VETERAN_SALARY) {
    next = {
      ...contract,
      yearsRemaining,
      annualSalary: escalate(contract.annualSalary),
      ...(contract.over36
        ? { over36: { ...contract.over36, capHit: escalate(contract.over36.capHit) } }
        : {}),
    };
  } else {
    // Minimum deals stay flat.
    next = { ...contract, yearsRemaining };
  }
  // The rollover raises any standard contract below the current minimum (a
  // young player's deal reaching the veteran minimum), as startNextSeason does.
  if (!contract.twoWay && next.annualSalary < minimumSalary) {
    next = { ...next, annualSalary: minimumSalary };
  }
  return next;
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
  const deadEntries = (team?.deadMoney ?? []).filter((d) => d.annualSalary > 0);

  let tracked: TrackedContract[] = players
    .filter((p) => p.teamId === teamId && p.contract.yearsRemaining > 0)
    .map((p) => ({
      player: p,
      contract: {
        ...p.contract,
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

    const deadMoneyRows: FinanceDeadMoneyRow[] = deadEntries
      .filter((d) => d.yearsRemaining - offset > 0)
      .map((d) => {
        const player = playerById.get(d.playerId);
        return {
          playerId: d.playerId,
          name: player ? `${player.firstName} ${player.lastName}` : 'Dead money',
          capHit: d.annualSalary,
          yearsRemaining: d.yearsRemaining - offset,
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
      contract: advanceContract(
        t.contract,
        minimumSalaryFor({
          ...t.player,
          age: t.player.age + offset + 1,
          yearsPro: getYearsInLeague(t.player) + offset + 1,
        })
      ),
    }));
    cap = Math.round(cap * SALARY_CAP_GROWTH_RATE);
  }

  return seasons;
}
