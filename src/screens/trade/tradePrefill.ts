import type {
  FutureDraftPick,
  PendingTradeOffer,
  Player,
  Team,
} from '../../engine/types';
import { protectionDraftFor, type PickProtectionDraft, type TradeScreenProps } from './tradeModel';

/** Assets and terms pre-selected from a three-team Trade Finder package. */
export interface ThreeTeamPrefill {
  userPlayers: string[];
  partnerPlayers: string[];
  thirdPlayers: string[];
  userPicks: string[];
  partnerPicks: string[];
  thirdPicks: string[];
  dest: Record<string, string>;
  protections: Record<string, PickProtectionDraft>;
  swaps: Record<string, string>;
}

/** Assets and terms pre-selected from an incoming CPU trade offer. */
export interface OfferPrefill {
  partnerId: string;
  userPlayers: string[];
  partnerPlayers: string[];
  userPicks: string[];
  partnerPicks: string[];
  userSwapIds: string[];
  partnerSwapIds: string[];
  userProtections: Record<string, PickProtectionDraft>;
  partnerProtections: Record<string, PickProtectionDraft>;
}

type ThreeTeamTradePrefillInput = NonNullable<TradeScreenProps['initialThreeTeamTrade']>;

/**
 * Three-team prefill from a three-team Trade Finder package. Runs once in a
 * lazy state initializer: the Trade tab mounts fresh whenever it opens from
 * the roster, and later renders must not rebuild the package.
 */
export function buildThreeTeamPrefill(
  pkg: ThreeTeamTradePrefillInput | undefined,
  userTeamId: string,
  otherTeams: Team[],
  futurePicks: FutureDraftPick[]
): ThreeTeamPrefill | null {
  if (!pkg) return null;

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
}

/**
 * A pending CPU offer opens in the trade builder with its assets already
 * selected, so the GM can review the offer in context, adjust it or counter.
 * An explicit target (Trade Finder / "Trade for him") wins over the offer.
 */
export function buildOfferPrefill(
  pendingOffer: PendingTradeOffer | null,
  userTeamId: string,
  otherTeams: Team[],
  players: Player[],
  futurePicks: FutureDraftPick[],
  hasExplicitTarget: boolean
): OfferPrefill | null {

  if (hasExplicitTarget || !pendingOffer) return null;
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
}
