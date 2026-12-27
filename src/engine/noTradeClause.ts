/**
 * No-trade clause consent model. A player with `contract.noTrade` evaluates
 * any proposed destination against his current team: he approves moves to
 * comparable-or-better situations and vetoes trades to clearly worse ones.
 * The same evaluation powers trade validation (hard veto) and the Trade
 * screen's approval-likelihood preview.
 */
import type { Player, PlayerContract, Team } from './types';

/** Salary premium (8%) a player demands for a no-trade clause. */
export const NTC_SALARY_PREMIUM = 1.08;

/** Applies the NTC premium to a salary ask, rounded to $100K like offers. */
export function ntcAdjustedSalary(salary: number): number {
  return Math.round((salary * NTC_SALARY_PREMIUM) / 100_000) * 100_000;
}

/** Deterministic 0..1 hash so CPU clause decisions are stable per player/season. */
function hash01(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10_000) / 10_000;
}

/**
 * Whether a CPU team should insist on a no-trade clause in a new deal.
 * Stars on long, well-paid contracts sometimes want protection; the decision
 * is deterministic per player and season so saves stay reproducible.
 */
export function cpuWantsNoTradeClause(
  player: Player,
  contract: PlayerContract,
  salaryCap: number,
  seasonYear: number
): boolean {
  const eligible =
    player.ratings.overall >= 83 &&
    player.age <= 32 &&
    contract.yearsRemaining >= 3 &&
    contract.annualSalary >= salaryCap * 0.15;
  if (!eligible) return false;
  return hash01(`${player.id}:${seasonYear}:ntc`) < 0.35;
}

export interface NoTradeConsent {
  /** False when the player would veto the trade. */
  approved: boolean;
  /** 0..1 — higher means the destination looks better to him. */
  score: number;
  /** Short explanation for UI/news, e.g. "he'd approve a trade to the Lakers". */
  reason: string;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Destination quality 0..1: half recent record, half roster strength (top-8
 * average overall normalized to the 60-99 rating range).
 */
function teamQuality(teamId: string, teams: Team[], players: Player[]): number {
  const team = teams.find((t) => t.id === teamId);
  if (!team) return 0.5;
  const games = team.wins + team.losses;
  const winPct = games > 0 ? team.wins / games : 0.5;
  const top8 = players
    .filter((p) => p.teamId === teamId)
    .map((p) => p.ratings.overall)
    .sort((a, b) => b - a)
    .slice(0, 8);
  const strength =
    top8.length > 0
      ? clamp((top8.reduce((s, r) => s + r, 0) / top8.length - 60) / 39, 0, 1)
      : 0.5;
  return winPct * 0.55 + strength * 0.45;
}

/**
 * Evaluates whether `player` would approve being traded from `fromTeamId` to
 * `toTeamId`. Returns null when the player has no no-trade clause.
 *
 * The tolerance shrinks for better players: stars demand near-equal or better
 * situations, role players accept slightly worse destinations for opportunity.
 */
export function evaluateNoTradeConsent(
  player: Player,
  fromTeamId: string,
  toTeamId: string,
  teams: Team[],
  players: Player[]
): NoTradeConsent | null {
  if (!player.contract.noTrade) return null;

  const fromQuality = teamQuality(fromTeamId, teams, players);
  const toQuality = teamQuality(toTeamId, teams, players);
  const delta = toQuality - fromQuality;

  // Pickier players need a clearly better situation; deeper reserves accept
  // a small downgrade for a fresh start.
  const pickiness = clamp((player.ratings.overall - 72) / 30, 0, 0.6);
  const roleBonus = player.rotationMinutes <= 18 ? 0.06 : 0;
  const tolerance = 0.2 - pickiness * 0.3 + roleBonus;

  const approved = delta >= -tolerance;
  const score = clamp(0.5 + delta * 2, 0, 1);

  const teamName = (id: string) => {
    const t = teams.find((x) => x.id === id);
    return t ? `${t.city} ${t.name}` : 'that team';
  };
  const name = `${player.firstName} ${player.lastName}`;
  const destination = teamName(toTeamId);

  let reason: string;
  if (approved) {
    reason =
      delta > 0.02
        ? `${name} would approve a trade to ${destination}`
        : `${name} would reluctantly approve ${destination}`;
  } else {
    reason = `${name} would veto a trade to ${destination} — he wants a better situation`;
  }
  return { approved, score, reason };
}

/** True when any outgoing player on `fromTeamId` would veto the move to `toTeamId`. */
export function ntcVetoedPlayers(
  fromTeamId: string,
  toTeamId: string,
  outgoingPlayerIds: string[],
  teams: Team[],
  players: Player[]
): { player: Player; consent: NoTradeConsent }[] {
  const vetoes: { player: Player; consent: NoTradeConsent }[] = [];
  for (const id of outgoingPlayerIds) {
    const p = players.find((x) => x.id === id);
    if (!p) continue;
    const consent = evaluateNoTradeConsent(p, fromTeamId, toTeamId, teams, players);
    if (consent && !consent.approved) vetoes.push({ player: p, consent });
  }
  return vetoes;
}
