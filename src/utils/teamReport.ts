import { projectTeamFinances } from '../engine/finances';
import { getSeasonPhase } from '../engine/playoffs';
import type { LeagueSnapshot } from '../engine/types';

export type TeamReportTab = 'roster' | 'trade' | 'league';

export interface WeeklyTeamReport {
  record: string;
  streak: string;
  lastTen: string;
  bestPlayer: { name: string; line: string };
  capSpace: number;
  capLabel: string;
  nextStep: { title: string; detail: string; tab: TeamReportTab };
}

/**
 * Builds the Hub's weekly team report: record and form, best player, cap
 * space, and one suggested next step. Pure and safe to call every render.
 */
export function buildWeeklyTeamReport(snapshot: LeagueSnapshot): WeeklyTeamReport | null {
  if (snapshot.players.length === 0) return null;
  const team =
    snapshot.teams.find((t) => t.id === snapshot.userTeamId) ?? snapshot.teams[0];
  if (!team) return null;
  const roster = snapshot.players.filter((p) => p.teamId === team.id);
  const played = snapshot.schedule
    .filter(
      (g) =>
        g.played &&
        (g.homeTeamId === team.id || g.awayTeamId === team.id) &&
        g.homeScore !== undefined &&
        g.awayScore !== undefined
    )
    .sort((a, b) => a.gameDay - b.gameDay || a.id.localeCompare(b.id));
  const userWon = (g: (typeof played)[number]) => {
    const isHome = g.homeTeamId === team.id;
    const userScore = isHome ? g.homeScore ?? 0 : g.awayScore ?? 0;
    const oppScore = isHome ? g.awayScore ?? 0 : g.homeScore ?? 0;
    return userScore > oppScore;
  };

  const lastTenGames = played.slice(-10);
  const lastTenWins = lastTenGames.filter(userWon).length;
  const lastTen =
    lastTenGames.length > 0
      ? `L10 ${lastTenWins}-${lastTenGames.length - lastTenWins}`
      : 'No games played';

  let streak = '—';
  if (played.length > 0) {
    const newestWon = userWon(played[played.length - 1]);
    let count = 0;
    for (let i = played.length - 1; i >= 0; i--) {
      if (userWon(played[i]) !== newestWon) break;
      count++;
    }
    streak = `${newestWon ? 'W' : 'L'}${count}`;
  }

  const best = [...roster].sort(
    (a, b) => b.ratings.overall - a.ratings.overall
  )[0];
  const gp = best?.seasonStats.gamesPlayed ?? 0;
  const bestLine = best
    ? gp > 0
      ? `${(best.seasonStats.points / gp).toFixed(1)} PPG · ${(
          best.seasonStats.rebounds / gp
        ).toFixed(1)} RPG · OVR ${best.ratings.overall}`
      : `OVR ${best.ratings.overall}`
    : 'No players';

  const finance = projectTeamFinances(
    team.id,
    snapshot.players,
    snapshot.teams,
    snapshot.league.seasonYear,
    snapshot.league.salaryCap,
    0
  )[0];
  const capSpace = finance?.capSpace ?? 0;
  const capLabel =
    capSpace >= 0
      ? `$${(capSpace / 1_000_000).toFixed(1)}M space`
      : `$${(-capSpace / 1_000_000).toFixed(1)}M over cap`;

  const offersSeen = new Set<string>();
  const offerIds = [
    ...(snapshot.pendingTradeOffers ?? []),
    ...(snapshot.pendingTradeOffer ? [snapshot.pendingTradeOffer] : []),
  ].filter((offer) => {
    if (offer.toTeamId !== team.id || offersSeen.has(offer.id)) return false;
    offersSeen.add(offer.id);
    return true;
  });
  const injured = roster.filter((p) => p.injury);
  const phase = getSeasonPhase(snapshot);

  let nextStep: WeeklyTeamReport['nextStep'];
  if (offerIds.length > 0) {
    nextStep = {
      title: 'Review trade offers',
      detail: `${offerIds.length} trade offer${offerIds.length === 1 ? '' : 's'} waiting`,
      tab: 'trade',
    };
  } else if (phase === 'playoffs') {
    nextStep = {
      title: 'Advance the playoffs',
      detail: 'Check the bracket and playoff leaders',
      tab: 'league',
    };
  } else if (injured.length > 0) {
    nextStep = {
      title: 'Check the injury report',
      detail: `${injured.length} injured player${injured.length === 1 ? '' : 's'} on your roster`,
      tab: 'roster',
    };
  } else if (roster.length < 8) {
    nextStep = {
      title: 'Fill the roster',
      detail: `${roster.length} players signed`,
      tab: 'roster',
    };
  } else if (capSpace < 0) {
    nextStep = {
      title: 'Plan for the cap',
      detail: capLabel,
      tab: 'roster',
    };
  } else {
    const nextGame = snapshot.schedule
      .filter(
        (g) =>
          !g.played && (g.homeTeamId === team.id || g.awayTeamId === team.id)
      )
      .sort((a, b) => a.gameDay - b.gameDay || a.id.localeCompare(b.id))[0];
    if (nextGame) {
      const isHome = nextGame.homeTeamId === team.id;
      const oppId = isHome ? nextGame.awayTeamId : nextGame.homeTeamId;
      const opp = snapshot.teams.find((t) => t.id === oppId);
      nextStep = {
        title: 'Prepare for the next game',
        detail: `${isHome ? 'vs' : 'at'} ${opp?.abbreviation ?? 'TBD'} · Game Day ${nextGame.gameDay}`,
        tab: 'roster',
      };
    } else {
      nextStep = {
        title: 'Check the league',
        detail: 'Review standings, news and season goals',
        tab: 'league',
      };
    }
  }

  return {
    record: `${team.wins}-${team.losses}`,
    streak,
    lastTen,
    bestPlayer: {
      name: best
        ? `${best.firstName.charAt(0)}. ${best.lastName}`
        : 'No players',
      line: bestLine,
    },
    capSpace,
    capLabel,
    nextStep,
  };
}
