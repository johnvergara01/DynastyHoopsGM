import { runCpuRosterManagement } from '../src/engine/cpuAI';
import { computeDraftOrder, generateFutureDraftPicks } from '../src/engine/draft';
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { executeTrade, getSalaryFloor, getTeamPayroll } from '../src/engine/gmActions';
import { simulateLeagueDay } from '../src/engine/leagueDay';
import {
  autoCompleteOffseason,
  beginOffseason,
  isRegularSeasonComplete,
  startNextSeason,
} from '../src/engine/offseason';
import { generateSeasonSchedule } from '../src/engine/schedule';
import { LeagueSnapshot } from '../src/engine/types';
import { withSeededRandom } from './seededRandom';

const VERIFY_SEED = 20261226;

function assert(cond: boolean, msg: string) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

function createTestSnapshot(): LeagueSnapshot {
  const generated = generateBellCurveLeague(30, 15, 50);
  const ai = runCpuRosterManagement(
    generated.teams.map((t) => ({ ...t, ownerUserId: null })),
    generated.players,
    140_000_000,
    '__none__'
  );
  const seasonYear = 2026;
  return {
    league: {
      id: 'verify-league',
      name: 'Verify League',
      seasonYear,
      currentGameDay: 1,
      nextSimTimestamp: new Date().toISOString(),
      simIntervalHours: 24,
      salaryCap: 140_000_000,
    },
    teams: ai.teams,
    players: ai.players,
    schedule: generateSeasonSchedule(ai.teams, 82),
    futurePicks: generateFutureDraftPicks(ai.teams, seasonYear, 3),
    userTeamId: ai.teams[0].id,
    lastSyncedAt: new Date().toISOString(),
    history: [],
  };
}

