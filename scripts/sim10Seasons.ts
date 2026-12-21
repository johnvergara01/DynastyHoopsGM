/**
 * 10-season headless league simulation for balance + UX analytics.
 * Not a pass/fail check — collects feature-usage and game-flow metrics.
 */
import { runCpuRosterManagement } from '../src/engine/cpuAI';
import { generateFutureDraftPicks } from '../src/engine/draft';
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { getSalaryFloor, getTeamPayroll } from '../src/engine/gmActions';
import { simulateLeagueDay } from '../src/engine/leagueDay';
import {
  autoCompleteOffseason,
  beginOffseason,
  isRegularSeasonComplete,
} from '../src/engine/offseason';
import { generateSeasonSchedule } from '../src/engine/schedule';
import { LeagueSnapshot } from '../src/engine/types';
import { withSeededRandom } from './seededRandom';

const seed = Number(process.argv[2] ?? 20261218);
if (!Number.isInteger(seed)) throw new Error('Provide an integer random seed as the first argument.');

function createSnapshot(): LeagueSnapshot {
  const gen = generateBellCurveLeague(30, 14, 50);
  const ai = runCpuRosterManagement(
    gen.teams.map((t) => ({ ...t, ownerUserId: null })),
    gen.players,
    140_000_000,
    '__none__'
  );
  return {
    league: {
      id: 'sim10',
      name: 'Sim10',
      seasonYear: 2026,
      currentGameDay: 1,
      nextSimTimestamp: new Date().toISOString(),
      simIntervalHours: 24,
      salaryCap: 140_000_000,
    },
    teams: ai.teams,
    players: ai.players,
    schedule: generateSeasonSchedule(ai.teams, 82, 2026),
    futurePicks: generateFutureDraftPicks(ai.teams, 2026, 3),
    userTeamId: ai.teams[0].id,
    lastSyncedAt: new Date().toISOString(),
    history: [],
  };
}

const countNews = (snap: LeagueSnapshot, re: RegExp) =>
  (snap.news ?? []).filter((n) => re.test(n.text)).length;

function main() {
  console.log(`10-season simulation seed=${seed}`);
  let snap = createSnapshot();
  snap.teams = snap.teams.map((t) => ({ ...t, ownerUserId: null }));

  const agg = {
    seasons: 0,
    totalGames: 0,
    totalOt: 0,
    closeGames: 0, // final margin <= 5
    blowouts: 0, // final margin >= 20
    injuries: 0,
    seasonEnding: 0,
    gamesMissed: 0,
    trades: 0,
    cpuOffers: 0,
    faSignings: 0,
    mleUsed: 0,
    tpeUsed: 0,
    playerOptions: 0,
    hofTotal: 0,
    retiredTotal: 0,
    champions: new Set<string>(),
    mvps: new Set<string>(),
    newsPerSeason: [] as number[],
    payrollsEnd: [] as number[],
  };

  for (let s = 1; s <= 10; s++) {
    const newsBefore = new Set((snap.news ?? []).map((n) => n.text));
    let ot = 0;
    let close = 0;
    let blow = 0;
    let games = 0;

    let guard = 0;
    while (!isRegularSeasonComplete(snap.schedule) && guard < 250) {
      const dayRes = simulateLeagueDay(snap);
      snap = dayRes.snapshot;
      for (const res of Object.values(dayRes.results)) {
        games++;
        ot += res.overtimes ?? 0;
        const margin = Math.abs(res.homeScore - res.awayScore);
        if (margin <= 5) close++;
        if (margin >= 20) blow++;
      }
      guard++;
    }

    const seasonNews = (snap.news ?? []).filter((n) => !newsBefore.has(n.text));
    agg.seasons++;
    agg.totalGames += games;
    agg.totalOt += ot;
    agg.closeGames += close;
    agg.blowouts += blow;
    agg.newsPerSeason.push(seasonNews.length);

    // Count feature usage from the just-finished season's news + state
    agg.trades += seasonNews.filter((n) => /TRADE:/.test(n.text)).length;
    agg.cpuOffers += seasonNews.filter((n) => /TRADE OFFER/.test(n.text)).length;
    agg.faSignings += seasonNews.filter((n) => /signs|signed/.test(n.text)).length;
    agg.injuries += snap.players.filter((p) => (p.injuryHistory ?? []).some((h) => h.seasonYear === snap.league.seasonYear)).length;
    agg.seasonEnding += snap.players.filter((p) => (p.injuryHistory ?? []).some((h) => h.seasonYear === snap.league.seasonYear && h.daysOut >= 400)).length;
    agg.gamesMissed += snap.players.reduce((sum, p) => sum + (p.gamesMissed ?? 0), 0);
    agg.mleUsed += snap.teams.filter((t) => t.usedMidLevelException).length;
    agg.tpeUsed += snap.teams.filter((t) => (t.tradeExceptionAmount ?? 0) > 0).length;
    agg.playerOptions += (snap.offseason?.playerOptionIds ?? []).length;
    agg.payrollsEnd.push(
      Math.round(
        snap.teams.reduce((sum, t) => sum + getTeamPayroll(t.id, snap.players, snap.teams), 0) / snap.teams.length / 1e6
      )
    );

    // Finish the season
    const offRes = beginOffseason(snap);
    const summary = offRes.snapshot.history?.[0];
    snap = autoCompleteOffseason(offRes.snapshot);
    if (summary?.championTeamId) agg.champions.add(summary.championTeamId);
    if (summary?.mvpPlayerId) agg.mvps.add(summary.mvpPlayerId);
    agg.hofTotal = (snap.hallOfFame ?? []).length;

    const cap = snap.league.salaryCap / 1e6;
    const floor = getSalaryFloor(snap.league.salaryCap) / 1e6;
    const below = snap.teams.filter((t) => getTeamPayroll(t.id, snap.players, snap.teams) < floor * 0.85).length;
    console.log(
      `[S${snap.league.seasonYear - 1}] cap=$${cap.toFixed(0)}M games=${games} OT=${ot} close=${close} blow=${blow} ` +
        `news=${seasonNews.length} belowFloor=${below}/30 hof=${agg.hofTotal}`
    );
  }

  const g = agg.totalGames;
  console.log('\n===== 10-SEASON ANALYTICS =====');
  console.log(`Seasons: ${agg.seasons} | Games: ${g} | OT periods: ${agg.totalOt} (${((agg.totalOt / g) * 100).toFixed(1)}% of games)`);
  console.log(`Close games (<=5): ${agg.closeGames} (${((agg.closeGames / g) * 100).toFixed(1)}%) | Blowouts (>=20): ${agg.blowouts} (${((agg.blowouts / g) * 100).toFixed(1)}%)`);
  console.log(`Injuries: ${agg.injuries} player-seasons | season-ending: ${agg.seasonEnding} | games missed: ${agg.gamesMissed}`);
  console.log(`CPU trades: ${agg.trades} | trade offers to user: ${agg.cpuOffers} | FA signings (news): ${agg.faSignings}`);
  console.log(`MLE used by teams: ${agg.mleUsed} team-seasons | TPE held at year end: ${agg.tpeUsed} team-seasons | player options pending at snap: ${agg.playerOptions}`);
  console.log(`Unique champions: ${agg.champions.size}/30 | unique MVPs: ${agg.mvps.size}`);
  console.log(`Retired total: ${agg.retiredTotal} | HoF members: ${agg.hofTotal}`);
  console.log(`News items/season: ${agg.newsPerSeason.join(', ')}`);
  console.log(`Avg payroll/season ($M): ${agg.payrollsEnd.join(', ')}`);
}

withSeededRandom(seed, main);
