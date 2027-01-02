import type { TeamMode } from '../../engine/scouting';
import type {
  DraftPickMarket,
  FutureDraftPick,
  PendingCpuTrade,
  PendingThreeTeamTrade,
  PendingTradeOffer,
  PendingUserTrade,
  PickProtection,
  Player,
  Team,
  TradeHistoryEntry,
} from '../../engine/types';
import type { ThreeTeamLeg, ThreeTeamTradeInput } from '../../engine/threeTeamTrades';
import type { Theme } from '../../theme';

/** Draft-time protection choices for an eligible user first-round pick. */
export interface PickProtectionDraft {
  range: number | 'lottery' | null;
  /** Protected drafts, 1 to 3 (from the pick's own year). */
  years: number;
  fallback: 'unprotected' | 'second';
}

export const PROTECTION_OPTIONS: { label: string; range: PickProtectionDraft['range'] }[] = [
  { label: 'None', range: null },
  { label: 'Top 4', range: 4 },
  { label: 'Top 8', range: 8 },
  { label: 'Top 12', range: 12 },
  { label: 'Lottery', range: 'lottery' },
];
export const PROTECTION_YEARS = [1, 2, 3];
export const PROTECTION_FALLBACKS: { label: string; value: PickProtectionDraft['fallback'] }[] = [
  { label: 'Then 1st', value: 'unprotected' },
  { label: 'Then 2nd', value: 'second' },
];

export function fmtMoney(amount: number): string {
  return `$${(amount / 1_000_000).toFixed(1)}M`;
}

/** True when `teamId` holds the swap right on another team's pick. */
export function isSwapRightFor(fp: FutureDraftPick, teamId: string): boolean {
  return fp.swap !== undefined && fp.swap.holderTeamId === teamId && fp.ownerTeamId !== teamId;
}

/** Draft-time protection choice built from a stored pick protection. */
export function protectionDraftFor(p: PickProtection, fp: FutureDraftPick): PickProtectionDraft {
  return {
    range: p.lottery ? 'lottery' : p.topN ?? null,
    years: Math.max(1, Math.min(3, p.throughYear - fp.seasonYear + 1)),
    fallback: p.fallback,
  };
}

export const MODE_DOT: Record<TeamMode, (t: Theme) => string> = {
  contending: (t) => t.success,
  buying: (t) => t.brand,
  selling: (t) => t.warning,
  rebuilding: (t) => t.danger,
};

export function formatProtection(p: PickProtection): string {
  const range = p.lottery ? 'Lottery' : `Top ${p.topN}`;
  const then = p.fallback === 'second' ? '2nd' : 'unprotected';
  return ` (${range} protected thru ${p.throughYear}, then ${then})`;
}

/** Props for the Trade screen (two-team and three-team trade builder). */
export interface TradeScreenProps {
  teams: Team[];
  players: Player[];
  futurePicks?: FutureDraftPick[];
  userTeamId: string;
  salaryCap: number;
  seasonYear?: number;
  /** Known draft order and class strength for the next draft, when available */
  draftMarket?: DraftPickMarket | null;
  /** Draft year in progress: picks in that draft are traded as-is, with no new protections or swaps. */
  lockedPickRightsSeasonYear?: number;
  /** True once the trade deadline has passed — proposing is disabled */
  tradeDeadlinePassed?: boolean;
  /** True during the offseason — trades may leave a team below the roster minimum */
  isOffseason?: boolean;
  /** First draft year the Stepien rule checks (current/past draft picks are ignored) */
  stepienFromYear?: number;
  /** Regular-season trade deadline game day (undefined during the offseason) */
  tradeDeadlineDay?: number;
  /** Current league game day for the deadline countdown */
  currentGameDay?: number;
  pendingOffer?: PendingTradeOffer | null;
  onRespondToOffer?: (accept: boolean) => { ok: boolean; error?: string };
  /** Pre-select assets on mount (e.g. "Trade for him" or Trade Finder from roster) */
  initialPartnerId?: string;
  /** Default partner when the screen opens with no explicit target (last partner used). */
  rememberedPartnerId?: string;
  /** Called when the GM picks a different partner team. */
  onRememberPartner?: (partnerId: string) => void;
  initialPartnerPlayerIds?: string[];
  initialUserPlayerIds?: string[];
  initialUserPickIds?: string[];
  initialPartnerPickIds?: string[];
  /** Pick ids that already carry a swap right for the partner (user grants) */
  initialUserPickSwapIds?: string[];
  /** Pick ids that already carry a swap right for the user (partner grants) */
  initialPartnerPickSwapIds?: string[];
  /** Protections the partner attaches to its own outgoing first-round picks */
  initialPartnerPickProtections?: Record<string, PickProtection>;
  /** Open in three-team mode with a Trade Finder package's legs pre-filled */
  initialThreeTeamTrade?: {
    teamIds: [string, string, string];
    legs: ThreeTeamLeg[];
    pickProtections?: Record<string, PickProtection>;
    pickSwaps?: Record<string, string>;
  };
  onExecuteTrade: (
    partnerTeamId: string,
    userOutgoingPlayerIds: string[],
    partnerOutgoingPlayerIds: string[],
    userOutgoingPickIds?: string[],
    partnerOutgoingPickIds?: string[],
    pickProtections?: Record<string, PickProtection>,
    pickSwaps?: Record<string, string>
  ) => { ok: boolean; error?: string; queued?: boolean; message?: string };
  /** Cloud/multiplayer leagues: user offers to CPU teams waiting for the next day sim. */
  pendingCpuTrades?: PendingCpuTrade[];
  onWithdrawPendingTrade?: (id: string) => void;
  /** User-to-user trade proposals on the shared snapshot. */
  pendingUserTrades?: PendingUserTrade[];
  onRespondUserTrade?: (id: string, accept: boolean) => { ok: boolean; error?: string };
  onWithdrawUserTrade?: (id: string) => void;
  pendingThreeTeamTrades?: PendingThreeTeamTrade[];
  onThreeTeamResponse?: (id: string, response: boolean | 'withdraw') => { ok: boolean; error?: string };
  /** Executes a three-team trade built on this screen (both CPU teams must accept it). */
  onExecuteThreeTeamTrade?: (input: ThreeTeamTradeInput) => { ok: boolean; error?: string; queued?: boolean };
  /** Completed trades involving the user's team, newest first. */
  tradeHistory?: TradeHistoryEntry[];
}

