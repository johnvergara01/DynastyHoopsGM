import { runCpuRosterManagement } from '../src/engine/cpuAI';
import { generateFutureDraftPicks } from '../src/engine/draft';
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { getTeamPayroll } from '../src/engine/gmActions';
import { simulateLeagueDay } from '../src/engine/leagueDay';
import { advanceToDraft, advanceToFreeAgency, autoCompleteOffseason, beginOffseason, isRegularSeasonComplete, MAX_LEFTOVER_FREE_AGENTS } from '../src/engine/offseason';
import { generateSeasonSchedule } from '../src/engine/schedule';
import type { LeagueSnapshot } from '../src/engine/types';
import { withSeededRandom } from './seededRandom';

const seasons = Number(process.argv[2] ?? 30);
const seed = Number(process.argv[3] ?? 20261225);
if (!Number.isInteger(seasons) || seasons < 1 || seasons > 100 || !Number.isInteger(seed)) {
  throw new Error('Usage: tsx scripts/analyzeLongLeague.ts [seasons 1-100] [seed]');
}

function run() {
  const generated = generateBellCurveLeague(30, 14, 50);
  const cpu = runCpuRosterManagement(generated.teams, generated.players, 140_000_000, '__none__');
  let snap: LeagueSnapshot = {
    league: { id: 'long', name: 'Long audit', seasonYear: 2026, currentGameDay: 1,
      nextSimTimestamp: new Date(0).toISOString(), simIntervalHours: 24, salaryCap: 140_000_000 },
    teams: cpu.teams, players: cpu.players, schedule: generateSeasonSchedule(cpu.teams, 82, 2026),
    futurePicks: generateFutureDraftPicks(cpu.teams, 2026, 3), userTeamId: cpu.teams[0].id,
    lastSyncedAt: new Date(0).toISOString(),
  };
  const titles = new Map<string, number>();
  const mvps = new Map<string, number>();
  const cohorts: { year: number; picks: { id: string; pick: number }[] }[] = [];
  let games = 0, close = 0, blowouts = 0, overtime = 0, retirements = 0, retiredAge = 0;
  let injuryEvents = 0, gamesMissed = 0, retiredObserved = 0, starSeasons = 0;
  const aging = new Map<string, { count: number; change: number }>();
  let evaluated = 0, hits = 0, lotteryEvaluated = 0, lotteryHits = 0;
  console.log(`Long league audit: ${seasons} seasons, seed ${seed}`);
  for (let year = 0; year < seasons; year++) {
    let sg = 0, sc = 0, sb = 0, so = 0, guard = 0;
    while (!isRegularSeasonComplete(snap.schedule) && guard++ < 250) {
      const day = simulateLeagueDay(snap);
      snap = day.snapshot;
      for (const game of Object.values(day.results)) {
        sg++;
        const margin = Math.abs(game.homeScore - game.awayScore);
        if (margin <= 5) sc++;
        if (margin >= 20) sb++;
        if (game.overtimes) so++;
      }
    }
    if (!isRegularSeasonComplete(snap.schedule)) throw new Error('Season did not finish');
    games += sg; close += sc; blowouts += sb; overtime += so;
    const wins = snap.teams.map((t) => t.wins).sort((a, b) => a - b);
    const cap = snap.league.salaryCap;
    const payroll = snap.teams.reduce((sum, t) => sum + getTeamPayroll(t.id, snap.players, snap.teams), 0) / 30 / cap;
    injuryEvents += snap.players.reduce((n, p) => n + (p.injuryHistory ?? []).filter((h) => h.seasonYear === snap.league.seasonYear).length, 0);
    gamesMissed += snap.players.reduce((n, p) => n + (p.gamesMissed ?? 0), 0);
    starSeasons += snap.players.filter((p) => p.teamId && p.ratings.overall >= 85).length;
    // beginOffseason also trims leftover free agents beyond the best 60, so
    // compute that stay set first to keep the retired-age report to real retirees.
    const faValue = (p: LeagueSnapshot['players'][number]) =>
      p.ratings.overall + Math.max(0, p.ratings.potential - p.ratings.overall) * 0.3;
    const stayingFreeAgents = new Set(
      snap.players
        .filter((p) => p.teamId === null)
        .sort((a, b) => faValue(b) - faValue(a))
        .slice(0, MAX_LEFTOVER_FREE_AGENTS)
        .map((p) => p.id)
    );
    const finished = beginOffseason(snap);
    const champion = finished.summary.championTeamId;
    titles.set(champion, (titles.get(champion) ?? 0) + 1);
    const mvp = finished.summary.mvpPlayerId;
    mvps.set(mvp, (mvps.get(mvp) ?? 0) + 1);
    const retired = finished.snapshot.offseason?.report;
    retirements += retired?.retiredCount ?? 0;
    const afterAging = new Map(finished.snapshot.players.map((p) => [p.id, p]));
    for (const before of snap.players) {
      const after = afterAging.get(before.id);
      if (!after) {
        const trimmedFreeAgent = before.teamId === null && !stayingFreeAgents.has(before.id);
        if (!trimmedFreeAgent) { retiredAge += before.age; retiredObserved++; }
        continue;
      }
      const bucket = before.age < 25 ? 'under 25' : before.age < 30 ? '25-29' : before.age < 35 ? '30-34' : '35+';
      const entry = aging.get(bucket) ?? { count: 0, change: 0 };
      entry.count++; entry.change += after.ratings.overall - before.ratings.overall;
      aging.set(bucket, entry);
    }
    const draft = advanceToDraft(finished.snapshot);
    if (!draft.ok || !draft.data) throw new Error(draft.error ?? 'Draft failed');
    const drafted = advanceToFreeAgency(draft.data);
    if (!drafted.ok || !drafted.data) throw new Error(drafted.error ?? 'Draft completion failed');
    snap = autoCompleteOffseason(drafted.data);
    cohorts.push({ year, picks: (drafted.data.offseason?.draftOrder ?? [])
      .filter((p) => p.playerId).map((p) => ({ id: p.playerId!, pick: p.pick })) });
    const byId = new Map(snap.players.map((p) => [p.id, p]));
    for (const cohort of cohorts.filter((c) => year - c.year === 3)) {
      for (const pick of cohort.picks) {
        evaluated++;
        const hit = (byId.get(pick.id)?.ratings.overall ?? 0) >= 80;
        if (hit) hits++;
        if (pick.pick <= 14) { lotteryEvaluated++; if (hit) lotteryHits++; }
      }
    }
    console.log(`S${year + 1} ${finished.summary.seasonYear} games=${sg} close=${sc} blow=${sb} OT=${so} wins=${wins[0]}-${wins[29]} payroll/cap=${payroll.toFixed(2)} champion=${champion} retirements=${retired?.retiredCount ?? 0}`);
  }
  const pct = (n: number, d: number) => d ? (100 * n / d).toFixed(1) + '%' : 'n/a';
  console.log(`Games ${games} | close ${pct(close, games)} | blowouts ${pct(blowouts, games)} | OT ${pct(overtime, games)}`);
  console.log(`Titles ${titles.size}/30 teams, max ${Math.max(...titles.values())}; MVPs ${mvps.size}, max ${Math.max(...mvps.values())}`);
  console.log(`Three-year draft 80+ hits ${hits}/${evaluated} (${pct(hits, evaluated)}), lottery ${lotteryHits}/${lotteryEvaluated} (${pct(lotteryHits, lotteryEvaluated)})`);
  console.log(`Retirements ${retirements}, observed mean age ${retiredObserved ? (retiredAge / retiredObserved).toFixed(1) : 'n/a'} (${retiredObserved} real retiree removals, trimmed FAs excluded)`);
  console.log(`Injury history events ${injuryEvents}, games missed ${gamesMissed}, 85+ player-seasons ${starSeasons}`);
  for (const [bucket, a] of aging) console.log(`Aging ${bucket}: ${(a.change / a.count).toFixed(2)} OVR across ${a.count} player-seasons`);
}
withSeededRandom(seed, run);