function main() {
  let snap = createTestSnapshot();
  // Let CPU manage team 0 too during headless test so all 30 teams behave uniformly
  snap.teams = snap.teams.map((t) => ({ ...t, ownerUserId: null }));

  // 1. Test Future Draft Pick Trading + Lottery Resolution
  // Pick value is team-relative (roster strength, team direction), so the
  // pick-only swap uses the first partner team that accepts it.
  const teamA = snap.teams[0];
  const firstPickYear = Math.min(...(snap.futurePicks ?? []).map((p) => p.seasonYear));
  const pickA = (snap.futurePicks ?? []).find(
    (p) => p.originalTeamId === teamA.id && p.seasonYear === firstPickYear && p.round === 1
  );
  assert(Boolean(pickA), `Expected ${firstPickYear} Round 1 pick for teamA`);

  let tradeData: NonNullable<ReturnType<typeof executeTrade>['data']> | null = null;
  let lastTradeError = '';
  for (const partner of snap.teams.slice(1)) {
    const pickB = (snap.futurePicks ?? []).find(
      (p) => p.originalTeamId === partner.id && p.seasonYear === firstPickYear && p.round === 1
    );
    if (!pickB) continue;
    const res = executeTrade(
      teamA.id,
      partner.id,
      [],
      [],
      snap.players,
      snap.teams,
      snap.futurePicks ?? [],
      [pickA!.id],
      [pickB.id],
      snap.league.seasonYear
    );
    if (res.ok && res.data) {
      tradeData = res.data;
      break;
    }
    lastTradeError = res.error ?? lastTradeError;
  }
  assert(Boolean(tradeData), `Pick-only trade rejected by every partner team: ${lastTradeError}`);
  snap = {
    ...snap,
    players: tradeData!.players,
    teams: tradeData!.teams,
    futurePicks: tradeData!.futurePicks,
  };

  const SEASONS = 5;
  for (let s = 1; s <= SEASONS; s++) {
    // Minutes logged by players whose rotation target was 0 on that game day.
    // Garbage time now intentionally plays the deep bench, so a small share is
    // expected; the assertion still catches a broken rotation.
    // (End-of-season rotationMinutes is unreliable: CPU AI re-optimizes every
    // 10 days, so a player can play early and be buried later in the season.)
    const zeroRotStats = new Map<string, { minutes: number; games: number }>();

    // Run full regular season
    let guard = 0;
    while (!isRegularSeasonComplete(snap.schedule) && guard < 250) {
      const rotBefore = new Map(snap.players.map((p) => [p.id, p.rotationMinutes]));
      const dayRes = simulateLeagueDay(snap);
      snap = dayRes.snapshot;
      for (const res of Object.values(dayRes.results)) {
        for (const box of Object.values(res.boxScores)) {
          if (box.minutes <= 0 || rotBefore.get(box.playerId) !== 0) continue;
          const entry = zeroRotStats.get(box.playerId) ?? { minutes: 0, games: 0 };
          entry.minutes += box.minutes;
          entry.games += 1;
          zeroRotStats.set(box.playerId, entry);
        }
      }
      if (snap.league.currentGameDay % 10 === 0) {
        const ai = runCpuRosterManagement(
          snap.teams,
          snap.players,
          snap.league.salaryCap,
          '__none__'
        );
        snap = { ...snap, teams: ai.teams, players: ai.players };
      }
      guard++;
    }
    assert(isRegularSeasonComplete(snap.schedule), `Season ${s} did not finish regular season`);

    // Injury tracking: some games should have been missed to injury this season
    const gamesMissed = snap.players.reduce((sum, p) => sum + (p.gamesMissed ?? 0), 0);
    assert(gamesMissed > 0, `Expected injury games missed in ${snap.league.seasonYear}`);

    // Measure regular-season stats before offseason resets them
    const playedGames = snap.schedule.filter((g) => g.played);
    const totalPts = playedGames.reduce(
      (sum, g) => sum + (g.homeScore ?? 0) + (g.awayScore ?? 0),
      0
    );
    const avgTeamPpg = totalPts / (playedGames.length * 2);

    const activePlayers = snap.players.filter((p) => p.teamId !== null);
    const totalFgM = activePlayers.reduce((sum, p) => sum + p.seasonStats.fgMade, 0);
    const totalFgA = activePlayers.reduce((sum, p) => sum + p.seasonStats.fgAttempted, 0);
    const leagueFgPct = totalFgA > 0 ? (totalFgM / totalFgA) * 100 : 0;

    const starterSet = new Set(snap.teams.flatMap((t) => t.startingLineupIds));
    const starters = activePlayers.filter(
      (p) => starterSet.has(p.id) && p.seasonStats.gamesPlayed > 0
    );
    const starterMpg =
      starters.reduce((sum, p) => sum + p.seasonStats.minutes / p.seasonStats.gamesPlayed, 0) /
      Math.max(1, starters.length);

    const zeroRotPlayed = [...zeroRotStats.values()].filter((v) => v.games > 0);
    const zeroMinAvgMpg =
      zeroRotPlayed.reduce((sum, v) => sum + v.minutes / v.games, 0) /
      Math.max(1, zeroRotPlayed.length);

    const meanOvr =
      activePlayers.reduce((sum, p) => sum + p.ratings.overall, 0) /
      Math.max(1, activePlayers.length);

    const floor = getSalaryFloor(snap.league.salaryCap);
    const teamsBelowFloor = snap.teams.filter(
      (t) => getTeamPayroll(t.id, snap.players, snap.teams) < floor * 0.85
    ).length;

    console.log(
      `[Season ${snap.league.seasonYear}] PPG=${avgTeamPpg.toFixed(1)} FG%=${leagueFgPct.toFixed(1)}% StarterMPG=${starterMpg.toFixed(1)} ZeroRotMPG=${zeroMinAvgMpg.toFixed(2)} MeanOVR=${meanOvr.toFixed(2)} FarBelowFloor=${teamsBelowFloor}/30`
    );

    assert(avgTeamPpg >= 98 && avgTeamPpg <= 125, `Unexpected PPG: ${avgTeamPpg.toFixed(1)}`);
    assert(leagueFgPct >= 42 && leagueFgPct <= 52, `Unexpected FG%: ${leagueFgPct.toFixed(1)}%`);
    assert(starterMpg >= 26, `Starter MPG too low: ${starterMpg.toFixed(1)}`);
    assert(zeroMinAvgMpg <= 6.0, `0-min bench MPG too high: ${zeroMinAvgMpg.toFixed(2)}`);
    assert(meanOvr >= 68 && meanOvr <= 79, `Mean OVR drifted: ${meanOvr.toFixed(2)}`);

    // Verify traded pick resolution in Season 1 draft order (draftYear = 2027).
    // CPU trades during the season can move the pick again, so the pick must
    // resolve to whoever owns it at draft time (and no longer to teamA).
    if (s === 1) {
      const ownerRecord = (snap.futurePicks ?? []).find(
        (p) => p.seasonYear === firstPickYear && p.round === 1 && p.originalTeamId === teamA.id
      );
      assert(ownerRecord !== undefined, `Missing ownership record for teamA's ${firstPickYear} 1st`);
      assert(
        ownerRecord!.ownerTeamId !== teamA.id,
        `teamA's traded ${firstPickYear} 1st is still owned by teamA`
      );
      const { order } = computeDraftOrder(
        snap.teams,
        snap.playoffs,
        snap.futurePicks,
        firstPickYear
      );
      const resolvedPick = order.find(
        (o) => o.round === 1 && o.originalTeamId === teamA.id
      );
      assert(
        resolvedPick?.teamId === ownerRecord!.ownerTeamId,
        `Traded pick did not resolve to its owner (${resolvedPick?.teamId} vs ${ownerRecord!.ownerTeamId})`
      );
    }

    // Complete playoffs + offseason (autoCompleteOffseason transitions to next season)
    const offRes = beginOffseason(snap);
    snap = autoCompleteOffseason(offRes.snapshot);
    assert(!snap.offseason, `Offseason did not complete for season ${s}`);
  }

  console.log(
    `Legacy check: Hall of Fame inductees=${(snap.hallOfFame ?? []).length}, teams with retired numbers=${snap.teams.filter((t) => (t.retiredNumbers ?? []).length > 0).length}`
  );
  console.log('ALL 5-SEASON ENGINE VERIFICATION CHECKS PASSED.');
}

withSeededRandom(VERIFY_SEED, main);
