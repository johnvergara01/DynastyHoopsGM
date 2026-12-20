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

/** Deterministic 0..1 hash so season-goal variety is stable for a team and season. */
function hash01(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10_000) / 10_000;
}

/**
 * Builds the user's goals for the current season from roster strength (top-8
 * OVR rank among teams with players). Each tier has two goal sets, picked
 * deterministically per team and season, so two teams of similar strength do
 * not always get the same list. Goals are stored on the snapshot so the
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
  const variant = hash01(`${seasonYear}:${userTeam.id}:goals`) < 0.5 ? 0 : 1;
  const seedGoal = (target: number): SeasonGoal => ({
    id: id('seed'),
    kind: 'seed',
    target,
    text:
      target <= 2
        ? `Earn a top-${target} seed in the conference`
        : `Finish with a top-${target} seed in the conference`,
  });
  const winsGoal = (target: number): SeasonGoal => ({
    id: id('wins'),
    kind: 'wins',
    target,
    text: `Win ${target}+ games`,
  });

  if (percentile <= 0.15) {
    return variant === 0
      ? [
          winsGoal(52),
          { id: id('round'), kind: 'round', target: 3, text: 'Reach the Conference Finals' },
          { id: id('title'), kind: 'title', text: 'Win the championship' },
        ]
      : [winsGoal(50), seedGoal(2), { id: id('title'), kind: 'title', text: 'Win the championship' }];
  }
  if (percentile <= 0.35) {
    return variant === 0
      ? [
          winsGoal(46),
          { id: id('playoffs'), kind: 'playoffs', text: 'Make the playoffs' },
          { id: id('round'), kind: 'round', target: 2, text: 'Win a playoff series' },
        ]
      : [
          winsGoal(45),
          seedGoal(4),
          { id: id('round'), kind: 'round', target: 2, text: 'Win a playoff series' },
        ];
  }
  if (percentile <= 0.65) {
    return variant === 0
      ? [winsGoal(38), { id: id('playoffs'), kind: 'playoffs', text: 'Make the playoffs' }]
      : [winsGoal(40), seedGoal(6)];
  }
  if (percentile <= 0.85) {
    return [
      winsGoal(variant === 0 ? 32 : 34),
      { id: id('playin'), kind: 'playin', text: 'Reach the play-in or playoffs' },
    ];
  }
  return [
    winsGoal(variant === 0 ? 26 : 28),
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
  const seed = playoffs?.seeds?.[userTeamId];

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
      case 'seed':
        met = seed !== undefined && seed <= (g.target ?? 4);
        break;
    }
    const resultText =
      g.kind === 'wins'
        ? `${wins} wins`
        : g.kind === 'seed' && seed !== undefined
          ? `#${seed} seed, ${wins} wins`
          : `${wins} wins, ${seasonResult}`;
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
