/**
 * Target numbers for the realism gap report (scripts/analyzeRealism.ts).
 * Source: real 2025-26 NBA season (regular season 1,230 games, playoffs 85 games).
 * Regular season: Basketball-Reference league averages per game
 *   https://www.basketball-reference.com/leagues/NBA_stats_per_game.html
 * Playoffs: Basketball-Reference 2026 playoffs summary
 *   https://www.basketball-reference.com/playoffs/NBA_2026.html
 * Shot zones: Hoops Lab 2025-26 tabulation (219,131 FGA)
 *   https://hoops-lab.vercel.app/
 * Play types: Synergy-style play-type pages (Spurs/Knicks/Nuggets/Lakers, 2025-26)
 *   used as a 4-team proxy for the league profile.
 * Game shape, leaders: Basketball-Reference 2026 leaders; StatPlaybook /
 *   MrBridge 2025-26 margin and overtime tabulations (approximate +/-0.2pp).
 */

export interface TargetRow {
  key: string;
  label: string;
  target: number;
  tolerance: number;
  digits: number;
  unit: string;
}

const row = (
  key: string,
  label: string,
  target: number,
  tolerance: number,
  digits = 1,
  unit = ''
): TargetRow => ({ key, label, target, tolerance, digits, unit });

/** 2025-26 regular season, per team per game. */
export const REGULAR_SEASON_TARGETS: TargetRow[] = [
  row('pts', 'Points', 115.6, 1.0),
  row('fgm', 'FG made', 42.0, 0.7),
  row('fga', 'FG attempts', 89.1, 1.3),
  row('fgPct', 'FG%', 47.1, 0.6, 1, '%'),
  row('threePa', '3PA', 37.0, 1.0),
  row('threePct', '3P%', 36.0, 0.7, 1, '%'),
  row('twoPct', '2P%', 55.0, 0.7, 1, '%'),
  row('fta', 'FTA', 23.5, 1.0),
  row('ftPct', 'FT%', 78.3, 0.7, 1, '%'),
  row('orb', 'Offensive rebounds', 11.4, 0.7),
  row('trb', 'Total rebounds', 43.8, 1.0),
  row('ast', 'Assists', 26.7, 1.0),
  row('stl', 'Steals', 8.4, 0.5),
  row('blk', 'Blocks', 4.8, 0.4),
  row('tov', 'Turnovers', 14.5, 0.7),
  row('pf', 'Personal fouls', 19.9, 0.9),
  row('pace', 'Pace (poss/48)', 99.4, 1.2),
  row('ortg', 'Off rating', 115.7, 1.0),
  row('tsPct', 'TS%', 58.1, 0.6, 1, '%'),
  row('efgPct', 'eFG%', 54.6, 0.6, 1, '%'),
  row('astPct', 'AST/FGM', 63.7, 2.0, 1, '%'),
  row('tovPct', 'TOV%', 12.7, 0.6, 1, '%'),
  row('orbPct', 'ORB%', 26.0, 1.2, 1, '%'),
];

/** 2025-26 regular season game shape. */
export const GAME_SHAPE_TARGETS: TargetRow[] = [
  row('homeWinPct', 'Home wins', 55.4, 1.8, 1, '%'),
  row('close5Pct', 'Close games (<=5)', 24.6, 1.8, 1, '%'),
  row('blowout20Pct', 'Blowouts (>=20)', 22.8, 1.8, 1, '%'),
  row('otPct', 'Overtime games', 4.4, 1.0, 1, '%'),
  row('avgMargin', 'Average margin', 13.3, 0.7),
];

/** 2025-26 regular season individual leaders (58-game qualifier). */
export const PLAYER_TARGETS: TargetRow[] = [
  row('ppgLeader', 'PPG leader', 33.5, 2.5),
  row('rpgLeader', 'RPG leader', 12.9, 1.2),
  row('apgLeader', 'APG leader', 10.7, 1.2),
  row('spgLeader', 'SPG leader', 2.0, 0.35, 2),
  row('bpgLeader', 'BPG leader', 3.1, 0.45, 1),
  row('tpmLeader', '3PM/g leader', 4.0, 0.5),
  row('players20pp', 'Players 20+ PPG', 33, 4, 0),
  row('players25pp', 'Players 25+ PPG', 13, 3, 0),
];

