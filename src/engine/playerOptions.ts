/**
 * Player-option decisions: a weighted stay/leave model that replaces the old
 * single "market ask > 115% of option salary" rule. The player still decides
 * for himself on every team (CPU and user), but the outcome now reflects
 * money, winning, role, morale and age — and returns a human-readable reason
 * for the news ticker.
 */
import { getMotivation } from './motivation';
import type { Player } from './types';

export interface PlayerOptionContext {
  /** Market-rate salary ask for the player right now. */
  marketAsk: number;
  /** The option salary he would earn by exercising the option. */
  optionSalary: number;
  teamWins: number;
  teamLosses: number;
  /** Output of describeSeasonResult() for his team this season. */
  playoffResult: string;
}

export interface PlayerOptionDecision {
  optsOut: boolean;
  /** Short clause used in news, e.g. "a bigger contract elsewhere". */
  reason: string;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const SUCCESS_RESULTS = new Set(['Champions', 'Lost in the Finals', 'Lost in the Conference Finals']);

interface ScoredReason {
  text: string;
  weight: number;
}

/**
 * Scores reasons to leave vs stay. Each factor contributes 0..~0.35; the
 * player opts out when leaving clearly outweighs staying (small hysteresis
 * so borderline cases lean toward taking the guaranteed money).
 */
export function decidePlayerOption(
  p: Player,
  ctx: PlayerOptionContext
): PlayerOptionDecision {
  const morale = p.morale ?? 70;
  const games = Math.max(1, p.seasonStats.gamesPlayed);
  const mpg = p.seasonStats.minutes / games;
  const rotationTarget = Math.max(1, p.rotationMinutes);
  const motivation = getMotivation(p);
  const moneyMult = motivation === 'money' ? 1.5 : 1;
  const winningMult = motivation === 'winning' ? 1.8 : 1;
  const roleMult = motivation === 'stats' ? 1.6 : 1;

  let leave = 0;
  let stay = 0;
  const leaveReasons: ScoredReason[] = [];
  const stayReasons: ScoredReason[] = [];
  const add = (side: 'leave' | 'stay', weight: number, text: string) => {
    if (side === 'leave') {
      leave += weight;
      leaveReasons.push({ text, weight });
    } else {
      stay += weight;
      stayReasons.push({ text, weight });
    }
  };

  // -- Money ---------------------------------------------------------------
  const askRatio = ctx.optionSalary > 0 ? ctx.marketAsk / ctx.optionSalary : 2;
  if (askRatio > 1.15) {
    const weight = clamp((askRatio - 1.15) * 1.6, 0.1, 0.4) * moneyMult;
    add('leave', weight, 'a bigger contract elsewhere');
  } else if (askRatio > 1.0) {
    add('stay', 0.1 * moneyMult, 'the option pays close to his market rate');
  } else {
    add('stay', 0.25 * moneyMult, 'the open market offers less than the option');
  }

  // -- Winning -------------------------------------------------------------
  const gamesPlayedTotal = ctx.teamWins + ctx.teamLosses;
  const winPct = gamesPlayedTotal > 0 ? ctx.teamWins / gamesPlayedTotal : 0.5;
  if (ctx.playoffResult === 'Champions') {
    add('stay', 0.3 * winningMult, 'he just won it all here');
  } else if (SUCCESS_RESULTS.has(ctx.playoffResult)) {
    add('stay', 0.18 * winningMult, 'this team is a real contender');
  } else if (ctx.playoffResult === 'Missed the playoffs' && winPct < 0.45) {
    add('leave', 0.18 * winningMult, 'he wants to play for a contender');
  } else if (winPct >= 0.6) {
    add('stay', 0.08 * winningMult, 'the team is winning');
  }

  // -- Role ----------------------------------------------------------------
  if (mpg >= rotationTarget * 0.9) {
    add('stay', 0.15 * roleMult, 'he has a full role here');
  } else if (mpg < rotationTarget * 0.5 && p.seasonStats.minutes > 0) {
    add('leave', 0.22 * roleMult, 'he wants a bigger role');
  }

  // -- Motivation ----------------------------------------------------------
  if (motivation === 'loyalty') {
    add('stay', 0.12, 'he is loyal to this team');
  } else if (motivation === 'security') {
    add('stay', 0.08, 'he values the guaranteed deal');
  }

  // -- Morale --------------------------------------------------------------
  const moraleScore = morale < 40 ? 40 - morale : morale >= 75 ? morale - 75 : 0;
  if (morale < 40) {
    add('leave', clamp(moraleScore / 100 + 0.1, 0.1, 0.25), 'he is unhappy in his current situation');
  } else if (morale >= 75) {
    add('stay', 0.1, 'he is happy here');
  }

  // -- Age -----------------------------------------------------------------
  if (p.age <= 24) {
    add('leave', 0.06, 'he is chasing upside and a bigger opportunity');
  } else if (p.age >= 34) {
    add('stay', 0.12, 'he values security and continuity');
  }

  const optsOut = leave > stay + 0.05;
  const pool = optsOut ? leaveReasons : stayReasons;
  const reason =
    pool.length > 0
      ? pool.reduce((a, b) => (b.weight > a.weight ? b : a)).text
      : optsOut
        ? 'testing free agency'
        : 'staying put';
  return { optsOut, reason };
}
