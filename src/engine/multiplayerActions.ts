import { getOnTheClock } from './draft';
import type { LeagueSnapshot } from './types';

export interface MultiplayerAction {
  id: string;
  label: string;
  destination: 'trade' | 'hub';
}

/** Current decisions for this franchise. Resolved items disappear automatically. */
export function getMultiplayerActions(snapshot: LeagueSnapshot): MultiplayerAction[] {
  const team = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
  if (!team?.ownerUserId || team.cpuAutopilot) return [];
  const teamId = team.id;
  const actions: MultiplayerAction[] = [];
  const slot = getOnTheClock(snapshot.offseason);
  if (slot?.teamId === teamId) {
    actions.push({ id: 'draft:' + slot.pick, label: 'Your draft pick is on the clock', destination: 'hub' });
  }
  const offers = [...(snapshot.pendingTradeOffers ?? []), ...(snapshot.pendingTradeOffer ? [snapshot.pendingTradeOffer] : [])];
  for (const id of new Set(offers.filter((o) => o.toTeamId === teamId).map((o) => o.id))) {
    actions.push({ id: 'cpu:' + id, label: 'Review a CPU trade offer', destination: 'trade' });
  }
  for (const offer of snapshot.pendingUserTrades ?? []) {
    if (offer.toTeamId === teamId) actions.push({ id: 'gm:' + offer.id, label: 'Respond to a GM trade offer', destination: 'trade' });
  }
  for (const offer of snapshot.pendingThreeTeamTrades ?? []) {
    if (offer.teamIds.includes(teamId) && !offer.approvedTeamIds.includes(teamId)) {
      actions.push({ id: 'three:' + offer.id, label: 'Review a three-team proposal', destination: 'trade' });
    }
  }
  return actions;
}