/** 2025-26 regular season shot zones (4-zone mapping of the NBA chart). */
export const ZONE_TARGETS: TargetRow[] = [
  row('insideShare', 'Inside share', 28.4, 2.2, 1, '%'),
  row('insideFg', 'Inside FG%', 67.1, 1.3, 1, '%'),
  row('closeShare', 'Close share', 20.0, 1.8, 1, '%'),
  row('closeFg', 'Close FG%', 44.6, 1.3, 1, '%'),
  row('midShare', 'Mid-range share', 10.1, 1.3, 1, '%'),
  row('midFg', 'Mid-range FG%', 41.7, 1.3, 1, '%'),
  row('threeShare', 'Three share', 41.5, 2.2, 1, '%'),
  row('threeFg', 'Three FG%', 36.0, 0.8, 1, '%'),
];

const PLAY_TYPE_NAMES: [string, string][] = [
  ['transition', 'Transition'],
  ['spotUp', 'Spot up'],
  ['pnrBallHandler', 'P&R ball handler'],
  ['pnrRollMan', 'P&R roll man'],
  ['isolation', 'Isolation'],
  ['cut', 'Cut'],
  ['offScreen', 'Off screen'],
  ['handoff', 'Handoff'],
  ['postUp', 'Post up'],
  ['putback', 'Putback'],
  ['misc', 'Misc'],
];

const PLAY_SHARE_TARGETS: Record<string, [number, number]> = {
  transition: [18.5, 1.8],
  spotUp: [23.5, 2.2],
  pnrBallHandler: [15.0, 1.6],
  pnrRollMan: [5.2, 0.9],
  isolation: [7.0, 1.0],
  cut: [6.5, 1.0],
  offScreen: [4.5, 0.9],
  handoff: [4.5, 0.9],
  postUp: [3.5, 0.8],
  putback: [5.0, 0.9],
  misc: [6.8, 1.1],
};

const PLAY_PPP_TARGETS: Record<string, [number, number]> = {
  transition: [1.15, 0.06],
  spotUp: [1.05, 0.06],
  pnrBallHandler: [0.93, 0.06],
  pnrRollMan: [1.2, 0.08],
  isolation: [0.95, 0.07],
  cut: [1.35, 0.08],
  offScreen: [1.02, 0.08],
  handoff: [1.0, 0.08],
  postUp: [1.0, 0.08],
  putback: [1.15, 0.08],
  misc: [0.6, 0.12],
};

/** Synergy-style play-type share (%, of offensive plays) and points per play. */
export const PLAY_TYPE_TARGETS: TargetRow[] = PLAY_TYPE_NAMES.flatMap(([key, label]) => [
  row(`playShare.${key}`, `${label} share`, PLAY_SHARE_TARGETS[key][0], PLAY_SHARE_TARGETS[key][1], 1, '%'),
  row(`playPpp.${key}`, `${label} PPP`, PLAY_PPP_TARGETS[key][0], PLAY_PPP_TARGETS[key][1], 2),
]);

/** 2025-26 playoffs, per team per game. */
export const PLAYOFF_TARGETS: TargetRow[] = [
  row('pts', 'Points', 107.9, 1.6),
  row('fga', 'FG attempts', 85.1, 1.5),
  row('fgPct', 'FG%', 45.2, 0.8, 1, '%'),
  row('threePa', '3PA', 34.4, 1.3),
  row('threePct', '3P%', 34.8, 1.0, 1, '%'),
  row('fta', 'FTA', 24.8, 1.3),
  row('ftPct', 'FT%', 76.8, 1.0, 1, '%'),
  row('trb', 'Total rebounds', 42.5, 1.3),
  row('ast', 'Assists', 23.3, 1.2),
  row('stl', 'Steals', 8.0, 0.6),
  row('blk', 'Blocks', 5.1, 0.5),
  row('tov', 'Turnovers', 14.4, 0.9),
  row('pf', 'Personal fouls', 22.0, 1.1),
  row('pace', 'Pace (poss/48)', 95.7, 1.6),
  row('ortg', 'Off rating', 112.0, 1.4),
  row('tsPct', 'TS%', 56.2, 0.8, 1, '%'),
  row('efgPct', 'eFG%', 52.2, 0.8, 1, '%'),
  row('threeArPct', '3PAr', 40.4, 1.5, 1, '%'),
  row('homeWinPct', 'Home wins', 55.3, 9.0, 1, '%'),
  row('avgMargin', 'Average margin', 14.3, 2.0),
];

export const NBA_2026_SOURCES = [
  'Basketball-Reference 2025-26 league averages and 2026 playoffs summary',
  'Hoops Lab 2025-26 shot-zone tabulation',
  'Synergy-style play-type team pages (4-team proxy, 2025-26)',
  'StatPlaybook / MrBridge 2025-26 game margin and overtime tabulations',
];
