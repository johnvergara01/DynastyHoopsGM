import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import { PlayerQuickView } from '../components/PlayerQuickView';
import { Button, Chip, EmptyState, Icon, ModalShell, Reveal } from '../components/ui';
import { TYPE, Theme, useTheme, withAlpha } from '../theme';
import { hapticSelection, hapticSuccess } from '../app/haptics';
import { ratingValueColor } from '../utils/grades';
import { TeamLogo } from '../components/TeamLogo';
import {
  buildTradeContext,
  buildTradeCounterOffer,
  encumberedPickKeys,
  evaluateDraftPickTradeValue,
  evaluatePickSwapValue,
  evaluateTradeAcceptance,
  getContractCapHit,
  getTeamPayroll,
  pickKey,
  playerTradeValue,
  validateTrade,
} from '../engine/gmActions';
import {
  scoutTeam,
  teamModeOf,
  TeamMode,
  TEAM_MODE_INFO,
} from '../engine/scouting';
import {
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
} from '../engine/types';
import {
  validateThreeTeamTrade,
  type ThreeTeamLeg,
  type ThreeTeamTradeInput,
} from '../engine/threeTeamTrades';
import { evaluateNoTradeConsent } from '../engine/noTradeClause';
import { isHumanTeam } from '../engine/teamControl';

