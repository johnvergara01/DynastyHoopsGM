import { useCallback } from 'react';
import { executeTrade, stepienStartYear, validateTrade } from '../engine/gmActions';
import {
  draftPickAssetError,
  draftPickMarket,
  lockedPickRightsSeasonYear as lockedPickRightsYear,
} from '../engine/draft';
import { isPastTradeDeadline } from '../engine/schedule';
import { getSeasonPhase } from '../engine/playoffs';
import { isHumanTeam } from '../engine/teamControl';
import {
  executeThreeTeamTrade,
  type ThreeTeamLeg,
} from '../engine/threeTeamTrades';
import {
  respondThreeTeamProposal,
  submitThreeTeamProposal,
  withdrawThreeTeamProposal,
} from '../engine/pendingThreeTeamTrades';
import { respondUserTrade, submitUserTrade, withdrawUserTrade } from '../engine/userTrades';
import { leagueSyncsToCloud } from '../storage/supabaseClient';
import type { GameSimulationResult } from '../engine/simulateGame';
import type { LeagueSnapshot, PickProtection, PendingCpuTrade } from '../engine/types';
import { applyExecutedTrade } from './tradeRecords';

export interface TradeHandlerDeps {
  snapshot: LeagueSnapshot | null;
  persist: (
    next: LeagueSnapshot,
    nextBoxes?: Record<string, GameSimulationResult>,
    opts?: { auto?: boolean }
  ) => Promise<unknown>;
  withNews: (base: LeagueSnapshot, texts: string[]) => LeagueSnapshot;
  playerName: (
    players: { id: string; firstName: string; lastName: string }[],
    id: string
  ) => string;
  offerUndo: (prev: LeagueSnapshot, label: string) => void;
  dbg: (message: string) => void;
  playerId: string | null;
}

