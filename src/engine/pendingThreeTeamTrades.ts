import { stepienStartYear } from './gmActions';
import { isHumanTeam } from './teamControl';
import {
  draftPickAssetError,
  draftPickMarket,
  lockedPickRightsSeasonYear,
  syncDraftOrderWithPicks,
} from './draft';
import { getSeasonPhase } from './playoffs';
import { isPastTradeDeadline } from './schedule';
import { executeThreeTeamTrade, validateThreeTeamTrade, type ThreeTeamTradeInput } from './threeTeamTrades';
import type { LeagueSnapshot, PendingThreeTeamTrade } from './types';

const closed = (s: LeagueSnapshot) =>
  getSeasonPhase(s) !== 'offseason' && isPastTradeDeadline(s.league, s.schedule);

/** True when a proposal includes a pick or pick right that is no longer allowed. */
const hasStalePicks = (s: LeagueSnapshot, offer: PendingThreeTeamTrade) => {
  const pickIds = offer.legs.flatMap((leg) => leg.pickIds);
  return (
    draftPickAssetError(s, pickIds, offer.pickProtections ?? {}, offer.pickSwaps ?? {}) !== null
  );
};

const lockedYearOf = (s: LeagueSnapshot): number | undefined => lockedPickRightsSeasonYear(s);

export function submitThreeTeamProposal(
  s: LeagueSnapshot, input: ThreeTeamTradeInput, id: string, submittedAt: string
): { ok: boolean; error?: string; snapshot?: LeagueSnapshot } {
  if (!input.teamIds.includes(s.userTeamId)) return { ok: false, error: 'Your team must be included.' };
  if (closed(s)) return { ok: false, error: 'The trade deadline has passed.' };
  if ((s.pendingThreeTeamTrades ?? []).some((p) => p.id === id)) {
    return { ok: false, error: 'This proposal already exists.' };
  }
  const assetError = draftPickAssetError(
    s,
    input.legs.flatMap((leg) => leg.pickIds),
    input.pickProtections ?? {},
    input.pickSwaps ?? {}
  );
  if (assetError) return { ok: false, error: assetError };
  const error = validateThreeTeamTrade(
    input,
    s.players,
    s.teams,
    s.futurePicks ?? [],
    s.league.salaryCap,
    lockedYearOf(s),
    getSeasonPhase(s) === 'offseason',
    stepienStartYear(s.league.seasonYear, s.offseason?.phase)
  );
  if (error) return { ok: false, error };
  const proposal: PendingThreeTeamTrade = {
    ...input, id, proposerTeamId: s.userTeamId, approvedTeamIds: [s.userTeamId],
    submittedAt, seasonYear: s.league.seasonYear,
  };
  return { ok: true, snapshot: { ...s, pendingThreeTeamTrades: [...(s.pendingThreeTeamTrades ?? []), proposal] } };
}

export function respondThreeTeamProposal(
  s: LeagueSnapshot, id: string, teamId: string, accept: boolean
): { ok: boolean; error?: string; snapshot?: LeagueSnapshot } {
  const offer = s.pendingThreeTeamTrades?.find((p) => p.id === id);
  if (!offer || !offer.teamIds.includes(teamId) || offer.proposerTeamId === teamId ||
      !s.teams.find((t) => t.id === teamId)?.ownerUserId) {
    return { ok: false, error: 'Proposal not available to this team.' };
  }
  if (accept && closed(s)) return { ok: false, error: 'The trade deadline has passed.' };
  if (accept && hasStalePicks(s, offer)) {
    return { ok: false, error: 'A pick in this proposal is no longer tradeable.' };
  }
  const queue = s.pendingThreeTeamTrades ?? [];
  return { ok: true, snapshot: { ...s, pendingThreeTeamTrades: accept
    ? queue.map((p) => p.id === id ? { ...p, approvedTeamIds: [...new Set([...p.approvedTeamIds, teamId])] } : p)
    : queue.filter((p) => p.id !== id) } };
}

export function withdrawThreeTeamProposal(
  s: LeagueSnapshot, id: string, teamId: string
): { ok: boolean; error?: string; snapshot?: LeagueSnapshot } {
  const offer = s.pendingThreeTeamTrades?.find((p) => p.id === id);
  if (!offer || offer.proposerTeamId !== teamId) return { ok: false, error: 'Proposal not available to this team.' };
  return { ok: true, snapshot: { ...s, pendingThreeTeamTrades: (s.pendingThreeTeamTrades ?? []).filter((p) => p.id !== id) } };
}

/** Resolve ready proposals in submission order, revalidating assets after each deal. */
export function resolveThreeTeamProposals(s: LeagueSnapshot): LeagueSnapshot {
  const queue = s.pendingThreeTeamTrades ?? [];
  if (!queue.length) return s;
  let current = s;
  const waiting: PendingThreeTeamTrade[] = [];
  for (const offer of [...queue].sort((a, b) => a.submittedAt.localeCompare(b.submittedAt) || a.id.localeCompare(b.id))) {
    if (closed(current) || offer.seasonYear !== current.league.seasonYear) continue;
    // A proposal that still carries a pick from a finished draft can no longer run.
    if (hasStalePicks(current, offer)) continue;
    const humanIds = offer.teamIds.filter((id) => isHumanTeam(current.teams.find((t) => t.id === id), ''));
    if (humanIds.some((id) => !offer.approvedTeamIds.includes(id))) {
      waiting.push(offer);
      continue;
    }
    const result = executeThreeTeamTrade(
      offer,
      current.players,
      current.teams,
      current.futurePicks ?? [],
      current.league.seasonYear,
      current.league.salaryCap,
      offer.proposerTeamId,
      offer.approvedTeamIds,
      draftPickMarket(current),
      lockedYearOf(current),
      getSeasonPhase(current) === 'offseason',
      stepienStartYear(current.league.seasonYear, current.offseason?.phase)
    );
    if (!result.ok || !result.data) continue;
    const gameDay = current.league.currentGameDay;
    const summary = 'Three-team trade: ' + offer.legs.map((leg) => {
      const label = (id: string) => current.teams.find((t) => t.id === id)?.abbreviation ?? id;
      return `${label(leg.fromTeamId)} send ${leg.playerIds.length} players and ${leg.pickIds.length} picks to ${label(leg.toTeamId)}`;
    }).join(', ');
    current = syncDraftOrderWithPicks({
      ...current, ...result.data,
      tradeHistory: [{ id: `three-${offer.id}`, seasonYear: current.league.seasonYear, gameDay, summary, kind: 'three-team' as const }, ...(current.tradeHistory ?? [])].slice(0, 30),
      news: [{ text: summary, seasonYear: current.league.seasonYear, gameDay }, ...(current.news ?? [])].slice(0, 100),
    });
  }
  // Keep the same snapshot object when every proposal is still waiting, so
  // callers can use object identity to see whether the queue changed.
  if (
    current === s &&
    waiting.length === queue.length &&
    queue.every((offer) => waiting.some((w) => w.id === offer.id))
  ) {
    return s;
  }
  return { ...current, pendingThreeTeamTrades: waiting };
}