interface TradeScreenProps {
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

/** Draft-time protection choices for an eligible user first-round pick. */
interface PickProtectionDraft {
  range: number | 'lottery' | null;
  /** Protected drafts, 1 to 3 (from the pick's own year). */
  years: number;
  fallback: 'unprotected' | 'second';
}

const PROTECTION_OPTIONS: { label: string; range: PickProtectionDraft['range'] }[] = [
  { label: 'None', range: null },
  { label: 'Top 4', range: 4 },
  { label: 'Top 8', range: 8 },
  { label: 'Top 12', range: 12 },
  { label: 'Lottery', range: 'lottery' },
];
const PROTECTION_YEARS = [1, 2, 3];
const PROTECTION_FALLBACKS: { label: string; value: PickProtectionDraft['fallback'] }[] = [
  { label: 'Then 1st', value: 'unprotected' },
  { label: 'Then 2nd', value: 'second' },
];

function fmtMoney(amount: number): string {
  return `$${(amount / 1_000_000).toFixed(1)}M`;
}

/** True when `teamId` holds the swap right on another team's pick. */
function isSwapRightFor(fp: FutureDraftPick, teamId: string): boolean {
  return fp.swap !== undefined && fp.swap.holderTeamId === teamId && fp.ownerTeamId !== teamId;
}

/** Draft-time protection choice built from a stored pick protection. */
function protectionDraftFor(p: PickProtection, fp: FutureDraftPick): PickProtectionDraft {
  return {
    range: p.lottery ? 'lottery' : p.topN ?? null,
    years: Math.max(1, Math.min(3, p.throughYear - fp.seasonYear + 1)),
    fallback: p.fallback,
  };
}

const MODE_DOT: Record<TeamMode, (t: Theme) => string> = {
  contending: (t) => t.success,
  buying: (t) => t.brand,
  selling: (t) => t.warning,
  rebuilding: (t) => t.danger,
};

export const TradeScreen: React.FC<TradeScreenProps> = ({
  teams,
  players,
  futurePicks = [],
  userTeamId,
  salaryCap,
  seasonYear = 2026,
  draftMarket = null,
  lockedPickRightsSeasonYear,
  tradeDeadlinePassed = false,
  isOffseason = false,
  tradeDeadlineDay,
  currentGameDay,
  pendingOffer = null,
  onRespondToOffer,
  initialPartnerId,
  rememberedPartnerId,
  onRememberPartner,
  initialPartnerPlayerIds,
  initialUserPlayerIds,
  initialUserPickIds,
  initialPartnerPickIds,
  initialUserPickSwapIds,
  initialPartnerPickSwapIds,
  initialPartnerPickProtections,
  initialThreeTeamTrade,
  onExecuteTrade,
  onExecuteThreeTeamTrade,
  pendingCpuTrades = [],
  onWithdrawPendingTrade,
  pendingThreeTeamTrades = [],
  onThreeTeamResponse,
  pendingUserTrades = [],
  onRespondUserTrade,
  onWithdrawUserTrade,
  tradeHistory = [],
}) => {
  const { theme, showValuations, showTradeDetails } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const otherTeams = useMemo(
    () => teams.filter((t) => t.id !== userTeamId),
    [teams, userTeamId]
  );
  // Trade partner picker lists franchises alphabetically by city name.
  const sortedOtherTeams = useMemo(
    () =>
      [...otherTeams].sort(
        (a, b) =>
          a.city.toLowerCase().localeCompare(b.city.toLowerCase()) ||
          a.name.toLowerCase().localeCompare(b.name.toLowerCase())
      ),
    [otherTeams]
  );

  // Three-team prefill from a three-team Trade Finder package. Derived once in
  // a lazy state initializer: the Trade tab mounts fresh whenever it opens
  // from the roster, and later renders should not rebuild the package.
  const [threePrefill] = useState(() => {
    const pkg = initialThreeTeamTrade;
    if (!pkg) return null;
    if (
      !pkg.teamIds.includes(userTeamId) ||
      pkg.teamIds[1] === userTeamId ||
      pkg.teamIds[2] === userTeamId
    ) {
      return null;
    }
    const [u, a, b] = pkg.teamIds;
    if (a === b || !otherTeams.some((t) => t.id === a) || !otherTeams.some((t) => t.id === b)) {
      return null;
    }
    const state = {
      userPlayers: [] as string[],
      partnerPlayers: [] as string[],
      thirdPlayers: [] as string[],
      userPicks: [] as string[],
      partnerPicks: [] as string[],
      thirdPicks: [] as string[],
      dest: {} as Record<string, string>,
      protections: {} as Record<string, PickProtectionDraft>,
      swaps: {} as Record<string, string>,
    };
    const slotOf = (teamId: string): 'user' | 'partner' | 'third' | null =>
      teamId === u ? 'user' : teamId === a ? 'partner' : teamId === b ? 'third' : null;
    const addPlayer = (slot: 'user' | 'partner' | 'third', id: string) => {
      if (slot === 'user') state.userPlayers.push(id);
      else if (slot === 'partner') state.partnerPlayers.push(id);
      else state.thirdPlayers.push(id);
    };
    const addPick = (slot: 'user' | 'partner' | 'third', id: string) => {
      if (slot === 'user') state.userPicks.push(id);
      else if (slot === 'partner') state.partnerPicks.push(id);
      else state.thirdPicks.push(id);
    };
    for (const leg of pkg.legs) {
      const slot = slotOf(leg.fromTeamId);
      if (!slot || !pkg.teamIds.includes(leg.toTeamId)) continue;
      for (const id of leg.playerIds) addPlayer(slot, id);
      for (const id of leg.pickIds) {
        addPick(slot, id);
        state.dest[id] = leg.toTeamId;
      }
    }
    for (const [id, p] of Object.entries(pkg.pickProtections ?? {})) {
      const fp = futurePicks.find((x) => x.id === id);
      if (!fp) continue;
      state.protections[id] = {
        range: p.lottery ? 'lottery' : p.topN ?? null,
        years: Math.max(1, Math.min(3, p.throughYear - fp.seasonYear + 1)),
        fallback: p.fallback,
      };
    }
    for (const [pickId, holder] of Object.entries(pkg.pickSwaps ?? {})) {
      const fp = futurePicks.find((x) => x.id === pickId);
      if (!fp) continue;
      const slot = slotOf(fp.ownerTeamId);
      if (!slot) continue;
      state.swaps[pickId] = holder;
      // Swap picks stay with their owner and are selected there so the chip shows.
      const list =
        slot === 'user'
          ? state.userPicks
          : slot === 'partner'
            ? state.partnerPicks
            : state.thirdPicks;
      if (!list.includes(pickId)) list.push(pickId);
    }
    return state;
  });
  // A pending CPU offer opens in the trade builder with its assets already
  // selected, so the GM can review the offer in context, adjust it or counter.
  // An explicit target (Trade Finder / "Trade for him") wins over the offer.
  const [offerPrefill] = useState(() => {
    if (initialThreeTeamTrade || initialPartnerId || !pendingOffer) return null;
    if (pendingOffer.toTeamId !== userTeamId) return null;
    const from = pendingOffer.fromTeamId;
    if (!otherTeams.some((t) => t.id === from)) return null;
    const playerById = new Map(players.map((p) => [p.id, p]));
    const pickById = new Map(futurePicks.map((fp) => [fp.id, fp]));
    const onRoster = (id: string, teamId: string) => playerById.get(id)?.teamId === teamId;
    const userPlayers = pendingOffer.userPlayerIds.filter((id) => onRoster(id, userTeamId));
    const partnerPlayers = pendingOffer.cpuPlayerIds.filter((id) => onRoster(id, from));
    const userPicks = pendingOffer.userPickIds.filter(
      (id) => pickById.get(id)?.ownerTeamId === userTeamId
    );
    const partnerPicks = pendingOffer.cpuPickIds.filter(
      (id) => pickById.get(id)?.ownerTeamId === from
    );
    const userSwapIds: string[] = [];
    const partnerSwapIds: string[] = [];
    for (const [pickId, holder] of Object.entries(pendingOffer.pickSwaps ?? {})) {
      const fp = pickById.get(pickId);
      if (!fp) continue;
      if (fp.ownerTeamId === from && holder === userTeamId) {
        // CPU grants a swap right on its own pick; the pick stays with the CPU.
        if (!partnerPicks.includes(pickId)) partnerPicks.push(pickId);
        partnerSwapIds.push(pickId);
      } else if (fp.ownerTeamId === userTeamId && holder === from) {
        if (!userPicks.includes(pickId)) userPicks.push(pickId);
        userSwapIds.push(pickId);
      }
    }
    const userProtections: Record<string, PickProtectionDraft> = {};
    const partnerProtections: Record<string, PickProtectionDraft> = {};
    for (const [pickId, prot] of Object.entries(pendingOffer.pickProtections ?? {})) {
      const fp = pickById.get(pickId);
      if (!fp) continue;
      if (fp.ownerTeamId === userTeamId && userPicks.includes(pickId)) {
        userProtections[pickId] = protectionDraftFor(prot, fp);
      } else if (fp.ownerTeamId === from && partnerPicks.includes(pickId)) {
        partnerProtections[pickId] = protectionDraftFor(prot, fp);
      }
    }
    if (
      userPlayers.length + partnerPlayers.length + userPicks.length + partnerPicks.length ===
      0
    ) {
      return null;
    }
    return {
      partnerId: from,
      userPlayers,
      partnerPlayers,
      userPicks,
      partnerPicks,
      userSwapIds,
      partnerSwapIds,
      userProtections,
      partnerProtections,
    };
  });
  const [partnerId, setPartnerId] = useState<string>(
    threePrefill
      ? initialThreeTeamTrade!.teamIds[1]
      : initialPartnerId && otherTeams.some((t) => t.id === initialPartnerId)
        ? initialPartnerId
        : offerPrefill
          ? offerPrefill.partnerId
          : rememberedPartnerId && otherTeams.some((t) => t.id === rememberedPartnerId)
            ? rememberedPartnerId
            : otherTeams[0]?.id ?? ''
  );
  const [userSelected, setUserSelected] = useState<string[]>(
    threePrefill
      ? threePrefill.userPlayers
      : initialUserPlayerIds ?? offerPrefill?.userPlayers ?? []
  );
  const [partnerSelected, setPartnerSelected] = useState<string[]>(
    threePrefill
      ? threePrefill.partnerPlayers
      : initialPartnerPlayerIds ?? offerPrefill?.partnerPlayers ?? []
  );
  const [userSelectedPicks, setUserSelectedPicks] = useState<string[]>(
    threePrefill
      ? threePrefill.userPicks
      : initialUserPickIds ?? offerPrefill?.userPicks ?? []
  );
  const [partnerSelectedPicks, setPartnerSelectedPicks] = useState<string[]>(
    threePrefill
      ? threePrefill.partnerPicks
      : initialPartnerPickIds ?? offerPrefill?.partnerPicks ?? []
  );
  // Protection chosen for the user's own selected first-round picks.
  const [userPickProtections, setUserPickProtections] = useState<
    Record<string, PickProtectionDraft>
  >(() => offerPrefill?.userProtections ?? {});
  // User picks whose swap rights go to the partner (the pick stays with the user).
  const [userPickSwaps, setUserPickSwaps] = useState<string[]>(
    offerPrefill?.userSwapIds ?? initialUserPickSwapIds ?? []
  );
  // Partner picks whose swap rights go to the user (the pick stays with the partner).
  const [partnerPickSwaps, setPartnerPickSwaps] = useState<string[]>(
    offerPrefill?.partnerSwapIds ?? initialPartnerPickSwapIds ?? []
  );
  // Protection chosen for the partner's own selected first-round picks.
  const [partnerPickProtections, setPartnerPickProtections] = useState<
    Record<string, PickProtectionDraft>
  >(() => {
    if (offerPrefill) return offerPrefill.partnerProtections;
    const out: Record<string, PickProtectionDraft> = {};
    for (const [id, p] of Object.entries(initialPartnerPickProtections ?? {})) {
      const fp = futurePicks.find((x) => x.id === id);
      if (!fp) continue;
      out[id] = protectionDraftFor(p, fp);
    }
    return out;
  });
  const [partnerPickerOpen, setPartnerPickerOpen] = useState(false);
  // Which partner slot the team picker modal is choosing for.
  const [pickerTarget, setPickerTarget] = useState<'partner' | 'third'>('partner');
  // Three-team mode: two partners, a third team's selection, and each selected
  // asset's destination (the other team that receives it).
  const [tradeMode, setTradeMode] = useState<'two' | 'three'>(threePrefill ? 'three' : 'two');
  const [historyOpen, setHistoryOpen] = useState(false);
  const sortedHistory = useMemo(
    () =>
      [...tradeHistory].sort(
        (a, b) => b.seasonYear - a.seasonYear || b.gameDay - a.gameDay
      ),
    [tradeHistory]
  );
  const [thirdPartnerId, setThirdPartnerId] = useState<string>(
    threePrefill ? initialThreeTeamTrade!.teamIds[2] : ''
  );
  const [thirdSelected, setThirdSelected] = useState<string[]>(
    threePrefill ? threePrefill.thirdPlayers : []
  );
  const [thirdSelectedPicks, setThirdSelectedPicks] = useState<string[]>(
    threePrefill ? threePrefill.thirdPicks : []
  );
  const [threeAssetTeam, setThreeAssetTeam] = useState<'user' | 'partner' | 'third'>('user');
  const [threeDest, setThreeDest] = useState<Record<string, string>>(
    threePrefill ? threePrefill.dest : {}
  );
  // Three-team protections (sender's own first-round picks) and swap rights
  // (a selected pick that stays with its owner in exchange for swap rights).
  const [threePickProtections, setThreePickProtections] = useState<
    Record<string, PickProtectionDraft>
  >(threePrefill ? threePrefill.protections : {});
  const [threePickSwaps, setThreePickSwaps] = useState<Record<string, string>>(
    threePrefill ? threePrefill.swaps : {}
  );
  const [scoutOpen, setScoutOpen] = useState(false);
  const [quickViewPlayer, setQuickViewPlayer] = useState<Player | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const activePartnerId = otherTeams.some((t) => t.id === partnerId)
    ? partnerId
    : otherTeams[0]?.id ?? '';

  const userTeam = teams.find((t) => t.id === userTeamId);
  const partnerTeam = teams.find((t) => t.id === activePartnerId);
  // GM-vs-GM offers go to the other player for a yes/no — the CPU acceptance
  // verdict and counter suggestions don't apply, so they're hidden below.
  const partnerIsHuman = isHumanTeam(partnerTeam, userTeamId);

  // Third team for three-team mode: must differ from the user and partner A.
  const thirdCandidates = useMemo(
    () => otherTeams.filter((t) => t.id !== activePartnerId),
    [otherTeams, activePartnerId]
  );
  const activeThirdId = thirdCandidates.some((t) => t.id === thirdPartnerId)
    ? thirdPartnerId
    : thirdCandidates[0]?.id ?? '';
  const thirdTeam = teams.find((t) => t.id === activeThirdId);
  // Team mode is derived from the full roster; compute it once per roster
  // change instead of for every picker row on each render.
  const teamModes = useMemo(() => {
    const modes = new Map<string, TeamMode>();
    for (const t of teams) {
      modes.set(t.id, teamModeOf(t, players, { salaryCap, futurePicks }));
    }
    return modes;
  }, [teams, players, salaryCap, futurePicks]);
  const thirdRoster = useMemo(
    () =>
      players
        .filter((p) => p.teamId === activeThirdId)
        .sort((a, b) => b.ratings.overall - a.ratings.overall),
    [players, activeThirdId]
  );
  // Picks with a swap right cannot be traded by their owner, but the team
  // holding the swap right can trade the right itself.
  const thirdOwnedPicks = useMemo(
    () =>
      futurePicks
        .filter(
          (fp) =>
            (fp.ownerTeamId === activeThirdId && fp.swap === undefined) ||
            isSwapRightFor(fp, activeThirdId)
        )
        .sort((a, b) => a.seasonYear - b.seasonYear || a.round - b.round),
    [futurePicks, activeThirdId]
  );
  const scout = useMemo(
    () => scoutTeam(activePartnerId, teams, players, { salaryCap, futurePicks }),
    [activePartnerId, teams, players, salaryCap, futurePicks]
  );

  const userRoster = useMemo(
    () =>
      players
        .filter((p) => p.teamId === userTeamId)
        .sort((a, b) => b.ratings.overall - a.ratings.overall),
    [players, userTeamId]
  );

  const partnerRoster = useMemo(
    () =>
      players
        .filter((p) => p.teamId === activePartnerId)
        .sort((a, b) => b.ratings.overall - a.ratings.overall),
    [players, activePartnerId]
  );

  const userOwnedPicks = useMemo(
    () =>
      futurePicks
        .filter(
          (fp) =>
            (fp.ownerTeamId === userTeamId && fp.swap === undefined) ||
            isSwapRightFor(fp, userTeamId)
        )
        .sort((a, b) => a.seasonYear - b.seasonYear || a.round - b.round),
    [futurePicks, userTeamId]
  );

  const partnerOwnedPicks = useMemo(
    () =>
      futurePicks
        .filter(
          (fp) =>
            (fp.ownerTeamId === activePartnerId && fp.swap === undefined) ||
            isSwapRightFor(fp, activePartnerId)
        )
        .sort((a, b) => a.seasonYear - b.seasonYear || a.round - b.round),
    [futurePicks, activePartnerId]
  );

  const teamAbbr = (id: string) => teams.find((t) => t.id === id)?.abbreviation ?? '???';

  const formatProtection = (p: PickProtection) => {
    const range = p.lottery ? 'Lottery' : `Top ${p.topN}`;
    const then = p.fallback === 'second' ? '2nd' : 'unprotected';
    return ` (${range} protected thru ${p.throughYear}, then ${then})`;
  };

  const formatPickLabel = (fp: FutureDraftPick) => {
    const via = fp.originalTeamId !== fp.ownerTeamId ? ` (via ${teamAbbr(fp.originalTeamId)})` : '';
    const prot = fp.protection ? formatProtection(fp.protection) : '';
    const sw = fp.swap
      ? ` (swap with ${teamAbbr(fp.swap.holderTeamId)} ${fp.seasonYear} 1st)`
      : '';
    return `${fp.seasonYear} R${fp.round}${via}${prot}${sw}`;
  };
  const formatSwapRightLabel = (fp: FutureDraftPick) =>
    `${fp.seasonYear} R1 swap right (${teamAbbr(fp.originalTeamId)} pick)`;

  // A protection can be attached only to the user's own unprotected
  // first-round pick. validateTrade checks the rollover chain and encumbrance.
  const canProtectPick = (fp: FutureDraftPick) =>
    fp.seasonYear !== lockedPickRightsSeasonYear &&
    fp.round === 1 &&
    fp.originalTeamId === userTeamId &&
    fp.ownerTeamId === userTeamId &&
    fp.protection === undefined &&
    fp.swap === undefined;

  // Any first-round pick the user owns (own or acquired) can carry swap rights
  // when the partner still owns its own unprotected first in the same draft.
  // Swap rights on a partner pick go the other way: the partner grants, the
  // user holds (the user must still own its own unprotected first).
  const encumbered = useMemo(() => encumberedPickKeys(futurePicks), [futurePicks]);
  const eligibleOwnFirst = (fp: FutureDraftPick, teamId: string) =>
    fp.seasonYear !== lockedPickRightsSeasonYear &&
    fp.round === 1 &&
    fp.originalTeamId === teamId &&
    fp.ownerTeamId === teamId &&
    fp.protection === undefined &&
    fp.swap === undefined &&
    !encumbered.has(pickKey(fp.seasonYear, 1, teamId));
  const canSwapPick = (fp: FutureDraftPick) =>
    fp.seasonYear !== lockedPickRightsSeasonYear &&
    fp.round === 1 &&
    fp.ownerTeamId === userTeamId &&
    fp.protection === undefined &&
    fp.swap === undefined &&
    !encumbered.has(pickKey(fp.seasonYear, 1, fp.originalTeamId)) &&
    fp.originalTeamId !== activePartnerId &&
    futurePicks.some(
      (p) => p.seasonYear === fp.seasonYear && eligibleOwnFirst(p, activePartnerId)
    );
  const canPartnerSwapPick = (fp: FutureDraftPick) =>
    eligibleOwnFirst(fp, activePartnerId) &&
    futurePicks.some((p) => p.seasonYear === fp.seasonYear && eligibleOwnFirst(p, userTeamId));

  const activeProtections = useMemo(() => {
    const out: Record<string, PickProtection> = {};
    for (const id of userSelectedPicks) {
      const draft = userPickProtections[id];
      if (!draft || draft.range === null) continue;
      const fp = futurePicks.find((p) => p.id === id);
      if (!fp || fp.seasonYear === lockedPickRightsSeasonYear) continue;
      out[id] = {
        ...(draft.range === 'lottery' ? { lottery: true } : { topN: draft.range }),
        throughYear: fp.seasonYear + draft.years - 1,
        fallback: draft.fallback,
      };
    }
    // The partner can also protect its own first-round picks it sends.
    for (const id of partnerSelectedPicks) {
      const draft = partnerPickProtections[id];
      if (!draft || draft.range === null) continue;
      const fp = futurePicks.find((p) => p.id === id);
      if (!fp || fp.seasonYear === lockedPickRightsSeasonYear) continue;
      out[id] = {
        ...(draft.range === 'lottery' ? { lottery: true } : { topN: draft.range }),
        throughYear: fp.seasonYear + draft.years - 1,
        fallback: draft.fallback,
      };
    }
    return out;
  }, [
    userSelectedPicks,
    userPickProtections,
    partnerSelectedPicks,
    partnerPickProtections,
    futurePicks,
    lockedPickRightsSeasonYear,
  ]);

  const activeSwaps = useMemo(() => {
    const out: Record<string, string> = {};
    for (const id of userSelectedPicks) {
      const fp = futurePicks.find((p) => p.id === id);
      if (fp?.seasonYear === lockedPickRightsSeasonYear) continue;
      if (userPickSwaps.includes(id) && !activeProtections[id]) {
        out[id] = activePartnerId;
      }
    }
    return out;
  }, [userSelectedPicks, userPickSwaps, activeProtections, activePartnerId, futurePicks, lockedPickRightsSeasonYear]);

  const outgoingUserPicks = useMemo(
    () => userSelectedPicks.filter((id) => activeSwaps[id] === undefined),
    [userSelectedPicks, activeSwaps]
  );
  const activePartnerSwaps = useMemo(() => {
    const out: Record<string, string> = {};
    for (const id of partnerSelectedPicks) {
      const fp = futurePicks.find((p) => p.id === id);
      if (fp?.seasonYear === lockedPickRightsSeasonYear) continue;
      if (partnerPickSwaps.includes(id) && !activeProtections[id]) out[id] = userTeamId;
    }
    return out;
  }, [partnerSelectedPicks, partnerPickSwaps, activeProtections, userTeamId, futurePicks, lockedPickRightsSeasonYear]);
  const outgoingPartnerPicks = useMemo(
    () => partnerSelectedPicks.filter((id) => activePartnerSwaps[id] === undefined),
    [partnerSelectedPicks, activePartnerSwaps]
  );
  const allSwaps = useMemo(
    () => ({ ...activeSwaps, ...activePartnerSwaps }),
    [activeSwaps, activePartnerSwaps]
  );

  const previewPicks = useMemo(
    () =>
      futurePicks.map((fp) => {
        const protection = activeProtections[fp.id];
        if (protection) return { ...fp, protection };
        const swapHolder = activeSwaps[fp.id];
        if (swapHolder) return { ...fp, swap: { holderTeamId: swapHolder } };
        const partnerSwapHolder = activePartnerSwaps[fp.id];
        if (partnerSwapHolder) return { ...fp, swap: { holderTeamId: partnerSwapHolder } };
        return fp;
      }),
    [futurePicks, activeProtections, activeSwaps, activePartnerSwaps]
  );

  // Shared trade context for the acceptance check below (built once per preview).
  const tradeCtx = useMemo(
    () => buildTradeContext(teams, players, previewPicks, seasonYear, salaryCap, draftMarket),
    [teams, players, previewPicks, seasonYear, salaryCap, draftMarket]
  );

  // Match the trade engine's cap math: over-36 deals count for less than the
  // nominal annual salary.
  const userOutgoingSalary = userRoster
    .filter((p) => userSelected.includes(p.id))
    .reduce((sum, p) => sum + getContractCapHit(p.contract), 0);

  const partnerOutgoingSalary = partnerRoster
    .filter((p) => partnerSelected.includes(p.id))
    .reduce((sum, p) => sum + getContractCapHit(p.contract), 0);

  const toggleUserPlayer = (id: string) => {
    hapticSelection();
    setFeedback(null);
    setUserSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const togglePartnerPlayer = (id: string) => {
    hapticSelection();
    setFeedback(null);
    setPartnerSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleUserPick = (id: string) => {
    hapticSelection();
    setFeedback(null);
    const pick = futurePicks.find((fp) => fp.id === id);
    const heldSwap = pick !== undefined && isSwapRightFor(pick, userTeamId);
    setUserSelectedPicks((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
    // A swap right held by the user is traded as a swap right (the pick stays).
    if (heldSwap) {
      setUserPickSwaps((prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      );
    }
  };

  const setPickProtection = (id: string, patch: Partial<PickProtectionDraft>) => {
    hapticSelection();
    setFeedback(null);
    if (patch.range !== undefined && patch.range !== null) {
      setUserPickSwaps((prev) => prev.filter((item) => item !== id));
    }
    setUserPickProtections((prev) => {
      const current = prev[id] ?? {
        range: null,
        years: 1,
        fallback: 'unprotected' as const,
      };
      const next = { ...current, ...patch };
      const out = { ...prev };
      if (next.range === null) delete out[id];
      else out[id] = next;
      return out;
    });
  };

  const togglePickSwap = (id: string) => {
    hapticSelection();
    setFeedback(null);
    setUserPickSwaps((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
    // A pick cannot carry both a protection and a swap right.
    setUserPickProtections((prev) => {
      const out = { ...prev };
      delete out[id];
      return out;
    });
  };

  const togglePartnerPick = (id: string) => {
    hapticSelection();
    setFeedback(null);
    const pick = futurePicks.find((fp) => fp.id === id);
    const heldSwap = pick !== undefined && isSwapRightFor(pick, activePartnerId);
    setPartnerSelectedPicks((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
    // A swap right held by the partner is traded as a swap right (the pick stays).
    if (heldSwap) {
      setPartnerPickSwaps((prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      );
    }
  };

  const togglePartnerSwap = (id: string) => {
    hapticSelection();
    setFeedback(null);
    setPartnerPickSwaps((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
    // A pick cannot carry both a protection and a swap right.
    setPartnerPickProtections((prev) => {
      const out = { ...prev };
      delete out[id];
      return out;
    });
  };

  const setPartnerPickProtection = (id: string, patch: Partial<PickProtectionDraft>) => {
    hapticSelection();
    setFeedback(null);
    if (patch.range !== undefined && patch.range !== null) {
      setPartnerPickSwaps((prev) => prev.filter((item) => item !== id));
    }
    setPartnerPickProtections((prev) => {
      const current = prev[id] ?? {
        range: null,
        years: 1,
        fallback: 'unprotected' as const,
      };
      const next = { ...current, ...patch };
      const out = { ...prev };
      if (next.range === null) delete out[id];
      else out[id] = next;
      return out;
    });
  };

  const handleSelectPartner = (id: string) => {
    hapticSelection();
    setPartnerId(id);
    onRememberPartner?.(id);
    // A team cannot be both partners: drop the third team if it collides.
    if (id === thirdPartnerId) setThirdPartnerId('');
    setPartnerSelected([]);
    setPartnerSelectedPicks([]);
    setUserPickSwaps([]);
    setPartnerPickSwaps([]);
    setPartnerPickProtections({});
    setThirdSelected([]);
    setThirdSelectedPicks([]);
    setThreeDest({});
    setThreePickProtections({});
    setThreePickSwaps({});
    setFeedback(null);
  };

  const handleSubmitTrade = () => {
    const res = onExecuteTrade(
      activePartnerId,
      userSelected,
      partnerSelected,
      outgoingUserPicks,
      outgoingPartnerPicks,
      activeProtections,
      allSwaps
    );
    if (res.ok) {
      hapticSuccess();
      setUserSelected([]);
      setPartnerSelected([]);
      setUserSelectedPicks([]);
      setPartnerSelectedPicks([]);
      setUserPickProtections({});
      setUserPickSwaps([]);
      setPartnerPickSwaps([]);
      setPartnerPickProtections({});
      setFeedback({
        type: 'ok',
        text:
          res.message ??
          (res.queued
            ? 'Trade submitted — the CPU answers at the start of the next day.'
            : 'Trade completed! Rosters and draft picks updated.'),
      });
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Trade rejected.' });
    }
  };

  const userPayroll = useMemo(
    () => getTeamPayroll(userTeamId, players, teams),
    [userTeamId, players, teams]
  );
  const partnerPayroll = useMemo(
    () => getTeamPayroll(activePartnerId, players, teams),
    [activePartnerId, players, teams]
  );

  // Estimated package values using the same math as the CPU acceptance check
  const pickValue = useCallback(
    (fp: FutureDraftPick) =>
      evaluateDraftPickTradeValue(fp, teams, seasonYear, undefined, undefined, draftMarket),
    [teams, seasonYear, draftMarket]
  );
  const previewPickById = useMemo(
    () => new Map(previewPicks.map((fp) => [fp.id, fp])),
    [previewPicks]
  );
  const futurePickById = useMemo(
    () => new Map(futurePicks.map((fp) => [fp.id, fp])),
    [futurePicks]
  );
  const userValue = useMemo(() => {
    const selected = new Set(userSelected);
    const pickIds = new Set(outgoingUserPicks);
    return (
      userRoster
        .filter((p) => selected.has(p.id))
        .reduce((s, p) => s + playerTradeValue(p), 0) +
      userOwnedPicks
        .filter((fp) => pickIds.has(fp.id))
        .reduce((s, fp) => s + pickValue(previewPickById.get(fp.id) ?? fp), 0) +
      Object.keys(activeSwaps).reduce((s, pickId) => {
        const fp = futurePickById.get(pickId);
        return (
          s +
          (fp ? evaluatePickSwapValue(fp, activePartnerId, previewPicks, teams, seasonYear, undefined, draftMarket) : 0)
        );
      }, 0) +
      Object.keys(activePartnerSwaps).reduce((s, pickId) => {
        const fp = futurePickById.get(pickId);
        return s + (fp ? evaluatePickSwapValue(fp, userTeamId, previewPicks, teams, seasonYear, undefined, draftMarket) : 0);
      }, 0)
    );
  }, [
    userRoster,
    userSelected,
    userOwnedPicks,
    outgoingUserPicks,
    pickValue,
    previewPickById,
    futurePickById,
    activeSwaps,
    activePartnerSwaps,
    activePartnerId,
    previewPicks,
    teams,
    seasonYear,
    userTeamId,
    draftMarket,
  ]);
  const partnerValue = useMemo(() => {
    const selected = new Set(partnerSelected);
    const pickIds = new Set(outgoingPartnerPicks);
    return (
      partnerRoster
        .filter((p) => selected.has(p.id))
        .reduce((s, p) => s + playerTradeValue(p), 0) +
      partnerOwnedPicks
        .filter((fp) => pickIds.has(fp.id))
        .reduce((s, fp) => s + pickValue(previewPickById.get(fp.id) ?? fp), 0) +
      Object.keys(activePartnerSwaps).reduce((s, pickId) => {
        const fp = futurePickById.get(pickId);
        return s + (fp ? evaluatePickSwapValue(fp, userTeamId, previewPicks, teams, seasonYear, undefined, draftMarket) : 0);
      }, 0)
    );
  }, [
    partnerRoster,
    partnerSelected,
    partnerOwnedPicks,
    outgoingPartnerPicks,
    pickValue,
    previewPickById,
    futurePickById,
    activePartnerSwaps,
    previewPicks,
    teams,
    seasonYear,
    userTeamId,
    draftMarket,
  ]);
  const hasOffer = userValue > 0 && partnerValue > 0;
  // Acceptance valuation keeps the pre-trade swap holders so a traded swap
  // right counts as outgoing value for the team that gives it up.
  const acceptancePicks = useMemo(
    () =>
      futurePicks.map((fp) => {
        const protection = activeProtections[fp.id];
        return protection ? { ...fp, protection } : fp;
      }),
    [futurePicks, activeProtections]
  );
  // Same acceptance function executeTrade uses (shared engine rule): value
  // in/out from the partner's perspective, core/star protection, contracts,
  // age/injury risk, pick timing and team direction.
  const acceptance = useMemo(
    () =>
      evaluateTradeAcceptance(
        activePartnerId,
        userSelected,
        outgoingUserPicks,
        partnerSelected,
        outgoingPartnerPicks,
        players,
        teams,
        acceptancePicks,
        seasonYear,
        salaryCap,
        tradeCtx,
        allSwaps
      ),
    [
      activePartnerId,
      userSelected,
      outgoingUserPicks,
      partnerSelected,
      outgoingPartnerPicks,
      players,
      teams,
      acceptancePicks,
      seasonYear,
      salaryCap,
      tradeCtx,
      allSwaps,
    ]
  );
  const partnerReceives = acceptance.incoming;
  const partnerGives = acceptance.outgoing;
  const likelyAccepted = hasOffer && acceptance.accepted;
  const anySelection =
    userSelected.length +
      outgoingUserPicks.length +
      Object.keys(activeSwaps).length +
      Object.keys(activePartnerSwaps).length +
      partnerSelected.length +
      outgoingPartnerPicks.length >
    0;
  // Same hard rules executeTrade enforces — surfaced as a warning pre-proposal
  const tradeError = useMemo(
    () =>
      validateTrade(
        userTeamId,
        activePartnerId,
        userSelected,
        partnerSelected,
        players,
        teams,
        futurePicks,
        outgoingUserPicks,
        outgoingPartnerPicks,
        salaryCap,
        activeProtections,
        allSwaps,
        undefined,
        isOffseason
      ),
    [
      userTeamId,
      activePartnerId,
      userSelected,
      partnerSelected,
      players,
      teams,
      futurePicks,
      outgoingUserPicks,
      outgoingPartnerPicks,
      salaryCap,
      activeProtections,
      allSwaps,
      isOffseason,
    ]
  );
  // No-trade clause preview: how each NTC player feels about his destination.
  const ntcNotes = useMemo(() => {
    const notes: { name: string; approved: boolean; reason: string }[] = [];
    for (const id of userSelected) {
      const p = players.find((x) => x.id === id);
      if (!p?.contract.noTrade) continue;
      const c = evaluateNoTradeConsent(p, userTeamId, activePartnerId, teams, players);
      if (c) notes.push({ name: `${p.firstName} ${p.lastName}`, ...c });
    }
    for (const id of partnerSelected) {
      const p = players.find((x) => x.id === id);
      if (!p?.contract.noTrade) continue;
      const c = evaluateNoTradeConsent(p, activePartnerId, userTeamId, teams, players);
      if (c) notes.push({ name: `${p.firstName} ${p.lastName}`, ...c });
    }
    return notes;
  }, [
    userSelected,
    partnerSelected,
    players,
    teams,
    userTeamId,
    activePartnerId,
  ]);
  // A declined offer gets a counter: the cheapest user add-ons that make the
  // partner accept. Null when no simple add-on works (e.g. a core piece ask).
  const counter = useMemo(
    () =>
      tradeError || !hasOffer || likelyAccepted
        ? null
        : buildTradeCounterOffer(
            userTeamId,
            activePartnerId,
            userSelected,
            partnerSelected,
            outgoingUserPicks,
            outgoingPartnerPicks,
            players,
            teams,
            previewPicks,
            seasonYear,
            salaryCap,
            draftMarket,
            isOffseason
          ),
    [
      tradeError,
      hasOffer,
      likelyAccepted,
      userTeamId,
      activePartnerId,
      userSelected,
      partnerSelected,
      outgoingUserPicks,
      outgoingPartnerPicks,
      players,
      teams,
      previewPicks,
      seasonYear,
      salaryCap,
      draftMarket,
      isOffseason,
    ]
  );
  const applyCounter = () => {
    if (!counter) return;
    hapticSelection();
    setFeedback(null);
    setUserSelected(counter.userPlayerIds);
    setUserSelectedPicks(counter.userPickIds);
  };
  const canPropose =
    !tradeDeadlinePassed &&
    userSelected.length + outgoingUserPicks.length + Object.keys(activeSwaps).length > 0 &&
    partnerSelected.length +
      outgoingPartnerPicks.length +
      Object.keys(activePartnerSwaps).length >
      0 &&
    !tradeError;

  // ---- Three-team mode -----------------------------------------------------
  const threeTeamsValid =
    Boolean(activePartnerId && activeThirdId) &&
    activePartnerId !== activeThirdId &&
    activePartnerId !== userTeamId &&
    activeThirdId !== userTeamId;
  const threeTeamIds = useMemo<[string, string, string]>(
    () => [userTeamId, activePartnerId, activeThirdId],
    [userTeamId, activePartnerId, activeThirdId]
  );
  // The other two teams an asset from `fromTeamId` can go to.
  const threeDestinations = (fromTeamId: string) =>
    threeTeamIds.filter((id) => id !== fromTeamId && id !== '');
  const destFor = (id: string, fromTeamId: string): string => {
    const others = threeDestinations(fromTeamId);
    const chosen = threeDest[id];
    return chosen && others.includes(chosen) ? chosen : others[0] ?? '';
  };
  const setDest = (id: string, toTeamId: string) => {
    hapticSelection();
    setFeedback(null);
    setThreeDest((prev) => ({ ...prev, [id]: toTeamId }));
  };
  // Teams that can receive swap rights on a pick that stays with its owner:
  // both must be in the deal and own an unprotected first in the same draft.
  const threeSwapHoldersFor = (fp: FutureDraftPick, ownerTeamId: string): string[] => {
    if (fp.seasonYear === lockedPickRightsSeasonYear) return [];
    if (fp.round !== 1 || fp.protection !== undefined || fp.swap !== undefined) return [];
    if (fp.ownerTeamId !== ownerTeamId) return [];
    if (encumbered.has(pickKey(fp.seasonYear, 1, fp.originalTeamId))) return [];
    return threeTeamIds.filter(
      (id) =>
        id !== '' &&
        id !== ownerTeamId &&
        futurePicks.some((own) => own.seasonYear === fp.seasonYear && eligibleOwnFirst(own, id))
    );
  };
  const threeSelectedPicksAll = useMemo(
    () => [...userSelectedPicks, ...partnerSelectedPicks, ...thirdSelectedPicks],
    [userSelectedPicks, partnerSelectedPicks, thirdSelectedPicks]
  );
  const threeActiveProtections = useMemo(() => {
    const out: Record<string, PickProtection> = {};
    for (const id of threeSelectedPicksAll) {
      const draft = threePickProtections[id];
      if (!draft || draft.range === null) continue;
      const fp = futurePicks.find((p) => p.id === id);
      if (!fp || fp.seasonYear === lockedPickRightsSeasonYear) continue;
      out[id] = {
        ...(draft.range === 'lottery' ? { lottery: true } : { topN: draft.range }),
        throughYear: fp.seasonYear + draft.years - 1,
        fallback: draft.fallback,
      };
    }
    return out;
  }, [threeSelectedPicksAll, threePickProtections, futurePicks, lockedPickRightsSeasonYear]);
  const threeActiveSwaps = useMemo(() => {
    const out: Record<string, string> = {};
    for (const id of threeSelectedPicksAll) {
      // A swap right held by the selecting team is sent to the chosen team.
      const fp = futurePicks.find((p) => p.id === id);
      if (fp?.seasonYear === lockedPickRightsSeasonYear) continue;
      if (fp?.swap) {
        const sender = fp.swap.holderTeamId;
        const others = threeTeamIds.filter((tid) => tid !== sender && tid !== '');
        const chosen = threeDest[id];
        const dest = chosen && others.includes(chosen) ? chosen : others[0];
        if (dest && threeTeamIds.includes(sender) && dest !== sender) out[id] = dest;
        continue;
      }
      const holder = threePickSwaps[id];
      if (holder && !threeActiveProtections[id]) out[id] = holder;
    }
    return out;
  }, [
    threeSelectedPicksAll,
    threePickSwaps,
    threeActiveProtections,
    futurePicks,
    threeTeamIds,
    threeDest,
    lockedPickRightsSeasonYear,
  ]);
  // Swap picks stay with their owner: they are not sent in the deal.
  const outgoingUserPicksThree = useMemo(
    () => userSelectedPicks.filter((id) => !threeActiveSwaps[id]),
    [userSelectedPicks, threeActiveSwaps]
  );
  const outgoingPartnerPicksThree = useMemo(
    () => partnerSelectedPicks.filter((id) => !threeActiveSwaps[id]),
    [partnerSelectedPicks, threeActiveSwaps]
  );
  const outgoingThirdPicksThree = useMemo(
    () => thirdSelectedPicks.filter((id) => !threeActiveSwaps[id]),
    [thirdSelectedPicks, threeActiveSwaps]
  );
  const threePreviewPicks = useMemo(
    () =>
      futurePicks.map((fp) => {
        const protection = threeActiveProtections[fp.id];
        if (protection) return { ...fp, protection };
        const swapHolder = threeActiveSwaps[fp.id];
        if (swapHolder) return { ...fp, swap: { holderTeamId: swapHolder } };
        return fp;
      }),
    [futurePicks, threeActiveProtections, threeActiveSwaps]
  );
  const threeAcceptancePicks = useMemo(
    () =>
      futurePicks.map((fp) => {
        const protection = threeActiveProtections[fp.id];
        return protection ? { ...fp, protection } : fp;
      }),
    [futurePicks, threeActiveProtections]
  );
  const threeTradeCtx = useMemo(
    () => buildTradeContext(teams, players, threePreviewPicks, seasonYear, salaryCap, draftMarket),
    [teams, players, threePreviewPicks, seasonYear, salaryCap, draftMarket]
  );
  const threeLegs = useMemo<ThreeTeamLeg[]>(() => {
    if (!threeTeamsValid) return [];
    const sources = [
      { teamId: userTeamId, playerIds: userSelected, pickIds: outgoingUserPicksThree },
      { teamId: activePartnerId, playerIds: partnerSelected, pickIds: outgoingPartnerPicksThree },
      { teamId: activeThirdId, playerIds: thirdSelected, pickIds: outgoingThirdPicksThree },
    ];
    const legs = new Map<string, ThreeTeamLeg>();
    for (const src of sources) {
      const others = threeTeamIds.filter((id) => id !== src.teamId);
      const add = (kind: 'player' | 'pick', id: string) => {
        const chosen = threeDest[id];
        const dest = chosen && others.includes(chosen) ? chosen : others[0];
        const key = `${src.teamId}>${dest}`;
        let leg = legs.get(key);
        if (!leg) {
          leg = { fromTeamId: src.teamId, toTeamId: dest, playerIds: [], pickIds: [] };
          legs.set(key, leg);
        }
        if (kind === 'player') leg.playerIds.push(id);
        else leg.pickIds.push(id);
      };
      for (const id of src.playerIds) add('player', id);
      for (const id of src.pickIds) add('pick', id);
    }
    return Array.from(legs.values());
  }, [
    threeTeamsValid,
    threeTeamIds,
    userTeamId,
    activePartnerId,
    activeThirdId,
    userSelected,
    outgoingUserPicksThree,
    partnerSelected,
    outgoingPartnerPicksThree,
    thirdSelected,
    outgoingThirdPicksThree,
    threeDest,
  ]);
  const threeHasAny =
    userSelected.length +
      userSelectedPicks.length +
      partnerSelected.length +
      partnerSelectedPicks.length +
      thirdSelected.length +
      thirdSelectedPicks.length >
    0;
  const threeError = useMemo(() => {
    if (!threeTeamsValid || !threeHasAny) return null;
    return validateThreeTeamTrade(
      {
        teamIds: threeTeamIds,
        legs: threeLegs,
        ...(Object.keys(threeActiveProtections).length > 0
          ? { pickProtections: threeActiveProtections }
          : {}),
        ...(Object.keys(threeActiveSwaps).length > 0 ? { pickSwaps: threeActiveSwaps } : {}),
      },
      players,
      teams,
      futurePicks,
      salaryCap,
      undefined,
      isOffseason
    );
  }, [
    threeTeamsValid,
    threeHasAny,
    threeTeamIds,
    threeLegs,
    threeActiveProtections,
    threeActiveSwaps,
    players,
    teams,
    futurePicks,
    salaryCap,
    isOffseason,
  ]);
  // Acceptance verdicts for the two CPU partners (the shared engine rule).
  const threeVerdicts = useMemo(() => {
    if (!threeTeamsValid || !threeHasAny) return [];
    const out: {
      teamId: string;
      accepted: boolean;
      reasons: string[];
      received: number;
      sent: number;
    }[] = [];
    for (const teamId of [activePartnerId, activeThirdId]) {
      const team = teams.find((t) => t.id === teamId);
      if (!team || (team.ownerUserId && !team.cpuAutopilot)) continue;
      const incomingPlayers = threeLegs
        .filter((l) => l.toTeamId === teamId)
        .flatMap((l) => l.playerIds);
      const incomingPicks = threeLegs
        .filter((l) => l.toTeamId === teamId)
        .flatMap((l) => l.pickIds);
      const outgoingPlayers = threeLegs
        .filter((l) => l.fromTeamId === teamId)
        .flatMap((l) => l.playerIds);
      const outgoingPicks = threeLegs
        .filter((l) => l.fromTeamId === teamId)
        .flatMap((l) => l.pickIds);
      const acc = evaluateTradeAcceptance(
        teamId,
        incomingPlayers,
        incomingPicks,
        outgoingPlayers,
        outgoingPicks,
        players,
        teams,
        threeAcceptancePicks,
        seasonYear,
        salaryCap,
        threeTradeCtx,
        threeActiveSwaps
      );
      out.push({
        teamId,
        accepted: acc.accepted,
        reasons: acc.reasons,
        received: acc.incoming,
        sent: acc.outgoing,
      });
    }
    return out;
  }, [
    threeTeamsValid,
    threeHasAny,
    activePartnerId,
    activeThirdId,
    threeLegs,
    teams,
    players,
    threeAcceptancePicks,
    seasonYear,
    salaryCap,
    threeTradeCtx,
    threeActiveSwaps,
  ]);
  const canProposeThree =
    !tradeDeadlinePassed &&
    threeTeamsValid &&
    threeHasAny &&
    !threeError &&
    threeVerdicts.every((v) => v.accepted);

  const toggleThirdPlayer = (id: string) => {
    hapticSelection();
    setFeedback(null);
    setThreeDest((prev) => {
      const out = { ...prev };
      delete out[id];
      return out;
    });
    setThirdSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };
  const toggleThirdPick = (id: string) => {
    hapticSelection();
    setFeedback(null);
    setThreeDest((prev) => {
      const out = { ...prev };
      delete out[id];
      return out;
    });
    setThirdSelectedPicks((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };
  const handleSelectThirdPartner = (id: string) => {
    hapticSelection();
    setThirdPartnerId(id);
    setThirdSelected([]);
    setThirdSelectedPicks([]);
    setThreeDest({});
    setThreePickProtections({});
    setThreePickSwaps({});
    setFeedback(null);
  };
  const setThreePickProtection = (id: string, patch: Partial<PickProtectionDraft>) => {
    hapticSelection();
    setFeedback(null);
    if (patch.range !== undefined && patch.range !== null) {
      setThreePickSwaps((prev) => {
        if (!(id in prev)) return prev;
        const out = { ...prev };
        delete out[id];
        return out;
      });
    }
    setThreePickProtections((prev) => {
      const current = prev[id] ?? {
        range: null,
        years: 1,
        fallback: 'unprotected' as const,
      };
      const next = { ...current, ...patch };
      const out = { ...prev };
      if (next.range === null) delete out[id];
      else out[id] = next;
      return out;
    });
  };
  const toggleThreePickSwap = (id: string, holderId: string) => {
    hapticSelection();
    setFeedback(null);
    setThreePickSwaps((prev) => {
      const out = { ...prev };
      if (out[id] === holderId) delete out[id];
      else out[id] = holderId;
      return out;
    });
    // A pick cannot carry both a protection and a swap right.
    setThreePickProtections((prev) => {
      if (!(id in prev)) return prev;
      const out = { ...prev };
      delete out[id];
      return out;
    });
  };
  const switchTradeMode = (mode: 'two' | 'three') => {
    if (mode === tradeMode) return;
    hapticSelection();
    setTradeMode(mode);
    setUserSelected([]);
    setPartnerSelected([]);
    setThirdSelected([]);
    setUserSelectedPicks([]);
    setPartnerSelectedPicks([]);
    setThirdSelectedPicks([]);
    setUserPickProtections({});
    setUserPickSwaps([]);
    setPartnerPickSwaps([]);
    setPartnerPickProtections({});
    setThreeDest({});
    setThreePickProtections({});
    setThreePickSwaps({});
    setFeedback(null);
  };
  const handleSubmitThreeTeamTrade = () => {
    if (!onExecuteThreeTeamTrade) return;
    const res = onExecuteThreeTeamTrade({
      teamIds: threeTeamIds,
      legs: threeLegs,
      ...(Object.keys(threeActiveProtections).length > 0
        ? { pickProtections: threeActiveProtections }
        : {}),
      ...(Object.keys(threeActiveSwaps).length > 0 ? { pickSwaps: threeActiveSwaps } : {}),
    });
    if (res.ok) {
      hapticSuccess();
      setUserSelected([]);
      setPartnerSelected([]);
      setThirdSelected([]);
      setUserSelectedPicks([]);
      setPartnerSelectedPicks([]);
      setThirdSelectedPicks([]);
      setThreeDest({});
      setThreePickProtections({});
      setThreePickSwaps({});
      setFeedback({
        type: 'ok',
        text: res.queued ? 'Three-team proposal queued for the next league tick.' : 'Three-team trade completed! Rosters and draft picks updated.',
      });
    } else {
      setFeedback({ type: 'err', text: res.error ?? 'Trade rejected.' });
    }
  };
  // Names for one three-team leg line.
  const threeLegLabel = (leg: ThreeTeamLeg): string => {
    const names = [
      ...leg.playerIds.map((id) => {
        const p = players.find((x) => x.id === id);
        return p ? `${p.firstName} ${p.lastName}` : id;
      }),
      ...leg.pickIds.map((id) => {
        const fp = threePreviewPicks.find((x) => x.id === id);
        return fp ? formatPickLabel(fp) : 'pick';
      }),
    ];
    return names.join(', ');
  };
  const threeActiveSelectionCount = (slot: 'user' | 'partner' | 'third'): number => {
    if (slot === 'user') return userSelected.length + userSelectedPicks.length;
    if (slot === 'partner') return partnerSelected.length + partnerSelectedPicks.length;
    return thirdSelected.length + thirdSelectedPicks.length;
  };
  const canSubmitTrade = tradeMode === 'two' ? canPropose : canProposeThree;
  // Destination chips for a selected asset in three-team mode.
  const renderDestChips = (assetId: string, fromTeamId: string) => {
    const current = destFor(assetId, fromTeamId);
    return (
      <View style={styles.protectionRow}>
        {threeDestinations(fromTeamId).map((id) => {
          const active = current === id;
          return (
            <Pressable
              key={id}
              style={({ pressed }) => [
                        styles.protectionChip,
                        active && styles.protectionChipActive,
                        pressed && styles.pressed,
                      ]}
              onPress={() => setDest(assetId, id)}
            >
              <Text
                style={[styles.protectionChipText, active && styles.protectionChipTextActive]}
              >
                To {id === userTeamId ? 'You' : teamAbbr(id)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    );
  };
  const renderThreePlayer = (
    p: Player,
    fromTeamId: string,
    selected: boolean,
    onToggle: () => void
  ) => (
    <View key={p.id}>
      <Pressable
        style={({ pressed }) => [
          styles.playerCard,
          selected && styles.playerCardSelected,
          pressed && styles.pressed,
        ]}
        onPress={onToggle}
        onLongPress={() => setQuickViewPlayer(p)}
      >
        <View style={styles.playerRowTop}>
          <Text style={styles.playerName} numberOfLines={1}>
            {p.firstName.charAt(0)}. {p.lastName}
          </Text>
          <Text style={[styles.playerOvr, { color: ratingValueColor(p.ratings.overall) }]}>
            {p.ratings.overall}
          </Text>
        </View>
        <Text style={styles.playerMeta}>
          {p.position} · {p.contract.noTrade ? 'NTC · ' : ''}{p.contract.twoWay ? '2W · ' : ''}{fmtMoney(p.contract.annualSalary)} (
          {p.contract.yearsRemaining}y)
          {showValuations ? ` · ~${Math.round(playerTradeValue(p))}` : ''}
        </Text>
      </Pressable>
      {selected && renderDestChips(p.id, fromTeamId)}
    </View>
  );
  const renderThreePick = (
    fp: FutureDraftPick,
    fromTeamId: string,
    selected: boolean,
    onToggle: () => void
  ) => {
    const previewPick = threePreviewPicks.find((x) => x.id === fp.id) ?? fp;
    const heldSwap = isSwapRightFor(fp, fromTeamId);
    const swapHolder = threeActiveSwaps[fp.id];
    const swapOn = swapHolder !== undefined && !heldSwap;
    const protectable = eligibleOwnFirst(fp, fromTeamId);
    const swapHolders = threeSwapHoldersFor(fp, fromTeamId);
    const draft = threePickProtections[fp.id];
    const chosenRange = draft?.range ?? null;
    const chosenYears = draft?.years ?? 1;
    const chosenFallback = draft?.fallback ?? 'unprotected';
    return (
      <View key={fp.id}>
        <Pressable
          style={({ pressed }) => [
            styles.pickCard,
            selected && styles.pickCardSelected,
            pressed && styles.pressed,
          ]}
          onPress={onToggle}
        >
          <Text style={styles.pickName}>
            {heldSwap ? formatSwapRightLabel(previewPick) : formatPickLabel(previewPick)}
          </Text>
          <Text style={styles.pickMeta}>
            {fp.round === 1 ? '1st Round' : '2nd Round'}
            {heldSwap ? ' · Swap right' : ''}
            {showValuations
              ? ` · ~${Math.round(
                  heldSwap
                    ? evaluatePickSwapValue(fp, fromTeamId, threePreviewPicks, teams, seasonYear, undefined, draftMarket)
                    : pickValue(previewPick)
                )}`
              : ''}
          </Text>
        </Pressable>
        {selected && !swapOn && renderDestChips(fp.id, fromTeamId)}
        {selected && !swapOn && (protectable || swapHolders.length > 0) && (
          <View>
            <View style={styles.protectionRow}>
              {protectable &&
                PROTECTION_OPTIONS.filter(
                  (opt) => !(opt.range === 12 && fp.seasonYear >= 2027)
                ).map((opt) => {
                  const active = chosenRange === opt.range;
                  return (
                    <Pressable
                      key={opt.label}
                      style={({ pressed }) => [
                        styles.protectionChip,
                        active && styles.protectionChipActive,
                        pressed && styles.pressed,
                      ]}
                      onPress={() => setThreePickProtection(fp.id, { range: opt.range })}
                    >
                      <Text
                        style={[
                          styles.protectionChipText,
                          active && styles.protectionChipTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              {swapHolders.map((holderId) => (
                <Pressable
                  key={`swap-${holderId}`}
                  style={({ pressed }) => [styles.protectionChip, pressed && styles.pressed]}
                  onPress={() => toggleThreePickSwap(fp.id, holderId)}
                >
                  <Text style={styles.protectionChipText}>
                    Swap to {holderId === userTeamId ? 'You' : teamAbbr(holderId)}
                  </Text>
                </Pressable>
              ))}
            </View>
            {chosenRange !== null && (
              <View style={styles.protectionRow}>
                {PROTECTION_YEARS.map((years) => {
                  const active = chosenYears === years;
                  return (
                    <Pressable
                      key={years}
                      style={({ pressed }) => [
                        styles.protectionChip,
                        active && styles.protectionChipActive,
                        pressed && styles.pressed,
                      ]}
                      onPress={() => setThreePickProtection(fp.id, { years })}
                    >
                      <Text
                        style={[
                          styles.protectionChipText,
                          active && styles.protectionChipTextActive,
                        ]}
                      >
                        thru {fp.seasonYear + years - 1}
                      </Text>
                    </Pressable>
                  );
                })}
                {PROTECTION_FALLBACKS.map((fb) => {
                  const active = chosenFallback === fb.value;
                  return (
                    <Pressable
                      key={fb.value}
                      style={({ pressed }) => [
                        styles.protectionChip,
                        active && styles.protectionChipActive,
                        pressed && styles.pressed,
                      ]}
                      onPress={() => setThreePickProtection(fp.id, { fallback: fb.value })}
                    >
                      <Text
                        style={[
                          styles.protectionChipText,
                          active && styles.protectionChipTextActive,
                        ]}
                      >
                        {fb.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        )}
        {selected && swapOn && (
          <View style={styles.protectionRow}>
            {[
              swapHolder,
              ...swapHolders.filter((holderId) => holderId !== swapHolder),
            ].map((holderId) => {
              const active = swapHolder === holderId;
              return (
                <Pressable
                  key={`swap-${holderId}`}
                  style={({ pressed }) => [
                        styles.protectionChip,
                        active && styles.protectionChipActive,
                        pressed && styles.pressed,
                      ]}
                  onPress={() => toggleThreePickSwap(fp.id, holderId)}
                >
                  <Text
                    style={[
                      styles.protectionChipText,
                      active && styles.protectionChipTextActive,
                    ]}
                  >
                    Swap to {holderId === userTeamId ? 'You' : teamAbbr(holderId)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
    );
  };

  // This GM's queued offers to CPU teams (cloud/multiplayer leagues).
  const myPendingTrades = pendingCpuTrades.filter((t) => t.fromTeamId === userTeamId);
  const incomingUserTrades = pendingUserTrades.filter((t) => t.toTeamId === userTeamId);
  const outgoingUserTrades = pendingUserTrades.filter((t) => t.fromTeamId === userTeamId);

  // Only surface offers addressed to THIS device's team — in shared
  // leagues the offer may target another GM's franchise
  const visibleOffer =
    pendingOffer && pendingOffer.toTeamId === userTeamId ? pendingOffer : null;
  const offerTeam = visibleOffer
    ? teams.find((t) => t.id === visibleOffer.fromTeamId)
    : undefined;
  const offerPlayerName = (id: string) => {
    const p = players.find((x) => x.id === id);
    return p ? `${p.firstName} ${p.lastName}` : 'Unknown';
  };
  const offerPickDesc = (
    ids: string[],
    protections?: Record<string, PickProtection>,
    swaps?: Record<string, string>
  ) =>
    ids
      .map((id) => {
        const fp = futurePicks.find((x) => x.id === id);
        if (!fp) return 'pick';
        const prot = protections?.[id] ?? fp.protection;
        return `R${fp.round} '${String(fp.seasonYear).slice(2)}${prot ? formatProtection(prot) : ''}${
          swaps?.[id] ? ' (swap right)' : ''
        }`;
      })
      .join(', ');
  const counterAddLabel = counter
    ? [
        ...counter.addedPlayerIds.map((id) => {
          const p = players.find((x) => x.id === id);
          return p ? `${p.firstName} ${p.lastName}` : 'player';
        }),
        ...counter.addedPickIds.map((id) => {
          const fp = futurePicks.find((x) => x.id === id);
          return fp ? `${fp.seasonYear} R${fp.round}` : 'pick';
        }),
      ].join(' + ')
    : '';

  const deadlineDaysLeft =
    tradeDeadlineDay !== undefined && currentGameDay !== undefined && !tradeDeadlinePassed
      ? tradeDeadlineDay - currentGameDay
      : null;
  const deadlineSoon = deadlineDaysLeft !== null && deadlineDaysLeft <= 3;
  // Only show the countdown banner inside the final 30 game days.
  const deadlineCountdownVisible =
    deadlineDaysLeft !== null && deadlineDaysLeft <= 30 && !tradeDeadlinePassed;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {tradeDeadlinePassed && (
        <View style={[styles.deadlineBanner, styles.deadlineRow]}>
          <Icon name="lock" size={16} color={theme.danger} />
          <Text style={styles.deadlineBannerText}>
            Deadline passed — roster moves locked until next season.
          </Text>
        </View>
      )}
      {deadlineCountdownVisible && (
        <View
          style={[
            styles.deadlineBanner,
            styles.deadlineCountdown,
            deadlineSoon && styles.deadlineCountdownSoon,
          ]}
          accessibilityRole="text"
          accessibilityLabel={
            deadlineDaysLeft <= 0
              ? `Trade deadline is today, Day ${tradeDeadlineDay}. Last day to make trades.`
              : deadlineDaysLeft === 1
                ? `1 game day until the trade deadline on Day ${tradeDeadlineDay}.`
                : `${deadlineDaysLeft} game days until the trade deadline on Day ${tradeDeadlineDay}.`
          }
        >
          <Icon
            name={deadlineSoon ? 'alert' : 'info'}
            size={16}
            color={deadlineSoon ? theme.warning : theme.accentText}
          />
          <View style={styles.deadlineCountdownBody}>
            <Text style={styles.deadlineCountdownText}>
              {deadlineDaysLeft <= 0
                ? 'Trade deadline is today'
                : deadlineDaysLeft === 1
                  ? '1 game day until the trade deadline'
                  : `${deadlineDaysLeft} game days until the trade deadline`}
            </Text>
            <Text style={styles.deadlineCountdownSub}>
              {deadlineDaysLeft <= 0
                ? 'Today is the last day to make trades.'
                : `Deadline: Day ${tradeDeadlineDay}`}
            </Text>
          </View>
        </View>
      )}
      {visibleOffer && (
        <View style={styles.offerCard}>
          <View style={styles.offerTitleRow}>
            <Icon name="bolt" size={16} color={theme.brand} />
            <DisplayText style={styles.offerTitle}>TRADE OFFER</DisplayText>
          </View>
          <Text style={styles.offerTeam}>
            {offerTeam ? `${offerTeam.city} ${offerTeam.name}` : 'A CPU team'} proposes:
          </Text>
          <Text style={styles.offerLine}>
            You receive: {visibleOffer.cpuPlayerIds.map(offerPlayerName).join(', ') || '—'}
            {visibleOffer.cpuPickIds.length > 0
              ? ` + ${offerPickDesc(
                  visibleOffer.cpuPickIds,
                  visibleOffer.pickProtections,
                  visibleOffer.pickSwaps
                )}`
              : ''}
          </Text>
          <Text style={styles.offerLine}>
            You send: {visibleOffer.userPlayerIds.map(offerPlayerName).join(', ') || '—'}
            {visibleOffer.userPickIds.length > 0 ? ` + ${offerPickDesc(visibleOffer.userPickIds)}` : ''}
          </Text>
          <View style={styles.offerBtnRow}>
            <Pressable
              style={({ pressed }) => [styles.offerBtn, styles.offerAccept, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Accept trade offer"
              onPress={() => {
                hapticSelection();
                const res = onRespondToOffer?.(true);
                if (res && !res.ok && res.error) {
                  setFeedback({ type: 'err', text: res.error });
                } else {
                  hapticSuccess();
                }
              }}
            >
              <Text style={styles.offerBtnText}>Accept</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.offerBtn, styles.offerDecline, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Decline trade offer"
              onPress={() => {
                hapticSelection();
                onRespondToOffer?.(false);
              }}
            >
              <Text style={styles.offerBtnText}>Decline</Text>
            </Pressable>
          </View>
        </View>
      )}

      {pendingThreeTeamTrades.filter((p) => p.teamIds.includes(userTeamId)).map((offer) => {
        const proposer = teams.find((t) => t.id === offer.proposerTeamId);
        const isProposer = offer.proposerTeamId === userTeamId;
        const approved = offer.approvedTeamIds.includes(userTeamId);
        const respond = (response: boolean | 'withdraw') => {
          const result = onThreeTeamResponse?.(offer.id, response);
          if (result && !result.ok) setFeedback({ type: 'err', text: result.error ?? 'Could not update proposal.' });
        };
        const teamLabel = (id: string) => teams.find((t) => t.id === id)?.abbreviation ?? id;
        return (
          <View key={offer.id} style={styles.offerCard}>
            <DisplayText style={styles.offerTitle}>THREE-TEAM PROPOSAL</DisplayText>
            <Text style={styles.offerTeam}>From {proposer?.abbreviation ?? offer.proposerTeamId}</Text>
            {offer.legs.map((leg, index) => (
              <Text key={index} style={styles.offerLine}>
                {teamLabel(leg.fromTeamId)} → {teamLabel(leg.toTeamId)} · {leg.playerIds.map(offerPlayerName).join(', ')}
                {leg.pickIds.length ? ` · ${offerPickDesc(leg.pickIds, offer.pickProtections, offer.pickSwaps)}` : ''}
              </Text>
            ))}
            <Text style={styles.offerLine}>{approved ? 'Approved · awaiting league tick or other GMs' : 'Your response is needed'}</Text>
            <View style={styles.offerBtnRow}>
              {isProposer ? (
                <Button label="Withdraw" variant="secondary" onPress={() => respond('withdraw')} />
              ) : !approved ? (
                <>
                  <Button label="Accept" onPress={() => respond(true)} />
                  <Button label="Decline" variant="secondary" onPress={() => respond(false)} />
                </>
              ) : null}
            </View>
          </View>
        );
      })}

      {incomingUserTrades.length > 0 && (
        <View style={styles.offerCard}>
          <View style={styles.offerTitleRow}>
            <Icon name="bolt" size={16} color={theme.brand} />
            <DisplayText style={styles.offerTitle}>GM TRADE OFFERS</DisplayText>
          </View>
          {incomingUserTrades.map((offer) => {
            const from = teams.find((t) => t.id === offer.fromTeamId);
            return (
              <View key={offer.id} style={styles.pendingTradeRow}>
                <Text style={styles.offerTeam}>
                  {from ? `${from.city} ${from.name}` : offer.fromTeamId} propose:
                </Text>
                <Text style={styles.offerLine}>
                  You receive: {offer.fromPlayerIds.map(offerPlayerName).join(', ') || '—'}
                  {offer.fromPickIds.length > 0
                    ? ` + ${offerPickDesc(offer.fromPickIds, offer.pickProtections, offer.pickSwaps)}`
                    : ''}
                </Text>
                <Text style={styles.offerLine}>
                  You send: {offer.toPlayerIds.map(offerPlayerName).join(', ') || '—'}
                  {offer.toPickIds.length > 0 ? ` + ${offerPickDesc(offer.toPickIds)}` : ''}
                </Text>
                <View style={styles.offerBtnRow}>
                  <Pressable
                    style={({ pressed }) => [styles.offerBtn, styles.offerAccept, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel={`Accept trade offer from ${from?.abbreviation ?? offer.fromTeamId}`}
                    onPress={() => {
                      hapticSelection();
                      const res = onRespondUserTrade?.(offer.id, true);
                      if (res && !res.ok && res.error) {
                        setFeedback({ type: 'err', text: res.error });
                      } else {
                        hapticSuccess();
                      }
                    }}
                  >
                    <Text style={styles.offerBtnText}>Accept</Text>
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [styles.offerBtn, styles.offerDecline, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel={`Decline trade offer from ${from?.abbreviation ?? offer.fromTeamId}`}
                    onPress={() => {
                      hapticSelection();
                      onRespondUserTrade?.(offer.id, false);
                    }}
                  >
                    <Text style={styles.offerBtnText}>Decline</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      )}

      {myPendingTrades.length > 0 && (
        <View style={styles.offerCard}>
          <View style={styles.offerTitleRow}>
            <Icon name="info" size={16} color={theme.brand} />
            <DisplayText style={styles.offerTitle}>PENDING CPU TRADES</DisplayText>
          </View>
          <Text style={styles.offerLine}>
            Resolves at the start of the next day. Best offer wins when two offers want the same asset.
          </Text>
          {myPendingTrades.map((offer) => {
            const target = teams.find((t) => t.id === offer.toTeamId);
            return (
              <View key={offer.id} style={styles.pendingTradeRow}>
                <Text style={styles.offerLine}>
                  To {target ? `${target.city} ${target.name}` : offer.toTeamId}: you send{' '}
                  {offer.fromPlayerIds.map(offerPlayerName).join(', ') || '—'}
                  {offer.fromPickIds.length > 0
                    ? ` + ${offerPickDesc(offer.fromPickIds, offer.pickProtections, offer.pickSwaps)}`
                    : ''}
                </Text>
                <Text style={styles.offerLine}>
                  You receive: {offer.toPlayerIds.map(offerPlayerName).join(', ') || '—'}
                  {offer.toPickIds.length > 0
                    ? ` + ${offerPickDesc(offer.toPickIds, offer.pickProtections, offer.pickSwaps)}`
                    : ''}
                </Text>
                {onWithdrawPendingTrade && (
                  <Pressable
                    style={({ pressed }) => [
                      styles.offerBtn,
                      styles.offerDecline,
                      styles.pendingWithdraw,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`Withdraw trade offer to ${target?.abbreviation ?? offer.toTeamId}`}
                    onPress={() => {
                      hapticSelection();
                      onWithdrawPendingTrade(offer.id);
                    }}
                  >
                    <Text style={styles.offerBtnText}>Withdraw</Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        </View>
      )}

      {outgoingUserTrades.length > 0 && (
        <View style={styles.offerCard}>
          <View style={styles.offerTitleRow}>
            <Icon name="info" size={16} color={theme.brand} />
            <DisplayText style={styles.offerTitle}>PENDING GM TRADES</DisplayText>
          </View>
          {outgoingUserTrades.map((offer) => {
            const target = teams.find((t) => t.id === offer.toTeamId);
            return (
              <View key={offer.id} style={styles.pendingTradeRow}>
                <Text style={styles.offerLine}>
                  To {target ? `${target.city} ${target.name}` : offer.toTeamId}: you send{' '}
                  {offer.fromPlayerIds.map(offerPlayerName).join(', ') || '—'}
                  {offer.fromPickIds.length > 0
                    ? ` + ${offerPickDesc(offer.fromPickIds, offer.pickProtections, offer.pickSwaps)}`
                    : ''}
                </Text>
                <Text style={styles.offerLine}>
                  You receive: {offer.toPlayerIds.map(offerPlayerName).join(', ') || '—'}
                  {offer.toPickIds.length > 0
                    ? ` + ${offerPickDesc(offer.toPickIds, offer.pickProtections, offer.pickSwaps)}`
                    : ''}
                </Text>
                {onWithdrawUserTrade && (
                  <Pressable
                    style={({ pressed }) => [
                      styles.offerBtn,
                      styles.offerDecline,
                      styles.pendingWithdraw,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`Withdraw GM trade offer to ${target?.abbreviation ?? offer.toTeamId}`}
                    onPress={() => {
                      hapticSelection();
                      onWithdrawUserTrade(offer.id);
                    }}
                  >
                    <Text style={styles.offerBtnText}>Withdraw</Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        </View>
      )}

      {/* Trade mode toggle: two-team or three-team deal */}
      <View style={styles.modeRow}>
        {(['two', 'three'] as const).map((mode) => (
          <Chip
            key={mode}
            label={mode === 'two' ? '2-Team Trade' : '3-Team Trade'}
            active={tradeMode === mode}
            onPress={() => switchTradeMode(mode)}
            style={styles.modeChip}
          />
        ))}
        <Pressable
          style={({ pressed }) => [styles.historyBtn, pressed && styles.pressed]}
          onPress={() => {
            hapticSelection();
            setHistoryOpen(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="Open trade history"
        >
          <Icon name="trade" size={14} color={theme.textBody} />
          <Text style={styles.historyBtnText}>History</Text>
        </Pressable>
      </View>

      {tradeMode === 'two' && (
        <>
      <Text style={styles.sectionTitle}>SELECT TRADE PARTNER</Text>
      <Pressable
        style={({ pressed }) => [styles.partnerSelector, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={
          partnerTeam ? `Change trade partner (${partnerTeam.abbreviation})` : 'Select trade partner'
        }
        onPress={() => {
          hapticSelection();
          setPickerTarget('partner');
          setPartnerPickerOpen(true);
        }}
      >
        {partnerTeam && <TeamLogo logo={partnerTeam.logo} size={30} />}
        <View style={styles.partnerSelectorInfo}>
          <Text style={styles.partnerSelectorName} numberOfLines={1}>
            {partnerTeam ? `${partnerTeam.city} ${partnerTeam.name}` : 'Select a team'}
          </Text>
          {partnerTeam && (
            <Text style={styles.partnerSelectorSub}>
              {partnerTeam.wins}-{partnerTeam.losses} ·{' '}
              {TEAM_MODE_INFO[teamModes.get(partnerTeam.id) ?? teamModeOf(partnerTeam, players, { salaryCap, futurePicks })].label}
            </Text>
          )}
        </View>
        <Icon name="chevron-down" size={16} color={theme.textMuted} />
      </Pressable>

      {scout && (
        <View style={styles.scoutCard}>
          <Pressable
            style={({ pressed }) => [
              styles.scoutHeader,
              !scoutOpen && styles.scoutHeaderCollapsed,
              pressed && styles.pressed,
            ]}
            onPress={() => {
              hapticSelection();
              setScoutOpen((o) => !o);
            }}
            accessibilityRole="button"
            accessibilityLabel={scoutOpen ? 'Hide scout report' : 'Show scout report'}
          >
            <Text style={styles.scoutTitle}>
              SCOUT REPORT — {scout.team.city} {scout.team.name}
            </Text>
            <View
              style={[
                styles.scoutModeBadge,
                scout.mode === 'contending' && styles.scoutModeContending,
                scout.mode === 'buying' && styles.scoutModeBuying,
                scout.mode === 'selling' && styles.scoutModeSelling,
                scout.mode === 'rebuilding' && styles.scoutModeRebuilding,
              ]}
            >
              <Text style={styles.scoutModeText}>{scout.modeLabel}</Text>
            </View>
            <Icon
              name={scoutOpen ? 'chevron-down' : 'chevron-right'}
              size={16}
              color={theme.textMuted}
            />
          </Pressable>

          {scoutOpen && (
            <Reveal>
              <Text style={styles.scoutSummary}>{scout.summary}</Text>

              {scout.tradeBlock.length > 0 && (
                <>
                  <Text style={styles.scoutSection}>ON THE TRADE BLOCK</Text>
                  {scout.tradeBlock.map(({ player, reason }) => (
                    <View key={player.id} style={styles.scoutRow}>
                      <Text style={styles.scoutName} numberOfLines={1}>
                        {player.firstName} {player.lastName}
                      </Text>
                      <Text style={styles.scoutMeta}>
                        {player.position} · {player.ratings.overall} OVR · {reason}
                      </Text>
                    </View>
                  ))}
                </>
              )}

              {scout.targets.length > 0 && (
                <>
                  <Text style={styles.scoutSection}>LIKELY TARGETS</Text>
                  {scout.targets.map(({ player, fromTeamAbbr, reason }) => (
                    <View key={player.id} style={styles.scoutRow}>
                      <Text style={styles.scoutName} numberOfLines={1}>
                        {player.firstName} {player.lastName}
                      </Text>
                      <Text style={styles.scoutMeta}>
                        {player.position} · {player.ratings.overall} OVR · from {fromTeamAbbr} · {reason}
                      </Text>
                    </View>
                  ))}
                </>
              )}
            </Reveal>
          )}
        </View>
      )}

      {/* Trade Summary Banner */}
      <View style={styles.summaryCard}>
        <View style={styles.summaryCol}>
          <Text style={styles.summaryLabel}>{userTeam?.abbreviation} SENDS</Text>
          <DisplayText style={styles.summaryValue}>{fmtMoney(userOutgoingSalary)}</DisplayText>
          <Text style={styles.summarySub}>
            {userSelected.length} player{userSelected.length === 1 ? '' : 's'} ·{' '}
            {userSelectedPicks.length} pick{userSelectedPicks.length === 1 ? '' : 's'}
          </Text>
          <Text style={styles.summarySub}>
            Payroll: {fmtMoney(userPayroll)} / {fmtMoney(salaryCap)}
          </Text>
        </View>
        <View style={styles.summaryDivider} />
        <View style={styles.summaryCol}>
          <Text style={styles.summaryLabel}>{partnerTeam?.abbreviation} SENDS</Text>
          <DisplayText style={styles.summaryValue}>{fmtMoney(partnerOutgoingSalary)}</DisplayText>
          <Text style={styles.summarySub}>
            {partnerSelected.length} player{partnerSelected.length === 1 ? '' : 's'} ·{' '}
            {partnerSelectedPicks.length} pick{partnerSelectedPicks.length === 1 ? '' : 's'}
          </Text>
          <Text style={styles.summarySub}>
            Payroll: {fmtMoney(partnerPayroll)} / {fmtMoney(salaryCap)}
          </Text>
        </View>
      </View>

      {ntcNotes.length > 0 && anySelection && (
        <View style={[styles.verdictBanner, styles.verdictWarn]}>
          <View style={styles.verdictHead}>
            <Icon name="lock" size={15} color={theme.brand} />
            <Text style={styles.verdictText}>NO-TRADE CLAUSES</Text>
          </View>
          {ntcNotes.map((n) => (
            <Text
              key={n.name}
              style={[
                styles.verdictDetail,
                { color: n.approved ? theme.success : theme.danger },
              ]}
            >
              {n.reason}
            </Text>
          ))}
        </View>
      )}

      {tradeError && anySelection && (
        <View style={[styles.verdictBanner, styles.verdictWarn]}>
          <View style={styles.verdictHead}>
            <Icon name="alert" size={15} color={theme.danger} />
            <Text style={styles.verdictText}>{tradeError}</Text>
          </View>
        </View>
      )}

      {!tradeError && hasOffer && !partnerIsHuman && (
        <View
          style={[
            styles.verdictBanner,
            likelyAccepted ? styles.verdictOk : styles.verdictWarn,
          ]}
        >
          <View style={styles.verdictHead}>
            <Icon
              name={likelyAccepted ? 'check' : 'alert'}
              size={15}
              color={likelyAccepted ? theme.success : theme.brand}
            />
            <Text style={styles.verdictText}>
              {likelyAccepted
                ? `${partnerTeam?.abbreviation ?? 'CPU'} likely accepts`
                : `${partnerTeam?.abbreviation ?? 'CPU'} likely declines — ${
                    acceptance.reasons[0] ?? "they're asking for more than you're offering"
                  }`}
            </Text>
          </View>
          {showValuations && (
            <Text style={styles.verdictDetail}>
              They&apos;d get ~{Math.round(partnerReceives)}, give ~{Math.round(partnerGives)}
            </Text>
          )}
        </View>
      )}

      {showTradeDetails && anySelection && (
        <View style={[styles.verdictBanner, styles.verdictWarn]}>
          <View style={styles.verdictHead}>
            <Icon name="info" size={15} color={theme.brand} />
            <Text style={styles.verdictText}>TRADE DEBUG</Text>
          </View>
          <Text style={styles.verdictDetail}>
            Incoming ~{Math.round(partnerReceives)} · Outgoing ~{Math.round(partnerGives)} · Net ~
            {Math.round(partnerReceives - partnerGives)}
          </Text>
          <Text style={styles.verdictDetail}>
            {acceptance.reasons.length > 0
              ? acceptance.reasons.join(' · ')
              : acceptance.accepted
                ? 'No reasons (accepted)'
                : 'No reasons listed'}
          </Text>
        </View>
      )}

      {counter && !partnerIsHuman && (
        <View style={[styles.verdictBanner, styles.counterBanner]}>
          <View style={styles.verdictHead}>
            <Icon name="bolt" size={15} color={theme.brand} />
            <Text style={styles.verdictText}>
              {partnerTeam?.abbreviation ?? 'CPU'} counters: add {counterAddLabel || 'more value'} to the offer.
            </Text>
          </View>
          <Pressable
            style={({ pressed }) => [styles.counterBtn, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Apply counter offer"
            onPress={applyCounter}
          >
            <Text style={styles.counterBtnText}>Apply Counter</Text>
          </Pressable>
        </View>
      )}
        </>
      )}

      {tradeMode === 'three' && (
        <>
          <Text style={styles.sectionTitle}>SELECT TRADE PARTNERS</Text>
          <Pressable
            style={({ pressed }) => [styles.partnerSelector, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Select first trade partner"
            onPress={() => {
              hapticSelection();
              setPickerTarget('partner');
              setPartnerPickerOpen(true);
            }}
          >
            {partnerTeam && <TeamLogo logo={partnerTeam.logo} size={30} />}
            <View style={styles.partnerSelectorInfo}>
              <Text style={styles.partnerSelectorName} numberOfLines={1}>
                {partnerTeam ? `${partnerTeam.city} ${partnerTeam.name}` : 'Select a team'}
              </Text>
              {partnerTeam && (
                <Text style={styles.partnerSelectorSub}>
                  Partner 1 · {partnerTeam.wins}-{partnerTeam.losses} ·{' '}
                  {TEAM_MODE_INFO[teamModes.get(partnerTeam.id) ?? teamModeOf(partnerTeam, players)].label}
                </Text>
              )}
            </View>
            <Icon name="chevron-down" size={16} color={theme.textMuted} />
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.partnerSelector, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Select second trade partner"
            onPress={() => {
              hapticSelection();
              setPickerTarget('third');
              setPartnerPickerOpen(true);
            }}
          >
            {thirdTeam && <TeamLogo logo={thirdTeam.logo} size={30} />}
            <View style={styles.partnerSelectorInfo}>
              <Text style={styles.partnerSelectorName} numberOfLines={1}>
                {thirdTeam ? `${thirdTeam.city} ${thirdTeam.name}` : 'Select a team'}
              </Text>
              {thirdTeam && (
                <Text style={styles.partnerSelectorSub}>
                  Partner 2 · {thirdTeam.wins}-{thirdTeam.losses} ·{' '}
                  {TEAM_MODE_INFO[teamModes.get(thirdTeam.id) ?? teamModeOf(thirdTeam, players, { salaryCap, futurePicks })].label}
                </Text>
              )}
            </View>
            <Icon name="chevron-down" size={16} color={theme.textMuted} />
          </Pressable>

          <View style={styles.threeSummaryCard}>
            <Text style={styles.summaryLabel}>THREE-TEAM TRADE</Text>
            {threeLegs.length === 0 && Object.keys(threeActiveSwaps).length === 0 ? (
              <Text style={styles.threeHint}>
                Pick assets for at least two teams — each must send and receive one. Tap a
                selected asset to move it.
              </Text>
            ) : (
              <>
                {threeLegs.map((leg, idx) => (
                  <Text key={idx} style={styles.threeLegLine}>
                    {leg.fromTeamId === userTeamId ? 'You' : teamAbbr(leg.fromTeamId)} →{' '}
                    {leg.toTeamId === userTeamId ? 'You' : teamAbbr(leg.toTeamId)}:{' '}
                    {threeLegLabel(leg)}
                  </Text>
                ))}
                {Object.entries(threeActiveSwaps).map(([pickId, holderId]) => {
                  const fp = futurePicks.find((x) => x.id === pickId);
                  if (!fp) return null;
                  return (
                    <Text key={`swap-${pickId}`} style={styles.threeLegLine}>
                      Swap: {holderId === userTeamId ? 'You' : teamAbbr(holderId)} can swap{' '}
                      {`${teamAbbr(fp.ownerTeamId)}'s ${fp.seasonYear} 1st`}
                    </Text>
                  );
                })}
              </>
            )}
          </View>

          {threeError && threeHasAny && (
            <View style={[styles.verdictBanner, styles.verdictWarn]}>
              <View style={styles.verdictHead}>
                <Icon name="alert" size={15} color={theme.danger} />
                <Text style={styles.verdictText}>{threeError}</Text>
              </View>
            </View>
          )}
          {!threeError &&
            threeVerdicts.map((v) => (
              <View
                key={v.teamId}
                style={[styles.verdictBanner, v.accepted ? styles.verdictOk : styles.verdictWarn]}
              >
                <View style={styles.verdictHead}>
                  <Icon
                    name={v.accepted ? 'check' : 'alert'}
                    size={15}
                    color={v.accepted ? theme.success : theme.brand}
                  />
                  <Text style={styles.verdictText}>
                    {v.accepted
                      ? `${teamAbbr(v.teamId)} likely accepts`
                      : `${teamAbbr(v.teamId)} likely declines — ${
                          v.reasons[0] ?? "they're asking for more than you're offering"
                        }`}
                  </Text>
                </View>
                {showValuations && (
                  <Text style={styles.verdictDetail}>
                    They&apos;d get ~{Math.round(v.received)}, give ~{Math.round(v.sent)}
                  </Text>
                )}
              </View>
            ))}
          {!onExecuteThreeTeamTrade && (
            <View style={[styles.verdictBanner, styles.verdictWarn]}>
              <View style={styles.verdictHead}>
                <Icon name="info" size={15} color={theme.brand} />
                <Text style={styles.verdictText}>Three-team trades are not available right now.</Text>
              </View>
            </View>
          )}
        </>
      )}

      {feedback && (
        <View
          style={[
            styles.feedbackBanner,
            feedback.type === 'ok' ? styles.feedbackOk : styles.feedbackErr,
          ]}
        >
          <Text style={styles.feedbackText}>{feedback.text}</Text>
        </View>
      )}

      <Button
        label={
          tradeDeadlinePassed
            ? 'Trade Deadline Passed'
            : tradeMode === 'three'
              ? 'Propose & Execute Three-Team Trade'
              : 'Propose & Execute Trade'
        }
        onPress={tradeMode === 'two' ? handleSubmitTrade : handleSubmitThreeTeamTrade}
        disabled={!canSubmitTrade}
        style={[styles.proposeBtn, !canSubmitTrade && styles.proposeBtnDisabled]}
        textStyle={[styles.proposeBtnText, !canSubmitTrade && styles.proposeBtnTextDisabled]}
      />

      {tradeMode === 'two' && (
      <>
      <Text style={styles.assetLegend}>
        Tap player or pick to toggle · ~ = trade value
      </Text>
      {/* Two-column Asset Picker */}
      <View style={styles.columns}>
        <View style={styles.column}>
          <View
            style={[
              styles.colHeaderRow,
              { borderBottomColor: userTeam?.logo.primaryColor ?? theme.accent },
            ]}
          >
            {userTeam && <TeamLogo logo={userTeam.logo} size={16} />}
            <Text style={styles.colHeader}>{userTeam?.abbreviation} ASSETS</Text>
          </View>
          <ScrollView
            nestedScrollEnabled
            style={styles.columnScroll}
            showsVerticalScrollIndicator={false}
          >
            {userRoster.map((p) => {
              const selected = userSelected.includes(p.id);
              return (
                <Pressable
                  key={p.id}
                  style={({ pressed }) => [
          styles.playerCard,
          selected && styles.playerCardSelected,
          pressed && styles.pressed,
        ]}
                  onPress={() => toggleUserPlayer(p.id)}
                  onLongPress={() => setQuickViewPlayer(p)}
                >
                  <View style={styles.playerRowTop}>
                    <Text style={styles.playerName} numberOfLines={1}>
                      {p.firstName.charAt(0)}. {p.lastName}
                    </Text>
                    <Text style={[styles.playerOvr, { color: ratingValueColor(p.ratings.overall) }]}>
                      {p.ratings.overall}
                    </Text>
                    <Text style={[styles.cardToggle, selected && styles.cardToggleSelected]}>
                      {selected ? '✓' : '+'}
                    </Text>
                  </View>
                  <Text style={styles.playerMeta}>
                    {p.position} · {p.contract.noTrade ? 'NTC · ' : ''}{p.contract.twoWay ? '2W · ' : ''}{fmtMoney(p.contract.annualSalary)} (
                    {p.contract.yearsRemaining}y)
                    {showValuations ? ` · ~${Math.round(playerTradeValue(p))}` : ''}
                  </Text>
                </Pressable>
              );
            })}
            {userOwnedPicks.map((fp) => {
            const selected = userSelectedPicks.includes(fp.id);
            const heldSwap = isSwapRightFor(fp, userTeamId);
            const protectable = canProtectPick(fp);
            const swapOn = userPickSwaps.includes(fp.id);
            const swapable = canSwapPick(fp);
            const protectDraft = userPickProtections[fp.id];
            const chosenRange = protectDraft?.range ?? null;
            const chosenYears = protectDraft?.years ?? 1;
            const chosenFallback = protectDraft?.fallback ?? 'unprotected';
            const displayPick = swapOn
              ? { ...fp, swap: { holderTeamId: activePartnerId } }
              : fp;
            const assetValue = heldSwap
              ? evaluatePickSwapValue(fp, userTeamId, previewPicks, teams, seasonYear, undefined, draftMarket)
              : pickValue(fp);
            return (
              <View key={fp.id}>
                <Pressable
                  style={({ pressed }) => [
            styles.pickCard,
            selected && styles.pickCardSelected,
            pressed && styles.pressed,
          ]}
                  onPress={() => toggleUserPick(fp.id)}
                >
                  <Text style={styles.pickName}>
                    {heldSwap ? formatSwapRightLabel(displayPick) : formatPickLabel(displayPick)}
                  </Text>
                  <Text style={styles.pickMeta}>
                    {fp.round === 1 ? '1st Round' : '2nd Round'}
                    {heldSwap ? ' · Swap right' : ''}
                    {showValuations ? ` · ~${Math.round(assetValue)}` : ''}
                  </Text>
                </Pressable>
                {selected && (protectable || swapable) && (
                  <View>
                    <View style={styles.protectionRow}>
                      {protectable &&
                        PROTECTION_OPTIONS.filter(
                          (opt) => !(opt.range === 12 && fp.seasonYear >= 2027)
                        ).map((opt) => {
                          const active = chosenRange === opt.range;
                          return (
                            <Pressable
                              key={opt.label}
                              style={({ pressed }) => [
                        styles.protectionChip,
                        active && styles.protectionChipActive,
                        pressed && styles.pressed,
                      ]}
                              onPress={() => setPickProtection(fp.id, { range: opt.range })}
                            >
                              <Text
                                style={[
                                  styles.protectionChipText,
                                  active && styles.protectionChipTextActive,
                                ]}
                              >
                                {opt.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      {swapable && (
                        <Pressable
                          style={({ pressed }) => [
                          styles.protectionChip,
                          swapOn && styles.protectionChipActive,
                          pressed && styles.pressed,
                        ]}
                          onPress={() => togglePickSwap(fp.id)}
                        >
                          <Text
                            style={[
                              styles.protectionChipText,
                              swapOn && styles.protectionChipTextActive,
                            ]}
                          >
                            Swap rights
                          </Text>
                        </Pressable>
                      )}
                    </View>
                    {chosenRange !== null && (
                      <View style={styles.protectionRow}>
                        {PROTECTION_YEARS.map((years) => {
                          const active = chosenYears === years;
                          return (
                            <Pressable
                              key={years}
                              style={({ pressed }) => [
                        styles.protectionChip,
                        active && styles.protectionChipActive,
                        pressed && styles.pressed,
                      ]}
                              onPress={() => setPickProtection(fp.id, { years })}
                            >
                              <Text
                                style={[
                                  styles.protectionChipText,
                                  active && styles.protectionChipTextActive,
                                ]}
                              >
                                thru {fp.seasonYear + years - 1}
                              </Text>
                            </Pressable>
                          );
                        })}
                        {PROTECTION_FALLBACKS.map((fb) => {
                          const active = chosenFallback === fb.value;
                          return (
                            <Pressable
                              key={fb.value}
                              style={({ pressed }) => [
                        styles.protectionChip,
                        active && styles.protectionChipActive,
                        pressed && styles.pressed,
                      ]}
                              onPress={() => setPickProtection(fp.id, { fallback: fb.value })}
                            >
                              <Text
                                style={[
                                  styles.protectionChipText,
                                  active && styles.protectionChipTextActive,
                                ]}
                              >
                                {fb.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>
                )}
              </View>
            );
          })}
          </ScrollView>
        </View>

        <View style={styles.column}>
          <View
            style={[
              styles.colHeaderRow,
              { borderBottomColor: partnerTeam?.logo.primaryColor ?? theme.accent },
            ]}
          >
            {partnerTeam && <TeamLogo logo={partnerTeam.logo} size={16} />}
            <Text style={styles.colHeader}>{partnerTeam?.abbreviation} ASSETS</Text>
          </View>
          <ScrollView
            nestedScrollEnabled
            style={styles.columnScroll}
            showsVerticalScrollIndicator={false}
          >
            {partnerRoster.map((p) => {
              const selected = partnerSelected.includes(p.id);
              return (
                <Pressable
                  key={p.id}
                  style={({ pressed }) => [
          styles.playerCard,
          selected && styles.playerCardSelected,
          pressed && styles.pressed,
        ]}
                  onPress={() => togglePartnerPlayer(p.id)}
                  onLongPress={() => setQuickViewPlayer(p)}
                >
                  <View style={styles.playerRowTop}>
                    <Text style={styles.playerName} numberOfLines={1}>
                      {p.firstName.charAt(0)}. {p.lastName}
                    </Text>
                    <Text style={[styles.playerOvr, { color: ratingValueColor(p.ratings.overall) }]}>
                      {p.ratings.overall}
                    </Text>
                    <Text style={[styles.cardToggle, selected && styles.cardToggleSelected]}>
                      {selected ? '✓' : '+'}
                    </Text>
                  </View>
                  <Text style={styles.playerMeta}>
                    {p.position} · {p.contract.noTrade ? 'NTC · ' : ''}{p.contract.twoWay ? '2W · ' : ''}{fmtMoney(p.contract.annualSalary)} (
                    {p.contract.yearsRemaining}y)
                    {showValuations ? ` · ~${Math.round(playerTradeValue(p))}` : ''}
                  </Text>
                </Pressable>
              );
            })}
            {partnerOwnedPicks.map((fp) => {
            const selected = partnerSelectedPicks.includes(fp.id);
            const partnerHeldSwap = isSwapRightFor(fp, activePartnerId);
            const partnerSwapOn = partnerPickSwaps.includes(fp.id);
            const partnerSwapable = canPartnerSwapPick(fp);
            const partnerProtectable = eligibleOwnFirst(fp, activePartnerId);
            const partnerProtDraft = partnerPickProtections[fp.id];
            const partnerChosenRange = partnerProtDraft?.range ?? null;
            const partnerChosenYears = partnerProtDraft?.years ?? 1;
            const partnerChosenFallback = partnerProtDraft?.fallback ?? 'unprotected';
            const displayPick = partnerSwapOn
              ? { ...fp, swap: { holderTeamId: userTeamId } }
              : partnerChosenRange !== null
                ? {
                    ...fp,
                    protection: {
                      ...(partnerChosenRange === 'lottery'
                        ? { lottery: true }
                        : { topN: partnerChosenRange }),
                      throughYear: fp.seasonYear + partnerChosenYears - 1,
                      fallback: partnerChosenFallback,
                    },
                  }
                : fp;
            const assetValue = partnerHeldSwap
              ? evaluatePickSwapValue(fp, activePartnerId, previewPicks, teams, seasonYear, undefined, draftMarket)
              : pickValue(displayPick);
            return (
              <View key={fp.id}>
                <Pressable
                  style={({ pressed }) => [
            styles.pickCard,
            selected && styles.pickCardSelected,
            pressed && styles.pressed,
          ]}
                  onPress={() => togglePartnerPick(fp.id)}
                >
                  <Text style={styles.pickName}>
                    {partnerHeldSwap ? formatSwapRightLabel(displayPick) : formatPickLabel(displayPick)}
                  </Text>
                  <Text style={styles.pickMeta}>
                    {fp.round === 1 ? '1st Round' : '2nd Round'}
                    {partnerHeldSwap ? ' · Swap right' : ''}
                    {showValuations ? ` · ~${Math.round(assetValue)}` : ''}
                  </Text>
                </Pressable>
                {selected && (partnerProtectable || partnerSwapable) && (
                  <View>
                    <View style={styles.protectionRow}>
                      {partnerProtectable &&
                        PROTECTION_OPTIONS.filter(
                          (opt) => !(opt.range === 12 && fp.seasonYear >= 2027)
                        ).map((opt) => {
                          const active = partnerChosenRange === opt.range;
                          return (
                            <Pressable
                              key={opt.label}
                              style={({ pressed }) => [
                        styles.protectionChip,
                        active && styles.protectionChipActive,
                        pressed && styles.pressed,
                      ]}
                              onPress={() => setPartnerPickProtection(fp.id, { range: opt.range })}
                            >
                              <Text
                                style={[
                                  styles.protectionChipText,
                                  active && styles.protectionChipTextActive,
                                ]}
                              >
                                {opt.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      {partnerSwapable && (
                        <Pressable
                          style={({ pressed }) => [
                          styles.protectionChip,
                          partnerSwapOn && styles.protectionChipActive,
                          pressed && styles.pressed,
                        ]}
                          onPress={() => togglePartnerSwap(fp.id)}
                        >
                          <Text
                            style={[
                              styles.protectionChipText,
                              partnerSwapOn && styles.protectionChipTextActive,
                            ]}
                          >
                            Ask for swap rights
                          </Text>
                        </Pressable>
                      )}
                    </View>
                    {partnerChosenRange !== null && (
                      <View style={styles.protectionRow}>
                        {PROTECTION_YEARS.map((years) => {
                          const active = partnerChosenYears === years;
                          return (
                            <Pressable
                              key={years}
                              style={({ pressed }) => [
                        styles.protectionChip,
                        active && styles.protectionChipActive,
                        pressed && styles.pressed,
                      ]}
                              onPress={() => setPartnerPickProtection(fp.id, { years })}
                            >
                              <Text
                                style={[
                                  styles.protectionChipText,
                                  active && styles.protectionChipTextActive,
                                ]}
                              >
                                thru {fp.seasonYear + years - 1}
                              </Text>
                            </Pressable>
                          );
                        })}
                        {PROTECTION_FALLBACKS.map((fb) => {
                          const active = partnerChosenFallback === fb.value;
                          return (
                            <Pressable
                              key={fb.value}
                              style={({ pressed }) => [
                        styles.protectionChip,
                        active && styles.protectionChipActive,
                        pressed && styles.pressed,
                      ]}
                              onPress={() => setPartnerPickProtection(fp.id, { fallback: fb.value })}
                            >
                              <Text
                                style={[
                                  styles.protectionChipText,
                                  active && styles.protectionChipTextActive,
                                ]}
                              >
                                {fb.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>
                )}
              </View>
            );
          })}
          </ScrollView>
        </View>
      </View>
      </>
      )}

      {tradeMode === 'three' && (
        <View>
          <View style={styles.modeRow}>
            {(
              [
                { key: 'user', label: userTeam?.abbreviation ?? 'YOU' },
                { key: 'partner', label: partnerTeam?.abbreviation ?? '—' },
                { key: 'third', label: thirdTeam?.abbreviation ?? '—' },
              ] as { key: 'user' | 'partner' | 'third'; label: string }[]
            ).map((slot) => {
              const active = threeAssetTeam === slot.key;
              const count = threeActiveSelectionCount(slot.key);
              return (
                <Chip
                  key={slot.key}
                  label={`${slot.label}${count > 0 ? ` (${count})` : ''}`}
                  active={active}
                  onPress={() => {
                    hapticSelection();
                    setThreeAssetTeam(slot.key);
                  }}
                  style={styles.modeChip}
                />
              );
            })}
          </View>
          <ScrollView
            nestedScrollEnabled
            style={styles.columnScroll}
            showsVerticalScrollIndicator={false}
          >
            {threeAssetTeam === 'user' && (
              <>
                {userRoster.map((p) =>
                  renderThreePlayer(p, userTeamId, userSelected.includes(p.id), () =>
                    toggleUserPlayer(p.id)
                  )
                )}
                {userOwnedPicks.map((fp) =>
                  renderThreePick(
                    fp,
                    userTeamId,
                    userSelectedPicks.includes(fp.id),
                    () => toggleUserPick(fp.id)
                  )
                )}
              </>
            )}
            {threeAssetTeam === 'partner' && (
              <>
                {partnerRoster.map((p) =>
                  renderThreePlayer(p, activePartnerId, partnerSelected.includes(p.id), () =>
                    togglePartnerPlayer(p.id)
                  )
                )}
                {partnerOwnedPicks.map((fp) =>
                  renderThreePick(
                    fp,
                    activePartnerId,
                    partnerSelectedPicks.includes(fp.id),
                    () => togglePartnerPick(fp.id)
                  )
                )}
              </>
            )}
            {threeAssetTeam === 'third' && (
              <>
                {thirdRoster.map((p) =>
                  renderThreePlayer(p, activeThirdId, thirdSelected.includes(p.id), () =>
                    toggleThirdPlayer(p.id)
                  )
                )}
                {thirdOwnedPicks.map((fp) =>
                  renderThreePick(
                    fp,
                    activeThirdId,
                    thirdSelectedPicks.includes(fp.id),
                    () => toggleThirdPick(fp.id)
                  )
                )}
              </>
            )}
          </ScrollView>
        </View>
      )}

      {/* Trade partner picker — jump straight to any franchise */}
      <ModalShell
        visible={partnerPickerOpen}
        title={pickerTarget === 'third' ? 'Choose Third Team' : 'Choose Trade Partner'}
        onClose={() => setPartnerPickerOpen(false)}
        closeLabel="Close Trade Partner Picker"
        variant="sheet"
        maxHeight="85%"
      >
            <ScrollView style={styles.teamPickerScroll}>
              <View style={styles.teamPickerGrid}>
                {sortedOtherTeams
                  .filter((t) => !(pickerTarget === 'third' && t.id === activePartnerId))
                  .map((t) => {
                  const active =
                    pickerTarget === 'third' ? t.id === activeThirdId : t.id === activePartnerId;
                  const mode = teamModes.get(t.id) ?? teamModeOf(t, players, { salaryCap, futurePicks });
                  return (
                    <Pressable
                      key={t.id}
                      style={({ pressed }) => [
                        styles.teamPickChip,
                        active && styles.teamPickChipActive,
                        pressed && styles.pressed,
                      ]}
                      onPress={() => {
                        if (pickerTarget === 'third') handleSelectThirdPartner(t.id);
                        else handleSelectPartner(t.id);
                        setPartnerPickerOpen(false);
                      }}
                    >
                      <TeamLogo logo={t.logo} size={22} />
                      <View style={styles.teamPickInfo}>
                        <Text
                          style={[
                            styles.teamPickText,
                            active && styles.teamPickTextActive,
                          ]}
                          numberOfLines={1}
                        >
                          {t.city} {t.name}
                        </Text>
                        <Text style={styles.teamPickSub} numberOfLines={1}>
                          <Text style={{ color: MODE_DOT[mode](theme) }}>●</Text>{' '}
                          {t.wins}-{t.losses} · {TEAM_MODE_INFO[mode].label}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
      </ModalShell>

      {/* Trade history log — completed trades involving the user's team */}
      <ModalShell
        visible={historyOpen}
        title="Trade History"
        onClose={() => setHistoryOpen(false)}
        closeLabel="Close trade history"
        variant="sheet"
        maxHeight="85%"
      >
        {sortedHistory.length === 0 ? (
          <EmptyState
            icon="trade"
            title="No trades yet."
            hint="Completed trades with your team will appear here."
          />
        ) : (
          <ScrollView style={styles.historyScroll} showsVerticalScrollIndicator={false}>
            {sortedHistory.map((entry) => (
              <View
                key={entry.id}
                style={styles.historyRow}
                accessible
                accessibilityLabel={
                  `${entry.seasonYear}, day ${entry.gameDay}. ` +
                  `${entry.kind === 'three-team' ? 'Three-team trade' : 'Two-team trade'}. ` +
                  entry.summary
                }
              >
                <View style={styles.historyRowTop}>
                  <Text style={styles.historyDate}>
                    {entry.seasonYear} · Day {entry.gameDay}
                  </Text>
                  <View style={styles.historyKind}>
                    <Text style={styles.historyKindText}>
                      {entry.kind === 'three-team' ? 'Three-team' : 'Two-team'}
                    </Text>
                  </View>
                </View>
                <Text style={styles.historySummary}>{entry.summary}</Text>
              </View>
            ))}
          </ScrollView>
        )}
      </ModalShell>

      {/* Player quick view — long-press any asset card */}
      <PlayerQuickView
        player={quickViewPlayer}
        teams={teams}
        onClose={() => setQuickViewPlayer(null)}
      />
    </ScrollView>
  );
};

const makeStyles = (t: Theme) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: t.bg,
  },
  content: {
    padding: 12,
    paddingBottom: 32,
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
  },
  sectionTitle: {
    color: t.textMuted,
    ...TYPE.cardTitle,
    marginBottom: 8,
  },
  partnerSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  partnerSelectorInfo: {
    flex: 1,
  },
  partnerSelectorName: {
    color: t.text,
    fontSize: 14,
    fontWeight: '800',
  },
  partnerSelectorSub: {
    color: t.textMuted,
    fontSize: 11,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  teamPickerScroll: {
    flexShrink: 1,
    maxHeight: 440,
    paddingHorizontal: 12,
  },
  teamPickerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 12,
  },
  teamPickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    width: '48%',
  },
  teamPickChipActive: {
    borderColor: t.brand,
    backgroundColor: t.card,
  },
  teamPickInfo: {
    flex: 1,
  },
  teamPickText: {
    color: t.textBody,
    fontSize: 13,
    fontWeight: '800',
  },
  teamPickTextActive: {
    color: t.text,
  },
  teamPickSub: {
    color: t.textDim,
    fontSize: 11,
    marginTop: 2,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  summaryCard: {
    flexDirection: 'row',
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
    borderTopColor: t.mode === 'dark' ? withAlpha(t.text, 0.14) : t.borderSoft,
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  summaryCol: {
    flex: 1,
    alignItems: 'center',
  },
  summaryDivider: {
    width: 1,
    backgroundColor: t.card,
    marginHorizontal: 8,
  },
  summaryLabel: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  summaryValue: {
    color: t.text,
    fontSize: 20,
    lineHeight: 24,
    marginTop: 2,
  },
  summarySub: {
    color: t.textDim,
    fontSize: 12,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  deadlineBanner: {
    backgroundColor:t.dangerSoft,
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: t.danger,
    marginBottom: 12,
  },
  deadlineRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  deadlineBannerText: { color: t.danger, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  deadlineCountdown: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: t.accentSoft,
    borderColor: t.accentBorder,
  },
  deadlineCountdownSoon: {
    backgroundColor: t.warningSoft,
    borderColor: t.warning,
  },
  deadlineCountdownBody: { flex: 1 },
  deadlineCountdownText: { color: t.text, fontSize: 13, fontWeight: '700' },
  deadlineCountdownSub: { color: t.textMuted, fontSize: 11, fontWeight: '600', marginTop: 2 },
  offerCard: {
    backgroundColor: t.card,
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: t.brand,
    borderTopColor: t.mode === 'dark' ? withAlpha(t.text, 0.16) : t.brand,
    marginBottom: 12,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  offerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  offerTitle: {
    color: t.brand,
    fontSize: 18,
    lineHeight: 22,
  },
  offerTeam: { color: t.text, fontSize: 14, fontWeight: '700', marginBottom: 6 },
  offerLine: { color: t.textBody, fontSize: 13, marginBottom: 3 },
  offerBtnRow: { flexDirection: 'row', gap: 10, marginTop: 10 },
  offerBtn: {
    flex: 1,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  offerAccept: { backgroundColor: t.success },
  offerDecline: { backgroundColor: t.border },
  offerBtnText: { color: t.text, fontSize: 14, fontWeight: '800' },
  pendingTradeRow: {
    gap: 4,
    paddingTop: 8,
    marginTop: 8,
    borderTopWidth: 1,
    borderTopColor: t.border,
  },
  pendingWithdraw: { alignSelf: 'flex-start', marginTop: 4 },
  verdictBanner: {
    borderRadius: 8,
    padding: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderLeftWidth: 4,
  },
  verdictHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  verdictOk: {
    backgroundColor: t.successSoft,
    borderColor: t.success,
  },
  verdictWarn: {
    backgroundColor:t.warningSoft,
    borderColor: t.brand,
  },
  counterBanner: {
    backgroundColor: t.card,
    borderColor: t.brand,
  },
  counterBtn: {
    marginTop: 8,
    backgroundColor: t.brand,
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  counterBtnText: {
    color: t.text,
    fontSize: 13,
    fontWeight: '900',
  },
  protectionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginTop: -2,
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  protectionChip: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 6,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  protectionChipActive: {
    backgroundColor: t.accentSoft,
    borderColor: t.accentBorder,
  },
  protectionChipText: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
  },
  protectionChipTextActive: {
    color: t.accentText,
  },
  verdictText: {
    color: t.text,
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
  },
  verdictDetail: {
    color: t.textBody,
    fontSize: 11,
    marginTop: 3,
    marginLeft: 21,
    fontVariant: ['tabular-nums'],
  },
  pressed: {
    opacity: 0.84,
    transform: [{ scale: 0.98 }],
  },
  feedbackBanner: {
    borderRadius: 8,
    padding: 10,
    marginBottom: 10,
    borderWidth: 1,
  },
  feedbackOk: {
    backgroundColor: t.successSoft,
    borderColor: t.success,
  },
  feedbackErr: {
    backgroundColor: t.dangerSoft,
    borderColor: t.danger,
  },
  feedbackText: {
    color: t.text,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  proposeBtn: {
    backgroundColor:t.accent,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginBottom: 14,
  },
  proposeBtnText: {
    color:t.onAccent,
    fontSize: 14,
    fontWeight: '900',
  },
  proposeBtnDisabled: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    opacity: 0.55,
  },
  proposeBtnTextDisabled: {
    color: t.textDim,
  },
  assetLegend: {
    color: t.textDim,
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
    marginBottom: 8,
    marginTop: -6,
  },
  columns: {
    flexDirection: 'row',
    gap: 10,
  },
  column: {
    flex: 1,
  },
  columnScroll: {
    maxHeight: 420,
  },
  colHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 8,
    paddingBottom: 5,
    borderBottomWidth: 2,
  },
  colHeader: {
    color: t.textMuted,
    ...TYPE.cardTitle,
  },
  cardToggle: {
    color: t.textDim,
    fontSize: 13,
    fontWeight: '800',
    marginLeft: 5,
    width: 14,
    textAlign: 'center',
  },
  cardToggleSelected: {
    color: t.brand,
  },
  pickCard: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderStyle: 'dashed',
    borderRadius: 8,
    padding: 9,
    marginBottom: 6,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  pickCardSelected: {
    backgroundColor: t.accentSoft,
    borderColor:t.accentBorder,
    borderStyle: 'solid',
  },
  pickName: {
    color: t.accentText,
    fontSize: 13,
    fontWeight: '800',
  },
  pickMeta: {
    color: t.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  playerCard: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
    borderRadius: 8,
    padding: 9,
    marginBottom: 6,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  playerCardSelected: {
    backgroundColor: t.card,
    borderColor: t.brand,
  },
  playerRowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  playerName: {
    color: t.text,
    fontSize: 13,
    fontWeight: '800',
    flex: 1,
    marginRight: 4,
  },
  playerOvr: {
    color: t.accentText,
    fontSize: 13,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  playerMeta: {
    color: t.textMuted,
    fontSize: TYPE.small.fontSize,
    fontWeight: TYPE.small.fontWeight,
    marginTop: 3,
    fontVariant: ['tabular-nums'],
  },
  scoutCard: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  scoutHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  scoutHeaderCollapsed: {
    marginBottom: 0,
  },
  scoutTitle: {
    color: t.textBody,
    fontSize: 13,
    fontWeight: '900',
    flex: 1,
    marginRight: 8,
  },
  scoutModeBadge: {
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  scoutModeContending: { backgroundColor: t.successSoft },
  scoutModeBuying: { backgroundColor: t.accentSoft },
  scoutModeSelling: { backgroundColor: t.warningSoft },
  scoutModeRebuilding: { backgroundColor: t.dangerSoft },
  scoutModeText: {
    color: t.text,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  scoutSummary: {
    color: t.textMuted,
    fontSize: 12,
    lineHeight: 15,
    marginBottom: 8,
  },
  scoutSection: {
    color: t.textDim,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
    marginTop: 6,
    marginBottom: 4,
  },
  scoutRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 3,
  },
  scoutName: {
    color: t.textBody,
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
    marginRight: 8,
  },
  scoutMeta: {
    color: t.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  modeChip: {
    flex: 1,
    borderRadius: 10,
    paddingHorizontal: 8,
  },
  historyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.inset,
  },
  historyBtnText: {
    color: t.textBody,
    ...TYPE.meta,
    fontWeight: '700',
  },
  historyScroll: { flexShrink: 1, maxHeight: 520 },
  historyRow: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
  },
  historyRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
  },
  historyDate: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  historyKind: {
    backgroundColor: t.accentSoft,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  historyKindText: {
    color: t.accentText,
    fontSize: 11,
    fontWeight: '700',
  },
  historySummary: {
    color: t.text,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  threeSummaryCard: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  threeLegLine: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 4,
  },
  threeHint: {
    color: t.textMuted,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 4,
  },
});
