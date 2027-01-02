/**
 * GM achievements for the human player — derived purely from the snapshot
 * (season history, roster awards, trades, schedule streaks). No stored state:
 * old saves light up achievements as soon as they load.
 */
import { historyPlayoffResultForTeam, historyRecordForTeam } from './records';
import type { LeagueSnapshot, ScheduledGame } from './types';

export interface AchievementProgress {
  current: number;
  target: number;
}

export interface Achievement {
  id: string;
  title: string;
  description: string;
  /** Emoji glyph, matching the Milestone icon style. */
  icon: string;
  unlocked: boolean;
  /** Numeric progress toward the target when the achievement is count-based. */
  progress?: AchievementProgress;
  /** Human-readable context, e.g. the season year it was unlocked. */
  detail?: string;
}

const isPlayoffBerth = (result?: string) =>
  !!result &&
  result !== 'Missed the playoffs' &&
  !result.startsWith('Lost in the Play-In');

interface WinStreaks {
  current: number;
  best: number;
}

/**
 * Win/loss streaks for the user's team from the regular-season schedule.
 * Only decided games with scores count; unplayed and forfeit-less rows are
 * skipped by requiring both scores to be present.
 */
function userWinStreaks(snapshot: LeagueSnapshot): WinStreaks {
  const teamId = snapshot.userTeamId;
  const games = (snapshot.schedule ?? [])
    .filter(
      (g: ScheduledGame) =>
        g.played &&
        g.homeScore !== undefined &&
        g.awayScore !== undefined &&
        (g.homeTeamId === teamId || g.awayTeamId === teamId)
    )
    .sort((a, b) => a.gameDay - b.gameDay);

  let current = 0;
  let best = 0;
  let run = 0;
  let runIsWin = false;
  for (const g of games) {
    const teamScore = g.homeTeamId === teamId ? g.homeScore! : g.awayScore!;
    const oppScore = g.homeTeamId === teamId ? g.awayScore! : g.homeScore!;
    const won = teamScore > oppScore;
    const lost = teamScore < oppScore;
    if (!won && !lost) continue; // tie shouldn't happen, but never count it
    if (run === 0 || won === runIsWin) {
      run += 1;
      runIsWin = won;
    } else {
      run = 1;
      runIsWin = won;
    }
    if (runIsWin) {
      best = Math.max(best, run);
      current = run;
    } else {
      current = 0;
    }
  }
  return { current, best };
}

/**
 * The full achievement catalog. `unlocked`/`progress`/`detail` are computed
 * from the snapshot on every call — cheap enough to run per render.
 */
