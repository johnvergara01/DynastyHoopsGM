/**
 * User-to-user trade proposals: submit, accept/reject, withdraw.
 * Both teams must be user-controlled (`ownerUserId` set) and different.
 * Pure functions: snapshot in -> new snapshot out.
 */
import { isHumanTeam } from './teamControl';
import {
  draftPickAssetError,
  draftPickMarket,
  lockedPickRightsSeasonYear,
  syncDraftOrderWithPicks,
} from './draft';
import { executeTrade, stepienStartYear, validateTrade } from './gmActions';
import { getSeasonPhase } from './playoffs';
import { isPastTradeDeadline } from './schedule';
import type {
  LeagueAlert,
  LeagueSnapshot,
  PendingUserTrade,
  PickProtection,
  Player,
  TradeHistoryEntry,
} from './types';

interface TradeTerms {
  fromPlayerIds: string[];
  toPlayerIds: string[];
  fromPickIds: string[];
  toPickIds: string[];
  pickProtections?: Record<string, PickProtection>;
  pickSwaps?: Record<string, string>;
}

export interface UserTradeActionResult {
  ok: boolean;
  error?: string;
  snapshot?: LeagueSnapshot;
  executed?: boolean;
}

const tradeWindowClosed = (snapshot: LeagueSnapshot): boolean =>
  getSeasonPhase(snapshot) !== 'offseason' &&
  isPastTradeDeadline(snapshot.league, snapshot.schedule);

const isUserTeam = (snapshot: LeagueSnapshot, teamId: string): boolean => {
  const team = snapshot.teams.find((t) => t.id === teamId);
  return isHumanTeam(team, '');
};

const playerLabel = (players: Player[], id: string): string => {
  const p = players.find((x) => x.id === id);
  return p ? `${p.firstName} ${p.lastName}` : id;
};

export function submitUserTrade(
  snapshot: LeagueSnapshot,
  offer: TradeTerms & { fromTeamId: string; toTeamId: string; id: string }
): UserTradeActionResult {
  const { fromTeamId, toTeamId } = offer;
  if (fromTeamId === toTeamId) {
    return { ok: false, error: 'You cannot trade with your own team.' };
  }
  if (!isUserTeam(snapshot, toTeamId)) {
    return { ok: false, error: 'That team is not controlled by another GM.' };
  }
  if (!isUserTeam(snapshot, fromTeamId)) {
    return { ok: false, error: 'Your team is not set up for user trades.' };
  }
  if (tradeWindowClosed(snapshot)) {
    return { ok: false, error: 'The trade deadline has passed.' };
  }
  const assetError = draftPickAssetError(
    snapshot,
    [...offer.fromPickIds, ...offer.toPickIds],
    offer.pickProtections ?? {},
    offer.pickSwaps ?? {}
  );
  if (assetError) return { ok: false, error: assetError };
  const lockedYear = lockedPickRightsSeasonYear(snapshot);
  const stepienFromYear = stepienStartYear(snapshot.league.seasonYear, snapshot.offseason?.phase);
  const validationError = validateTrade(
    fromTeamId,
    toTeamId,
    offer.fromPlayerIds,
    offer.toPlayerIds,
    snapshot.players,
    snapshot.teams,
    snapshot.futurePicks ?? [],
    offer.fromPickIds,
    offer.toPickIds,
    snapshot.league.salaryCap,
    offer.pickProtections ?? {},
    offer.pickSwaps ?? {},
    lockedYear,
    getSeasonPhase(snapshot) === 'offseason',
    stepienFromYear
  );
  if (validationError) return { ok: false, error: validationError };

  const pending: PendingUserTrade = {
    id: offer.id,
    fromTeamId,
    toTeamId,
    fromPlayerIds: offer.fromPlayerIds,
    toPlayerIds: offer.toPlayerIds,
    fromPickIds: offer.fromPickIds,
    toPickIds: offer.toPickIds,
    ...(offer.pickProtections ? { pickProtections: offer.pickProtections } : {}),
    ...(offer.pickSwaps ? { pickSwaps: offer.pickSwaps } : {}),
    createdGameDay: snapshot.league.currentGameDay,
    seasonYear: snapshot.league.seasonYear,
    submittedAt: new Date().toISOString(),
  };
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      pendingUserTrades: [...(snapshot.pendingUserTrades ?? []), pending],
    },
  };
}

export function withdrawUserTrade(
  snapshot: LeagueSnapshot,
  offerId: string,
  requesterTeamId: string
): UserTradeActionResult {
  const offer = (snapshot.pendingUserTrades ?? []).find((o) => o.id === offerId);
  if (!offer) return { ok: false, error: 'Trade offer not found.' };
  if (offer.fromTeamId !== requesterTeamId) {
    return { ok: false, error: 'Only the team that sent the offer can withdraw it.' };
  }
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      pendingUserTrades: (snapshot.pendingUserTrades ?? []).filter((o) => o.id !== offerId),
    },
  };
}

