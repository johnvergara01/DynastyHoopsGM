/**
 * Pending CPU trade resolution (multiplayer prep): user teams submit offers to
 * CPU-controlled teams, and the CPU resolves them at the start of the next
 * simulated day. Pure and deterministic: no randomness, stable ordering.
 *
 * Rules:
 *  - Offers per CPU team are ranked from the CPU's perspective: accepted offers
 *    first, then higher value surplus, then earlier submission, then id.
 *  - Offers that touch the same player or pick conflict; the CPU takes the
 *    best-ranked acceptable offer and declines the rest of that conflict.
 *  - Offers with no asset conflict all go through when they pass the normal
 *    trade rules (salary matching, roster limits, Stepien, deadline).
 *  - Assets used by a trade that executes are consumed, so later offers in the
 *    same tick cannot reuse them.
 *  - Offers that target a team claimed by a user are declined here
 *    (user-to-user trades use their own accept/reject flow).
 */
import { isHumanTeam } from './teamControl';
import {
  draftPickAssetError,
  draftPickMarket,
  lockedPickRightsSeasonYear,
  syncDraftOrderWithPicks,
} from './draft';
import { buildTradeContext, evaluateTradeAcceptance, executeTrade, stepienStartYear } from './gmActions';
import { getSeasonPhase } from './playoffs';
import { isPastTradeDeadline } from './schedule';
import type {
  FutureDraftPick,
  LeagueNewsItem,
  LeagueSnapshot,
  PendingCpuTrade,
  Player,
  TradeHistoryEntry,
} from './types';

export interface PendingTradeRejection {
  id: string;
  fromTeamId: string;
  toTeamId: string;
  reason: string;
}

export interface PendingTradesResult {
  snapshot: LeagueSnapshot;
  news: LeagueNewsItem[];
  executedIds: string[];
  rejected: PendingTradeRejection[];
}

interface RankedOffer {
  offer: PendingCpuTrade;
  accepted: boolean;
  surplus: number;
}

const offerAssets = (offer: PendingCpuTrade): string[] => [
  ...offer.fromPlayerIds,
  ...offer.toPlayerIds,
  ...offer.fromPickIds,
  ...offer.toPickIds,
];

const playerLabel = (players: Player[], id: string): string => {
  const p = players.find((x) => x.id === id);
  return p ? `${p.firstName} ${p.lastName}` : id;
};

const rankOffer = (offer: PendingCpuTrade, snapshot: LeagueSnapshot): RankedOffer => {
  const picks = snapshot.futurePicks ?? [];
  const picksForAcceptance = picks.map((fp) => {
    const protection = offer.pickProtections?.[fp.id];
    return protection ? { ...fp, protection: { ...protection } } : fp;
  });
  const ctx = buildTradeContext(
    snapshot.teams,
    snapshot.players,
    picksForAcceptance,
    offer.seasonYear,
    snapshot.league.salaryCap,
    draftPickMarket(snapshot)
  );
  const verdict = evaluateTradeAcceptance(
    offer.toTeamId,
    offer.fromPlayerIds,
    offer.fromPickIds,
    offer.toPlayerIds,
    offer.toPickIds,
    snapshot.players,
    snapshot.teams,
    picksForAcceptance,
    offer.seasonYear,
    snapshot.league.salaryCap,
    ctx,
    offer.pickSwaps ?? {}
  );
  return {
    offer,
    accepted: verdict.accepted,
    surplus: verdict.incoming - verdict.outgoing,
  };
};