export function computeAchievements(snapshot: LeagueSnapshot): Achievement[] {
  const { history = [], players, userTeamId, hallOfFame = [], tradeHistory = [] } = snapshot;
  const out: Achievement[] = [];

  const titles = history.filter((h) => h.championTeamId === userTeamId);
  const latestTitleYear = titles.reduce((m, h) => Math.max(m, h.seasonYear), 0);
  const results = history.map((h) => historyPlayoffResultForTeam(h, userTeamId));
  const berths = results.filter(isPlayoffBerth);
  const finalsAppearances =
    results.filter((r) => r === 'Lost in the Finals').length + titles.length;
  // A Finals trip or title also means the team reached the Conference Finals.
  const confFinals =
    results.filter((r) => r === 'Lost in the Conference Finals').length + finalsAppearances;

  // "50-Win Season" is the most wins in a season, not the best win percentage
  // (a 49-31 season can have a higher percentage than 50-32).
  let bestWins = 0;
  for (const h of history) {
    const raw = historyRecordForTeam(h, userTeamId);
    const match = /^(\d+)\s*-\s*(\d+)$/.exec(typeof raw === 'string' ? raw.trim() : '');
    if (match) bestWins = Math.max(bestWins, Number(match[1]));
  }
  const streaks = userWinStreaks(snapshot);

  const roster = players.filter((p) => p.teamId === userTeamId);
  const royCount = roster.filter((p) => (p.awards?.roy ?? 0) > 0).length;
  const mvpCount = roster.filter((p) => (p.awards?.mvps ?? 0) > 0).length;
  const allNbaCore = roster.filter((p) => (p.awards?.allNba ?? 0) > 0).length;
  const hofCount = hallOfFame.filter((h) => h.teamId === userTeamId).length;

  const tradeCount = tradeHistory.length;
  const threeTeamTrades = tradeHistory.filter((t) => t.kind === 'three-team').length;

  const push = (
    id: string,
    title: string,
    description: string,
    icon: string,
    unlocked: boolean,
    progress?: AchievementProgress,
    detail?: string
  ) => out.push({ id, title, description, icon, unlocked, progress, detail });

  // -- Legacy -------------------------------------------------------------
  push(
    'first-title',
    'First Championship',
    'Win the league title.',
    '🏆',
    titles.length >= 1,
    { current: Math.min(titles.length, 1), target: 1 },
    latestTitleYear > 0 ? `${latestTitleYear} season` : undefined
  );
  push(
    'dynasty',
    'Dynasty',
    'Win 3 championships.',
    '👑',
    titles.length >= 3,
    { current: Math.min(titles.length, 3), target: 3 },
    titles.length > 0 ? `${titles.length} titles` : undefined
  );
  push(
    'finals-regular',
    'Finals Regular',
    'Reach the Finals 3 times.',
    '🥈',
    finalsAppearances >= 3,
    { current: Math.min(finalsAppearances, 3), target: 3 },
    finalsAppearances > 0 ? `${finalsAppearances} appearances` : undefined
  );
  push(
    'conf-finals',
    'Conference Finals',
    'Reach the Conference Finals.',
    '🥉',
    confFinals >= 1,
    { current: Math.min(confFinals, 1), target: 1 }
  );
  push(
    'playoff-berth',
    'Playoff Berth',
    'Make the playoffs for the first time.',
    '🎟️',
    berths.length >= 1,
    { current: Math.min(berths.length, 1), target: 1 },
    berths.length > 0 ? `${berths.length} berths` : undefined
  );
  push(
    'perennial',
    'Perennial Contender',
    'Make the playoffs 5 times.',
    '📈',
    berths.length >= 5,
    { current: Math.min(berths.length, 5), target: 5 }
  );

  // -- Dominance ----------------------------------------------------------
  push(
    'win-streak',
    'Hot Streak',
    'Win 10 games in a row.',
    '🔥',
    streaks.best >= 10,
    { current: Math.min(streaks.best, 10), target: 10 },
    streaks.best > 0 ? `best: ${streaks.best}` : undefined
  );
  push(
    'fifty-win',
    '50-Win Season',
    'Finish a season with 50+ wins.',
    '💯',
    bestWins >= 50,
    { current: Math.min(bestWins, 50), target: 50 },
    bestWins > 0 ? `best: ${bestWins}` : undefined
  );

  // -- Roster building ----------------------------------------------------
  push(
    'roy',
    'Rookie Gem',
    'Develop a Rookie of the Year.',
    '🌱',
    royCount >= 1,
    { current: Math.min(royCount, 1), target: 1 }
  );
  push(
    'mvp',
    'MVP Talent',
    'Roster a former league MVP.',
    '⭐',
    mvpCount >= 1,
    { current: Math.min(mvpCount, 1), target: 1 }
  );
  push(
    'all-nba-core',
    'All-NBA Core',
    'Have 3+ All-NBA players on the roster.',
    '🧱',
    allNbaCore >= 3,
    { current: Math.min(allNbaCore, 3), target: 3 }
  );
  push(
    'hof',
    'Franchise Legend',
    'Retire a Hall of Famer with the team.',
    '🏛️',
    hofCount >= 1,
    { current: Math.min(hofCount, 1), target: 1 }
  );

  // -- Team building ------------------------------------------------------
  push(
    'trades-10',
    'Active Front Office',
    'Complete 10 trades.',
    '🔄',
    tradeCount >= 10,
    { current: Math.min(tradeCount, 10), target: 10 }
  );
  push(
    'three-team',
    'Deal Maker',
    'Complete a three-team trade.',
    '🧩',
    threeTeamTrades >= 1,
    { current: Math.min(threeTeamTrades, 1), target: 1 }
  );

  return out;
}

/** Convenience: count of unlocked achievements (for badges/summaries). */
export function unlockedAchievementCount(snapshot: LeagueSnapshot): number {
  return computeAchievements(snapshot).filter((a) => a.unlocked).length;
}