export function respondUserTrade(
  snapshot: LeagueSnapshot,
  offerId: string,
  responderTeamId: string,
  accept: boolean
): UserTradeActionResult {
  const offer = (snapshot.pendingUserTrades ?? []).find((o) => o.id === offerId);
  if (!offer) return { ok: false, error: 'Trade offer not found.' };
  if (offer.seasonYear !== snapshot.league.seasonYear) {
    return { ok: false, error: 'This trade proposal has expired.' };
  }
  if (offer.toTeamId !== responderTeamId) {
    return { ok: false, error: 'That trade offer is for another GM.' };
  }
  const withoutOffer: LeagueSnapshot = {
    ...snapshot,
    pendingUserTrades: (snapshot.pendingUserTrades ?? []).filter((o) => o.id !== offerId),
  };
  if (!accept) {
    const responder = snapshot.teams.find((t) => t.id === offer.toTeamId);
    const responderName = responder ? `${responder.city} ${responder.name}` : offer.toTeamId;
    const alert: LeagueAlert = {
      id: `${offer.id}-declined`,
      teamId: offer.fromTeamId,
      kind: 'trade-declined',
      title: 'Trade declined',
      body: `${responderName} declined your trade proposal.`,
      createdAt: new Date().toISOString(),
    };
    return {
      ok: true,
      executed: false,
      snapshot: {
        ...withoutOffer,
        leagueAlerts: [alert, ...(snapshot.leagueAlerts ?? [])].slice(0, 20),
      },
    };
  }
  if (tradeWindowClosed(snapshot)) {
    return { ok: false, error: 'The trade deadline has passed.' };
  }
  const assetError = draftPickAssetError(
    snapshot,
    [...offer.fromPickIds, ...offer.toPickIds],
    offer.pickProtections ?? {},
    offer.pickSwaps ?? {}
  );
  if (assetError) return { ok: false, error: assetError };
  const lockedYear = lockedPickRightsSeasonYear(snapshot);
  const res = executeTrade(
    offer.fromTeamId,
    offer.toTeamId,
    offer.fromPlayerIds,
    offer.toPlayerIds,
    snapshot.players,
    snapshot.teams,
    snapshot.futurePicks ?? [],
    offer.fromPickIds,
    offer.toPickIds,
    offer.seasonYear,
    snapshot.league.salaryCap,
    offer.pickProtections ?? {},
    offer.pickSwaps ?? {},
    draftPickMarket(snapshot),
    lockedYear,
    getSeasonPhase(snapshot) === 'offseason',
    stepienStartYear(snapshot.league.seasonYear, snapshot.offseason?.phase)
  );
  if (!res.ok || !res.data) {
    return { ok: false, error: res.error ?? 'Trade could not be completed.' };
  }
  const fromTeam = res.data.teams.find((t) => t.id === offer.fromTeamId);
  const toTeam = res.data.teams.find((t) => t.id === offer.toTeamId);
  const outgoingNames = offer.fromPlayerIds.map((id) => playerLabel(res.data!.players, id));
  const incomingNames = offer.toPlayerIds.map((id) => playerLabel(res.data!.players, id));
  const pickNote =
    offer.fromPickIds.length + offer.toPickIds.length > 0 ? ' (+ draft picks)' : '';
  const summary = `Trade agreed: ${fromTeam?.abbreviation ?? offer.fromTeamId} send ${
    outgoingNames.join(', ') || 'picks'
  }${pickNote} to ${toTeam?.abbreviation ?? offer.toTeamId} for ${
    incomingNames.join(', ') || 'picks'
  }`;
  const gameDay = snapshot.league.currentGameDay;
  const entry: TradeHistoryEntry = {
    id: `trade-${offer.seasonYear}-${gameDay}-${offer.id}`,
    seasonYear: offer.seasonYear,
    gameDay,
    summary,
    kind: 'two-team',
  };
  const alert: LeagueAlert = {
    id: `${offer.id}-accepted`,
    teamId: offer.fromTeamId,
    kind: 'trade-accepted',
    title: 'Trade accepted',
    body: summary,
    createdAt: new Date().toISOString(),
  };
  const synced = syncDraftOrderWithPicks({
    ...withoutOffer,
    players: res.data.players,
    teams: res.data.teams,
    futurePicks: res.data.futurePicks,
    leagueAlerts: [alert, ...(snapshot.leagueAlerts ?? [])].slice(0, 20),
    tradeHistory: [entry, ...(snapshot.tradeHistory ?? [])].slice(0, 30),
    news: [
      {
        text: summary,
        seasonYear: snapshot.league.seasonYear,
        gameDay,
      },
      ...(snapshot.news ?? []),
    ].slice(0, 100),
  });
  return { ok: true, executed: true, snapshot: synced };
}