export function resolvePendingCpuTrades(snapshot: LeagueSnapshot): PendingTradesResult {
  const queue = snapshot.pendingCpuTrades ?? [];
  if (queue.length === 0) {
    return { snapshot, news: [], executedIds: [], rejected: [] };
  }

  let players = snapshot.players;
  let teams = snapshot.teams;
  let futurePicks: FutureDraftPick[] = snapshot.futurePicks ?? [];
  let nextSnapshot: LeagueSnapshot = { ...snapshot, pendingCpuTrades: [] };
  const news: LeagueNewsItem[] = [];
  const tradeHistory: TradeHistoryEntry[] = [...(snapshot.tradeHistory ?? [])];
  const executedIds: string[] = [];
  const rejected: PendingTradeRejection[] = [];
  const consumed = new Set<string>();

  const deadlineClosed =
    getSeasonPhase(snapshot) !== 'offseason' &&
    isPastTradeDeadline(snapshot.league, snapshot.schedule);
  const lockedYear = lockedPickRightsSeasonYear(snapshot);

  const reject = (offer: PendingCpuTrade, reason: string) => {
    rejected.push({
      id: offer.id,
      fromTeamId: offer.fromTeamId,
      toTeamId: offer.toTeamId,
      reason,
    });
  };

  // Group offers by CPU target team, stable by team id.
  const byTarget = new Map<string, PendingCpuTrade[]>();
  for (const offer of queue) {
    const list = byTarget.get(offer.toTeamId) ?? [];
    list.push(offer);
    byTarget.set(offer.toTeamId, list);
  }

  for (const targetId of [...byTarget.keys()].sort()) {
    const offers = byTarget.get(targetId) ?? [];
    const target = teams.find((t) => t.id === targetId);
    if (!target) {
      for (const offer of offers) reject(offer, 'Target team no longer exists.');
      continue;
    }
    if (isHumanTeam(target, '')) {
      for (const offer of offers) {
        reject(offer, 'Target team is now user-controlled.');
      }
      continue;
    }
    if (deadlineClosed) {
      for (const offer of offers) reject(offer, 'The trade deadline has passed.');
      continue;
    }

    const ranked = offers
      .map((offer) => rankOffer(offer, { ...snapshot, players, teams, futurePicks }))
      .sort((a, b) => {
        if (a.accepted !== b.accepted) return a.accepted ? -1 : 1;
        if (b.surplus !== a.surplus) return b.surplus - a.surplus;
        const timeDiff = a.offer.submittedAt.localeCompare(b.offer.submittedAt);
        if (timeDiff !== 0) return timeDiff;
        return a.offer.id.localeCompare(b.offer.id);
      });

    for (const { offer } of ranked) {
      if (offer.seasonYear !== snapshot.league.seasonYear) {
        reject(offer, 'This trade offer has expired.');
        continue;
      }
      const working: LeagueSnapshot = { ...snapshot, players, teams, futurePicks };
      const assetError = draftPickAssetError(
        working,
        [...offer.fromPickIds, ...offer.toPickIds],
        offer.pickProtections ?? {},
        offer.pickSwaps ?? {}
      );
      if (assetError) {
        reject(offer, assetError);
        continue;
      }
      const assets = offerAssets(offer);
      if (assets.some((id) => consumed.has(id))) {
        reject(offer, 'Conflicting trade: another offer for the same asset was accepted.');
        continue;
      }
      const res = executeTrade(
        offer.fromTeamId,
        offer.toTeamId,
        offer.fromPlayerIds,
        offer.toPlayerIds,
        players,
        teams,
        futurePicks,
        offer.fromPickIds,
        offer.toPickIds,
        offer.seasonYear,
        snapshot.league.salaryCap,
        offer.pickProtections ?? {},
        offer.pickSwaps ?? {},
        draftPickMarket(working),
        lockedYear,
        getSeasonPhase(snapshot) === 'offseason',
        stepienStartYear(snapshot.league.seasonYear, snapshot.offseason?.phase)
      );
      if (!res.ok || !res.data) {
        reject(offer, res.error ?? 'Trade declined.');
        continue;
      }
      players = res.data.players;
      teams = res.data.teams;
      futurePicks = res.data.futurePicks;
      for (const id of assets) consumed.add(id);
      executedIds.push(offer.id);

      const fromTeam = teams.find((t) => t.id === offer.fromTeamId);
      const toTeam = teams.find((t) => t.id === offer.toTeamId) ?? target;
      const outgoingNames = offer.fromPlayerIds.map((id) => playerLabel(players, id));
      const incomingNames = offer.toPlayerIds.map((id) => playerLabel(players, id));
      const pickNote =
        offer.fromPickIds.length + offer.toPickIds.length > 0 ? ' (+ draft picks)' : '';
      const summary = `Trade: ${fromTeam?.abbreviation ?? offer.fromTeamId} send ${
        outgoingNames.join(', ') || 'picks'
      }${pickNote} to ${toTeam.abbreviation} for ${incomingNames.join(', ') || 'picks'}`;
      const gameDay = snapshot.league.currentGameDay;
      news.push({
        text: summary,
        seasonYear: snapshot.league.seasonYear,
        gameDay,
      });
      tradeHistory.unshift({
        id: `trade-${offer.seasonYear}-${gameDay}-${offer.id}`,
        seasonYear: offer.seasonYear,
        gameDay,
        summary,
        kind: 'two-team',
      });
    }
  }

  if (executedIds.length > 0) {
    nextSnapshot = syncDraftOrderWithPicks({
      ...nextSnapshot,
      players,
      teams,
      futurePicks,
      tradeHistory: tradeHistory.slice(0, 30),
    });
  } else {
    nextSnapshot = {
      ...nextSnapshot,
      tradeHistory: tradeHistory.slice(0, 30),
    };
  }

  return { snapshot: nextSnapshot, news, executedIds, rejected };
}
