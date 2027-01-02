/**
 * Offseason screen model: phase list, help copy and money/height formatters.
 * Split from OffseasonScreen.tsx.
 */
import { MORALE_REFUSAL_THRESHOLD } from '../../engine/morale';
import { minimumSalaryFor, maxSalaryFor } from '../../engine/gmActions';
import type { OffseasonPhase, Player, Position } from '../../engine/types';

export const PHASES: { id: OffseasonPhase; label: string }[] = [
  { id: 'resign', label: 'Re-sign' },
  { id: 'lottery', label: 'Lottery' },
  { id: 'draft', label: 'Draft' },
  { id: 'freeAgency', label: 'Free Agency' },
];

export const POSITIONS: (Position | 'ALL')[] = ['ALL', 'PG', 'SG', 'SF', 'PF', 'C'];

export type HelpTopic = 'options' | 'resign' | 'freeAgency';

export interface LotteryRevealState {
  order: { teamId: string; pick: number; seedBefore: number }[];
  revealed: number;
}

export const HELP: Record<HelpTopic, { title: string; lines: string[] }> = {
  options: {
    title: 'Team Options',
    lines: [
      "These players' final season is a team option. Pick it up to keep them at their current salary; decline it and they become free agents.",
    ],
  },
  resign: {
    title: 'Re-signing',
    lines: [
      'Re-signing can take you over the cap. Make an offer: the player signs when the salary meets his asking price for that length — the price rises the further the offer is from the length he prefers.',
      `Unhappy players ask for more money, and at ${MORALE_REFUSAL_THRESHOLD} morale or below they refuse to re-sign. Players you don't re-sign become free agents and compete on the open market.`,
      `Every player also has a motivation: money, winning, stats, loyalty or security. A winning-first player will not re-sign with a losing team; a stats-first player stuck on the bench wants a bigger role.`,
    ],
  },
  freeAgency: {
    title: 'Free Agency',
    lines: [
      'Make an offer to a free agent — he decides when the next free-agency day is simulated, and weighs salary, role, continuity and contract length against rival offers. Players want a certain contract length; the ask rises the further the offer is from it.',
      `Unhappy players ask for more money, and at ${MORALE_REFUSAL_THRESHOLD} morale or below they refuse to sign. Over the cap, a signing must be a minimum deal, use the mid-level exception or a traded-player exception, or keep payroll within 115% of the cap (the first apron).`,
      'Motivation changes what a free agent values: winning-first players lean toward contenders, stats-first players toward a bigger role, loyal players toward their old team, and security-minded players toward longer deals.',
    ],
  },
};

export const fmtM = (n: number) => `$${(n / 1_000_000).toFixed(1)}M`;
export const fmtYears = (n: number) => `${n} year${n === 1 ? '' : 's'}`;
export const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const fmtHeight = (inches: number) => `${Math.floor(inches / 12)}'${inches % 12}"`;
/** Keeps a contract offer between the player's minimum and the league maximum. */
export const clampOfferSalary = (salary: number, player: Player, salaryCap: number) =>
  Math.max(
    minimumSalaryFor(player),
    Math.min(maxSalaryFor(salaryCap), Math.round(salary / 100_000) * 100_000)
  );
