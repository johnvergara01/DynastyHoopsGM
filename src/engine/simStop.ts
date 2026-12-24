/**
 * Detects urgent events between two game days so a multi-day simulation can
 * stop early. Pure: takes the snapshot before and after one simulated day.
 */
import { getSeasonPhase } from './playoffs';
import { isPastTradeDeadline, tradeDeadlineDay } from './schedule';
import type { LeagueSnapshot, Team } from './types';

export type SimStopKind = 'tradeOffer' | 'tradeDeadline' | 'playoffs' | 'injury';

export interface SimStopReason {
  kind: SimStopKind;
  title: string;
  message: string;
}

const fullName = (team: Team): string => `${team.city} ${team.name}`;

export function simStopReason(
  before: LeagueSnapshot,
  after: LeagueSnapshot
): SimStopReason | null {
  // A new incoming CPU trade offer for the user's team.
  const offer = after.pendingTradeOffer;
  if (
    offer &&
    offer.toTeamId === after.userTeamId &&
    offer.id !== (before.pendingTradeOffer?.id ?? null)
  ) {
    const from = after.teams.find((t) => t.id === offer.fromTeamId);
    return {
      kind: 'tradeOffer',
      title: 'New trade offer',
      message: `${from ? fullName(from) : 'A team'} sent you a trade offer. Check the Trade tab.`,
    };
  }

  // The deadline day has arrived: stop before it is played so the user can
  // still make last-minute trades while trades are open.
  const deadlineDay = tradeDeadlineDay(after.schedule);
  if (
    !isPastTradeDeadline(before.league, before.schedule) &&
    before.league.currentGameDay < deadlineDay &&
    after.league.currentGameDay === deadlineDay
  ) {
    return {
      kind: 'tradeDeadline',
      title: 'Trade deadline today',
      message: `Trade deadline is today (Day ${deadlineDay}). Make your last trades before you sim past it.`,
    };
  }

  // The regular season ended and the playoffs are ready.
  if (getSeasonPhase(before) === 'regular' && getSeasonPhase(after) !== 'regular') {
    return {
      kind: 'playoffs',
      title: 'Regular season over',
      message: 'The regular season is over. The playoffs are ready.',
    };
  }

  // A user player suffered a season-ending injury.
  const wasSeasonEnding = new Set(
    before.players
      .filter((p) => p.teamId === after.userTeamId && p.injury?.seasonEnding)
      .map((p) => p.id)
  );
  const hurt = after.players.find(
    (p) =>
      p.teamId === after.userTeamId &&
      p.injury?.seasonEnding &&
      !wasSeasonEnding.has(p.id)
  );
  if (hurt) {
    return {
      kind: 'injury',
      title: 'Season-ending injury',
      message: `${hurt.firstName} ${hurt.lastName} has a season-ending injury (${hurt.injury?.description ?? 'injury'}). Check the Roster tab.`,
    };
  }

  return null;
}
