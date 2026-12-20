import { describeSeasonResult } from './playoffs';
import { LeagueSnapshot, Player, SeasonGoal } from './types';

const top8Average = (players: Player[], teamId: string): number | null => {
  const ratings = players
    .filter((p) => p.teamId === teamId)
    .map((p) => p.ratings.overall)
    .sort((a, b) => b - a)
    .slice(0, 8);
  if (ratings.length === 0) return null;
  return ratings.reduce((sum, r) => sum + r, 0) / ratings.length;
};

/**
 * Builds the user's goals for the current season from roster strength (top-8
 * OVR rank among teams with players). Goals are stored on the snapshot so the
 * Dashboard can show them and beginOffseason can grade them.
 */
export function generateSeasonGoals(snapshot: LeagueSnapshot): SeasonGoal[] {
  const seasonYear = snapshot.league.seasonYear;
  const userTeam = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
  if (!userTeam) return [];
  const ranked = snapshot.teams
    .map((t) => ({ id: t.id, strength: top8Average(snapshot.players, t.id) }))
    .filter((x): x is { id: string; strength: number } => x.strength !== null)
    .sort((a, b) => b.strength - a.strength);
  const rank = ranked.findIndex((x) => x.id === userTeam.id);
  if (rank < 0) return [];
  // 0 = strongest roster in the league, 1 = weakest
  const percentile = ranked.length > 1 ? rank / (ranked.length - 1) : 0;
  const id = (kind: string) => `${seasonYear}-${kind}`;

  if (percentile <= 0.15) {
    return [
      { id: id('wins'), kind: 'wins', target: 52, text: 'Win 52+ games' },
      { id: id('round'), kind: 'round', target: 3, text: 'Reach the Conference Finals' },
      { id: id('title'), kind: 'title', text: 'Win the championship' },
    ];
  }
  if (percentile <= 0.35) {
    return [
      { id: id('wins'), kind: 'wins', target: 46, text: 'Win 46+ games' },
      { id: id('playoffs'), kind: 'playoffs', text: 'Make the playoffs' },
      { id: id('round'), kind: 'round', target: 2, text: 'Win a playoff series' },
    ];
  }
  if (percentile <= 0.65) {
    return [
      { id: id('wins'), kind: 'wins', target: 38, text: 'Win 38+ games' },
      { id: id('playoffs'), kind: 'playoffs', text: 'Make the playoffs' },
    ];
  }
  if (percentile <= 0.85) {
    return [
      { id: id('wins'), kind: 'wins', target: 32, text: 'Win 32+ games' },
      { id: id('playin'), kind: 'playin', text: 'Reach the play-in or playoffs' },
    ];
  }
  return [
    { id: id('wins'), kind: 'wins', target: 26, text: 'Win 26+ games' },
    { id: id('playin'), kind: 'playin', text: 'Reach the play-in or playoffs' },
  ];
}

/** Grades last season's goals. Call after the champion is known (beginOffseason). */
export function evaluateSeasonGoals(snapshot: LeagueSnapshot): SeasonGoal[] {
  const goals = snapshot.seasonGoals;
  if (!goals || goals.length === 0) return [];
  const userTeamId = snapshot.userTeamId;
  const wins = snapshot.teams.find((t) => t.id === userTeamId)?.wins ?? 0;
  const playoffs = snapshot.playoffs ?? null;
  const userSeries = (playoffs?.series ?? []).filter(
    (s) => s.highSeedId === userTeamId || s.lowSeedId === userTeamId
  );
  // Play-in games (round 0) are not the playoff bracket itself.
  const bracketSeries = userSeries.filter((s) => s.round >= 1);
  const madePlayoffs = bracketSeries.length > 0;
  const madePlayInOrPlayoffs = userSeries.length > 0;
  const deepestRound = bracketSeries.reduce((max, s) => Math.max(max, s.round), 0);
  const champion = playoffs?.championId === userTeamId;
  const seasonResult = describeSeasonResult(playoffs, userTeamId);

  return goals.map((g) => {
    let met = false;
    switch (g.kind) {
      case 'wins':
        met = wins >= (g.target ?? 0);
        break;
      case 'playoffs':
        met = madePlayoffs;
        break;
      case 'playin':
        met = madePlayInOrPlayoffs;
        break;
      case 'round':
        met = deepestRound >= (g.target ?? 1);
        break;
      case 'title':
        met = champion;
        break;
    }
    const resultText =
      g.kind === 'wins' ? `${wins} wins` : `${wins} wins, ${seasonResult}`;
    return { ...g, met, resultText };
  });
}

/** Adds season goals to a snapshot that has none for the current season (old saves, first deal). */
export function ensureSeasonGoals(snapshot: LeagueSnapshot): LeagueSnapshot {
  const prefix = `${snapshot.league.seasonYear}-`;
  if (
    snapshot.seasonGoals &&
    snapshot.seasonGoals.length > 0 &&
    snapshot.seasonGoals[0].id.startsWith(prefix)
  ) {
    return snapshot;
  }
  return { ...snapshot, seasonGoals: generateSeasonGoals(snapshot) };
}