/** Trade execution, proposal and response handlers. */
export function useTradeHandlers(deps: TradeHandlerDeps) {
  const { snapshot, persist, withNews, playerName, offerUndo, dbg, playerId } = deps;

  const handleExecuteTrade = useCallback(
    (
      partnerTeamId: string,
      userOutgoingPlayerIds: string[],
      partnerOutgoingPlayerIds: string[],
      userOutgoingPickIds: string[] = [],
      partnerOutgoingPickIds: string[] = [],
      pickProtections: Record<string, PickProtection> = {},
      pickSwaps: Record<string, string> = {}
    ) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      if (
        getSeasonPhase(snapshot) !== 'offseason' &&
        isPastTradeDeadline(snapshot.league, snapshot.schedule)
      ) {
        return { ok: false, error: 'The trade deadline has passed.' };
      }
      const partner = snapshot.teams.find((t) => t.id === partnerTeamId);
      if (!partner) return { ok: false, error: 'Team not found.' };
      const isOffseason = getSeasonPhase(snapshot) === 'offseason';
      const stepienFromYear = stepienStartYear(snapshot.league.seasonYear, snapshot.offseason?.phase);
      // Current-draft picks are available only until used; no new pick rights on them.
      const assetError = draftPickAssetError(
        snapshot,
        [...userOutgoingPickIds, ...partnerOutgoingPickIds],
        pickProtections,
        pickSwaps
      );
      if (assetError) return { ok: false, error: assetError };
      const lockedPickRightsSeasonYear = lockedPickRightsYear(snapshot);
      const draftInProgress = lockedPickRightsSeasonYear !== undefined;
      const sharedLeague = leagueSyncsToCloud(snapshot);
      // Another GM's team: send a proposal; only that GM can accept or reject it.
      if (isHumanTeam(partner, '') && partner.ownerUserId !== playerId) {
        const submitted = submitUserTrade(snapshot, {
          id: `gm-trade-${snapshot.league.seasonYear}-${snapshot.league.currentGameDay}-${Date.now().toString(36)}`,
          fromTeamId: snapshot.userTeamId,
          toTeamId: partnerTeamId,
          fromPlayerIds: userOutgoingPlayerIds,
          toPlayerIds: partnerOutgoingPlayerIds,
          fromPickIds: userOutgoingPickIds,
          toPickIds: partnerOutgoingPickIds,
          pickProtections,
          pickSwaps,
        });
        if (!submitted.ok || !submitted.snapshot) {
          return { ok: false, error: submitted.error ?? 'Trade offer could not be sent.' };
        }
        dbg(`Trade offer sent to GM team: ${partnerTeamId}`);
        void persist(submitted.snapshot);
        return {
          ok: true,
          queued: true,
          message: `Trade offer sent to ${partner.city} ${partner.name} — waiting for their answer.`,
        };
      }
      // Cloud/multiplayer leagues: offers to CPU teams queue and resolve at the
      // start of the next simulated day (see src/engine/pendingTrades.ts).
      // During the live draft the clock pauses, so draft-day deals execute now.
      if (sharedLeague && !isHumanTeam(partner, '') && !draftInProgress) {
        const validationError = validateTrade(
          snapshot.userTeamId,
          partnerTeamId,
          userOutgoingPlayerIds,
          partnerOutgoingPlayerIds,
          snapshot.players,
          snapshot.teams,
          snapshot.futurePicks ?? [],
          userOutgoingPickIds,
          partnerOutgoingPickIds,
          snapshot.league.salaryCap,
          pickProtections,
          pickSwaps,
          lockedPickRightsSeasonYear,
          isOffseason,
          stepienFromYear
        );
        if (validationError) return { ok: false, error: validationError };
        const pending: PendingCpuTrade = {
          id: `cpu-trade-${snapshot.league.seasonYear}-${snapshot.league.currentGameDay}-${Date.now().toString(36)}`,
          fromTeamId: snapshot.userTeamId,
          toTeamId: partnerTeamId,
          fromPlayerIds: userOutgoingPlayerIds,
          toPlayerIds: partnerOutgoingPlayerIds,
          fromPickIds: userOutgoingPickIds,
          toPickIds: partnerOutgoingPickIds,
          ...(Object.keys(pickProtections).length > 0 ? { pickProtections } : {}),
          ...(Object.keys(pickSwaps).length > 0 ? { pickSwaps } : {}),
          submittedAt: new Date().toISOString(),
          createdGameDay: snapshot.league.currentGameDay,
          seasonYear: snapshot.league.seasonYear,
        };
        dbg(`Trade queued for CPU: ${partnerTeamId}`);
        void persist({
          ...snapshot,
          pendingCpuTrades: [...(snapshot.pendingCpuTrades ?? []), pending],
        });
        return { ok: true, queued: true };
      }
      const res = executeTrade(
        snapshot.userTeamId,
        partnerTeamId,
        userOutgoingPlayerIds,
        partnerOutgoingPlayerIds,
        snapshot.players,
        snapshot.teams,
        snapshot.futurePicks ?? [],
        userOutgoingPickIds,
        partnerOutgoingPickIds,
        snapshot.league.seasonYear,
        snapshot.league.salaryCap,
        pickProtections,
        pickSwaps,
        draftPickMarket(snapshot),
        lockedPickRightsSeasonYear,
        isOffseason,
        stepienFromYear
      );
      if (res.ok && res.data) {
        const userTeam = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
        const outgoingNames = userOutgoingPlayerIds.map((id) =>
          playerName(snapshot.players, id)
        );
        const incomingNames = partnerOutgoingPlayerIds.map((id) =>
          playerName(snapshot.players, id)
        );
        const pickNote =
          userOutgoingPickIds.length + partnerOutgoingPickIds.length > 0
            ? ' (+ draft picks)'
            : '';
        const summary = `Trade: ${userTeam?.abbreviation ?? 'You'} send ${outgoingNames.join(', ') || 'picks'}${pickNote} to ${partner?.abbreviation ?? partnerTeamId} for ${incomingNames.join(', ') || 'picks'}`;
        const { synced, entry } = applyExecutedTrade(snapshot, res.data, summary, 'two-team');
        if (!sharedLeague) offerUndo(snapshot, 'Trade completed');
        dbg(`Trade executed: ${summary}`);
        persist(
          withNews(
            {
              ...synced,
              tradeHistory: [entry, ...(snapshot.tradeHistory ?? [])].slice(0, 30),
            },
            [summary]
          )
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName, offerUndo, dbg, playerId]
  );

  const handleWithdrawPendingTrade = useCallback(
    (id: string) => {
      if (!snapshot) return;
      const next = (snapshot.pendingCpuTrades ?? []).filter((offer) => offer.id !== id);
      void persist({ ...snapshot, pendingCpuTrades: next });
    },
    [snapshot, persist]
  );

  const handleRespondUserTrade = useCallback(
    (offerId: string, accept: boolean) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = respondUserTrade(snapshot, offerId, snapshot.userTeamId, accept);
      if (!res.ok || !res.snapshot) {
        return { ok: false, error: res.error ?? 'Could not answer the trade offer.' };
      }
      // No one-sided undo for a two-GM deal: reverting it locally would erase
      // the other GM's accepted trade without their consent.
      void persist(res.snapshot);
      return { ok: true };
    },
    [snapshot, persist]
  );

  const handleWithdrawUserTrade = useCallback(
    (offerId: string) => {
      if (!snapshot) return;
      const res = withdrawUserTrade(snapshot, offerId, snapshot.userTeamId);
      if (res.ok && res.snapshot) void persist(res.snapshot);
    },
    [snapshot, persist]
  );

  const handleExecuteThreeTeamTrade = useCallback(
    (pkg: {
      teamIds: [string, string, string];
      legs: ThreeTeamLeg[];
      pickProtections?: Record<string, PickProtection>;
      pickSwaps?: Record<string, string>;
    }) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      if (!pkg.teamIds.includes(snapshot.userTeamId)) {
        return { ok: false, error: 'This trade does not include your team.' };
      }
      if (
        getSeasonPhase(snapshot) !== 'offseason' &&
        isPastTradeDeadline(snapshot.league, snapshot.schedule)
      ) {
        return { ok: false, error: 'The trade deadline has passed.' };
      }
      const assetError = draftPickAssetError(
        snapshot,
        pkg.legs.flatMap((leg) => leg.pickIds),
        pkg.pickProtections ?? {},
        pkg.pickSwaps ?? {}
      );
      if (assetError) return { ok: false, error: assetError };
      const lockedPickRightsSeasonYear = lockedPickRightsYear(snapshot);
      const sharedLeague = leagueSyncsToCloud(snapshot);
      if (sharedLeague) {
        const queued = submitThreeTeamProposal(snapshot, pkg, `three-${Date.now()}-${snapshot.userTeamId}`, new Date().toISOString());
        if (queued.ok && queued.snapshot) void persist(queued.snapshot);
        return { ok: queued.ok, error: queued.error, queued: queued.ok };
      }
      const res = executeThreeTeamTrade(
        {
          teamIds: pkg.teamIds,
          legs: pkg.legs,
          ...(pkg.pickProtections ? { pickProtections: pkg.pickProtections } : {}),
          ...(pkg.pickSwaps ? { pickSwaps: pkg.pickSwaps } : {}),
        },
        snapshot.players,
        snapshot.teams,
        snapshot.futurePicks ?? [],
        snapshot.league.seasonYear,
        snapshot.league.salaryCap,
        snapshot.userTeamId,
        undefined,
        draftPickMarket(snapshot),
        lockedPickRightsSeasonYear,
        getSeasonPhase(snapshot) === 'offseason',
        stepienStartYear(snapshot.league.seasonYear, snapshot.offseason?.phase)
      );
      if (res.ok && res.data) {
        const abbr = (id: string) => {
          if (id === snapshot.userTeamId) return 'You';
          return snapshot.teams.find((t) => t.id === id)?.abbreviation ?? id;
        };
        const assetNames = (playerIds: string[], pickIds: string[]) =>
          [
            ...playerIds.map((id) => playerName(snapshot.players, id)),
            ...pickIds.map((id) => {
              const fp = (snapshot.futurePicks ?? []).find((x) => x.id === id);
              return fp ? `${fp.seasonYear} R${fp.round} pick` : 'pick';
            }),
          ].join(', ');
        const summary = pkg.legs
          .map(
            (leg) =>
              `${abbr(leg.fromTeamId)} send ${assetNames(leg.playerIds, leg.pickIds)} to ${abbr(
                leg.toTeamId
              )}`
          )
          .join('; ');
        const { synced, entry } = applyExecutedTrade(snapshot, res.data, summary, 'three-team');
        if (!sharedLeague) offerUndo(snapshot, 'Three-team trade completed');
        persist(
          withNews(
            {
              ...synced,
              tradeHistory: [entry, ...(snapshot.tradeHistory ?? [])].slice(0, 30),
            },
            [`Three-team trade: ${summary}`]
          )
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName, offerUndo]
  );

  const handleThreeTeamResponse = useCallback((id: string, accept: boolean | 'withdraw') => {
    if (!snapshot) return { ok: false, error: 'League not loaded.' };
    const res = accept === 'withdraw'
      ? withdrawThreeTeamProposal(snapshot, id, snapshot.userTeamId)
      : respondThreeTeamProposal(snapshot, id, snapshot.userTeamId, accept);
    if (res.ok && res.snapshot) void persist(res.snapshot);
    return { ok: res.ok, error: res.error };
  }, [snapshot, persist]);

  const handleRespondToTradeOffer = useCallback(
    (accept: boolean) => {
      const offer = snapshot?.pendingTradeOffers?.find((o) => o.toTeamId === snapshot.userTeamId) ??
        (snapshot?.pendingTradeOffer?.toTeamId === snapshot?.userTeamId ? snapshot?.pendingTradeOffer : null);
      if (!snapshot || !offer) {
        return { ok: false, error: 'No pending trade offer.' };
      }
      const remainingOffers = (snapshot.pendingTradeOffers ?? []).filter((o) => o.id !== offer.id);
      if (offer.toTeamId !== snapshot.userTeamId) {
        return { ok: false, error: 'That offer is for another team.' };
      }
      const cpuTeam = snapshot.teams.find((t) => t.id === offer.fromTeamId);
      const cpuName = cpuTeam ? `${cpuTeam.city} ${cpuTeam.name}` : 'A CPU team';

      if (!accept) {
        persist(
          withNews(
            { ...snapshot, pendingTradeOffer: snapshot.pendingTradeOffer?.id === offer.id ? null : snapshot.pendingTradeOffer, pendingTradeOffers: remainingOffers },
            [`You decline ${cpuName}'s trade offer`]
          )
        );
        return { ok: true };
      }

      if (
        accept &&
        getSeasonPhase(snapshot) !== 'offseason' &&
        isPastTradeDeadline(snapshot.league, snapshot.schedule)
      ) {
        return { ok: false, error: 'The trade deadline has passed.' };
      }

      const assetError = draftPickAssetError(
        snapshot,
        [...offer.userPickIds, ...offer.cpuPickIds],
        offer.pickProtections ?? {},
        offer.pickSwaps ?? {}
      );
      if (assetError) return { ok: false, error: assetError };
      const lockedPickRightsSeasonYear = lockedPickRightsYear(snapshot);
      const res = executeTrade(
        snapshot.userTeamId,
        offer.fromTeamId,
        offer.userPlayerIds,
        offer.cpuPlayerIds,
        snapshot.players,
        snapshot.teams,
        snapshot.futurePicks ?? [],
        offer.userPickIds,
        offer.cpuPickIds,
        snapshot.league.seasonYear,
        snapshot.league.salaryCap,
        offer.pickProtections ?? {},
        offer.pickSwaps ?? {},
        draftPickMarket(snapshot),
        lockedPickRightsSeasonYear,
        getSeasonPhase(snapshot) === 'offseason',
        stepienStartYear(snapshot.league.seasonYear, snapshot.offseason?.phase)
      );
      if (res.ok && res.data) {
        const outgoingNames = offer.userPlayerIds.map((id) =>
          playerName(snapshot.players, id)
        );
        const incomingNames = offer.cpuPlayerIds.map((id) =>
          playerName(snapshot.players, id)
        );
        const pickNote =
          offer.userPickIds.length + offer.cpuPickIds.length > 0
            ? ' (+ draft picks)'
            : '';
        const summary = `You accept ${cpuName}'s offer: send ${outgoingNames.join(', ') || 'picks'}${pickNote} for ${incomingNames.join(', ') || 'picks'}`;
        const { synced, entry } = applyExecutedTrade(snapshot, res.data, summary, 'two-team', {
          pendingTradeOffer: snapshot.pendingTradeOffer?.id === offer.id ? null : snapshot.pendingTradeOffer,
          pendingTradeOffers: remainingOffers,
        });
        if (!leagueSyncsToCloud(snapshot)) offerUndo(snapshot, 'Trade accepted');
        persist(
          withNews(
            {
              ...synced,
              tradeHistory: [entry, ...(snapshot.tradeHistory ?? [])].slice(0, 30),
            },
            [summary]
          )
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName, offerUndo]
  );


  return {
    handleExecuteTrade,
    handleWithdrawPendingTrade,
    handleRespondUserTrade,
    handleWithdrawUserTrade,
    handleExecuteThreeTeamTrade,
    handleThreeTeamResponse,
    handleRespondToTradeOffer,
  };
}
