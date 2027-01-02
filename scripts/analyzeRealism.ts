/**
 * Realism gap report: compares the game sim against the real 2025-26 NBA
 * regular season and playoffs (see scripts/nbaTargets2026.ts).
 *
 * Run:  npx tsx scripts/analyzeRealism.ts
 * Flags: --seasons=N (default 1)  --seed=N (default 20261226)  --no-playoffs
 *
 * Each season generates a fresh 30-team league, plays the full 82-game
 * schedule through simulateLeagueDay (with CPU roster management every 10
 * game days, like verifyEngine) and then plays the playoffs. Team totals come
 * from box scores; shot zones and play types come from the sim's optional
 * per-game diagnostics. Rows print target, actual and status (OK / OUT).
 */
import { runCpuRosterManagement } from '../src/engine/cpuAI';
import { generateFutureDraftPicks } from '../src/engine/draft';
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { simulateLeagueDay } from '../src/engine/leagueDay';
import { getSeasonPhase } from '../src/engine/playoffs';
import { generateSeasonSchedule, isRegularSeasonComplete } from '../src/engine/schedule';
import {
  GameSimulationResult,
  setGlobalSimDiagnostics,
} from '../src/engine/simulateGame';
import {
  PLAY_TYPES,
  SHOT_ZONES,
  PlayType,
  ShotZone,
} from '../src/engine/simulation/playTypes';
import { LeagueSnapshot } from '../src/engine/types';
import {
  GAME_SHAPE_TARGETS,
  PLAYER_TARGETS,
  PLAY_TYPE_TARGETS,
  PLAYOFF_TARGETS,
  REGULAR_SEASON_TARGETS,
  TargetRow,
  ZONE_TARGETS,
} from './nbaTargets2026';
import { withSeededRandom } from './seededRandom';

const Defaults = {
  seasons: 1,
  seed: 20261226,
};

const seasonArg = process.argv.find((arg: string) => arg.startsWith('--seasons='));
const seedArg = process.argv.find((arg: string) => arg.startsWith('--seed='));
const runPlayoffs = !process.argv.includes('--no-playoffs');
const SEASONS = Math.max(1, Number(seasonArg?.split('=')[1] ?? Defaults.seasons));
const BASE_SEED = Number(seedArg?.split('=')[1] ?? Defaults.seed);

// ---------------------------------------------------------------------------
// League setup and season simulation
// ---------------------------------------------------------------------------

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
      id: 'realism-league',
      name: 'Realism League',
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

interface SeasonRun {
  regular: GameSimulationResult[];
  playoffs: GameSimulationResult[];
}

function simulateSeason(seed: number, withPlayoffs: boolean): SeasonRun {
  return withSeededRandom(seed, () => {
    let snap = createTestSnapshot();
    snap.teams = snap.teams.map((t) => ({ ...t, ownerUserId: null }));
    const regular: GameSimulationResult[] = [];
    let guard = 0;
    while (!isRegularSeasonComplete(snap.schedule) && guard < 260) {
      const day = simulateLeagueDay(snap, false);
      snap = day.snapshot;
      regular.push(...Object.values(day.results));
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
    const playoffs: GameSimulationResult[] = [];
    if (withPlayoffs) {
      let playoffGuard = 0;
      while (getSeasonPhase(snap) !== 'finished' && playoffGuard < 300) {
        const day = simulateLeagueDay(snap, false);
        snap = day.snapshot;
        if (!day.simulated) break;
        playoffs.push(...Object.values(day.results));
        playoffGuard++;
      }
    }
    return { regular, playoffs };
  });
}

// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------

interface TeamTotals {
  games: number;
  points: number;
  fgm: number;
  fga: number;
  threePm: number;
  threePa: number;
  ftm: number;
  fta: number;
  orb: number;
  drb: number;
  trb: number;
  ast: number;
  stl: number;
  blk: number;
  tov: number;
  pf: number;
  minutes: number;
  poss: number;
}

function emptyTeamTotals(): TeamTotals {
  return {
    games: 0,
    points: 0,
    fgm: 0,
    fga: 0,
    threePm: 0,
    threePa: 0,
    ftm: 0,
    fta: 0,
    orb: 0,
    drb: 0,
    trb: 0,
    ast: 0,
    stl: 0,
    blk: 0,
    tov: 0,
    pf: 0,
    minutes: 0,
    poss: 0,
  };
}

interface PlayerAgg {
  gp: number;
  pts: number;
  reb: number;
  ast: number;
  stl: number;
  blk: number;
  tpm: number;
  minutes: number;
}

interface Aggregates {
  team: TeamTotals;
  players: Map<string, PlayerAgg>;
  games: number;
  homeWins: number;
  close5: number;
  blowout20: number;
  otGames: number;
  marginSum: number;
  zones: Record<ShotZone, { fga: number; fgm: number }> | null;
  playTypes: Partial<Record<PlayType, { plays: number; points: number }>> | null;
  playTotal: number;
}

interface SideStats {
  fga: number;
  fgm: number;
  fta: number;
  orb: number;
  drb: number;
  tov: number;
}

/**
 * Basketball-Reference team possession estimate (see BBR glossary):
 * FGA + 0.4*FTA - 1.07*(ORB/(ORB+OppDRB))*(FGA-FGM) + TOV.
 * The team value averages this side's estimate with the opponent's estimate.
 */
function bbrSidePossessions(own: SideStats, opp: SideStats): number {
  const reboundDenom = own.orb + opp.drb;
  const orbWeight = reboundDenom > 0 ? own.orb / reboundDenom : 0;
  return own.fga + 0.4 * own.fta - 1.07 * orbWeight * (own.fga - own.fgm) + own.tov;
}

function aggregate(results: GameSimulationResult[]): Aggregates {
  const team = emptyTeamTotals();
  const players = new Map<string, PlayerAgg>();
  const zones = Object.fromEntries(
    SHOT_ZONES.map((zone) => [zone, { fga: 0, fgm: 0 }])
  ) as Record<ShotZone, { fga: number; fgm: number }>;
  let hasZones = false;
  const playTypes: Partial<Record<PlayType, { plays: number; points: number }>> = {};
  let hasPlayTypes = false;

  for (const result of results) {
    const ot = result.overtimes ?? 0;
    const teamMinutes = 48 + 5 * ot;
    const homeWon = result.homeScore > result.awayScore;
    team.games += 2;
    team.points += result.homeScore + result.awayScore;
    team.minutes += teamMinutes * 2;
    if (homeWon) {
      // homeWins counted below on Aggregates
    }

    const sideStats = new Map<string, SideStats>();
    for (const side of [result.homeTeamId, result.awayTeamId]) {
      const stats: SideStats = { fga: 0, fgm: 0, fta: 0, orb: 0, drb: 0, tov: 0 };
      sideStats.set(side, stats);
      for (const box of Object.values(result.boxScores)) {
        if (box.teamId !== side) continue;
        team.fgm += box.fgMade;
        team.fga += box.fgAttempted;
        team.threePm += box.threePtMade;
        team.threePa += box.threePtAttempted;
        team.ftm += box.ftMade;
        team.fta += box.ftAttempted;
        team.trb += box.rebounds;
        team.orb += box.offensiveRebounds;
        team.drb += box.defensiveRebounds;
        team.ast += box.assists;
        team.stl += box.steals;
        team.blk += box.blocks;
        team.tov += box.turnovers;
        team.pf += box.fouls ?? 0;
        stats.fga += box.fgAttempted;
        stats.fgm += box.fgMade;
        stats.fta += box.ftAttempted;
        stats.orb += box.offensiveRebounds;
        stats.drb += box.defensiveRebounds;
        stats.tov += box.turnovers;
        if (box.minutes > 0) {
          const entry = players.get(box.playerId) ?? {
            gp: 0,
            pts: 0,
            reb: 0,
            ast: 0,
            stl: 0,
            blk: 0,
            tpm: 0,
            minutes: 0,
          };
          entry.gp += 1;
          entry.pts += box.points;
          entry.reb += box.rebounds;
          entry.ast += box.assists;
          entry.stl += box.steals;
          entry.blk += box.blocks;
          entry.tpm += box.threePtMade;
          entry.minutes += box.minutes;
          players.set(box.playerId, entry);
        }
      }
    }
    // Both teams' ratings use the average of the two side estimates, as BBR does.
    const homeStats = sideStats.get(result.homeTeamId)!;
    const awayStats = sideStats.get(result.awayTeamId)!;
    team.poss +=
      bbrSidePossessions(homeStats, awayStats) +
      bbrSidePossessions(awayStats, homeStats);

    const diag = result.diagnostics;
    if (diag) {
      for (const side of [diag.home, diag.away]) {
        if (side.shotZones) {
          hasZones = true;
          for (const zone of SHOT_ZONES) {
            const line = side.shotZones[zone];
            if (!line) continue;
            zones[zone].fga += line.fga;
            zones[zone].fgm += line.fgm;
          }
        }
        if (side.playTypes) {
          for (const type of PLAY_TYPES) {
            const line = side.playTypes[type];
            if (!line || line.plays <= 0) continue;
            hasPlayTypes = true;
            const entry = playTypes[type] ?? { plays: 0, points: 0 };
            entry.plays += line.plays;
            entry.points += line.points;
            playTypes[type] = entry;
          }
        }
      }
    }
  }

  let playTotal = 0;
  for (const type of PLAY_TYPES) playTotal += playTypes[type]?.plays ?? 0;

  const marginSum = results.reduce(
    (sum, r) => sum + Math.abs(r.homeScore - r.awayScore),
    0
  );
  return {
    team,
    players,
    games: results.length,
    homeWins: results.filter((r) => r.homeScore > r.awayScore).length,
    close5: results.filter((r) => Math.abs(r.homeScore - r.awayScore) <= 5).length,
    blowout20: results.filter((r) => Math.abs(r.homeScore - r.awayScore) >= 20).length,
    otGames: results.filter((r) => (r.overtimes ?? 0) > 0).length,
    marginSum,
    zones: hasZones ? zones : null,
    playTypes: hasPlayTypes ? playTypes : null,
    playTotal,
  };
}

// ---------------------------------------------------------------------------
// Metric maps
// ---------------------------------------------------------------------------

const pct = (part: number, total: number) => (total > 0 ? (100 * part) / total : 0);

function teamMetrics(agg: Aggregates): Record<string, number> {
  const t = agg.team;
  const twoPm = t.fgm - t.threePm;
  const twoPa = t.fga - t.threePa;
  return {
    pts: t.points / Math.max(1, t.games),
    fgm: t.fgm / Math.max(1, t.games),
    fga: t.fga / Math.max(1, t.games),
    fgPct: pct(t.fgm, t.fga),
    threePa: t.threePa / Math.max(1, t.games),
    threePct: pct(t.threePm, t.threePa),
    twoPct: pct(twoPm, twoPa),
    fta: t.fta / Math.max(1, t.games),
    ftPct: pct(t.ftm, t.fta),
    orb: t.orb / Math.max(1, t.games),
    trb: t.trb / Math.max(1, t.games),
    ast: t.ast / Math.max(1, t.games),
    stl: t.stl / Math.max(1, t.games),
    blk: t.blk / Math.max(1, t.games),
    tov: t.tov / Math.max(1, t.games),
    pf: t.pf / Math.max(1, t.games),
    pace: t.minutes > 0 ? (t.poss / t.minutes) * 48 : 0,
    ortg: t.poss > 0 ? (100 * t.points) / t.poss : 0,
    tsPct: pct(t.points, 2 * (t.fga + 0.44 * t.fta)),
    efgPct: pct(t.fgm + 0.5 * t.threePm, t.fga),
    astPct: pct(t.ast, t.fgm),
    tovPct: pct(t.tov, t.fga + 0.44 * t.fta + t.tov),
    orbPct: pct(t.orb, t.orb + t.drb),
    threeArPct: pct(t.threePa, t.fga),
  };
}

function gameShapeMetrics(agg: Aggregates): Record<string, number> {
  const games = Math.max(1, agg.games);
  return {
    homeWinPct: pct(agg.homeWins, games),
    close5Pct: pct(agg.close5, games),
    blowout20Pct: pct(agg.blowout20, games),
    otPct: pct(agg.otGames, games),
    avgMargin: agg.marginSum / games,
  };
}

function playerMetrics(agg: Aggregates): Record<string, number> {
  const qualified = [...agg.players.values()].filter((p) => p.gp >= 58);
  const leader = (get: (p: PlayerAgg) => number) =>
    qualified.reduce((best, p) => Math.max(best, get(p) / p.gp), 0);
  return {
    ppgLeader: leader((p) => p.pts),
    rpgLeader: leader((p) => p.reb),
    apgLeader: leader((p) => p.ast),
    spgLeader: leader((p) => p.stl),
    bpgLeader: leader((p) => p.blk),
    tpmLeader: leader((p) => p.tpm),
    players20pp: qualified.filter((p) => p.pts / p.gp >= 20).length,
    players25pp: qualified.filter((p) => p.pts / p.gp >= 25).length,
  };
}

function zoneMetrics(agg: Aggregates): Record<string, number> | null {
  if (!agg.zones) return null;
  const total = SHOT_ZONES.reduce((sum, zone) => sum + agg.zones![zone].fga, 0);
  if (total <= 0) return null;
  const out: Record<string, number> = {};
  for (const zone of SHOT_ZONES) {
    out[`${zone}Share`] = pct(agg.zones[zone].fga, total);
    out[`${zone}Fg`] = pct(agg.zones[zone].fgm, agg.zones[zone].fga);
  }
  return out;
}

function playMetrics(agg: Aggregates): Record<string, number> | null {
  if (!agg.playTypes || agg.playTotal <= 0) return null;
  const out: Record<string, number> = {};
  for (const type of PLAY_TYPES) {
    const line = agg.playTypes[type] ?? { plays: 0, points: 0 };
    out[`playShare.${type}`] = pct(line.plays, agg.playTotal);
    out[`playPpp.${type}`] = line.plays > 0 ? line.points / line.plays : 0;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

interface Summary {
  ok: number;
  out: number;
  missing: number;
  failed: string[];
}

function printSection(
  title: string,
  targets: TargetRow[],
  actual: Record<string, number> | null,
  note?: string
): Summary {
  console.log(`\n=== ${title} ===`);
  if (note) console.log(note);
  console.log(
    `${'Metric'.padEnd(26)} ${'Target'.padStart(9)} ${'Actual'.padStart(9)} ${'Delta'.padStart(8)}  Status`
  );
  const summary: Summary = { ok: 0, out: 0, missing: 0, failed: [] };
  for (const row of targets) {
    const value = actual?.[row.key];
    const targetText = `${row.target.toFixed(row.digits)}${row.unit}`;
    if (value === undefined || !Number.isFinite(value)) {
      summary.missing++;
      console.log(
        `${row.label.padEnd(26)} ${targetText.padStart(9)} ${'n/a'.padStart(9)} ${''.padStart(8)}  --`
      );
      continue;
    }
    const delta = value - row.target;
    const ok = Math.abs(delta) <= row.tolerance;
    if (ok) summary.ok++;
    else {
      summary.out++;
      summary.failed.push(row.label);
    }
    const actualText = `${value.toFixed(row.digits)}${row.unit}`;
    const deltaText = `${delta >= 0 ? '+' : ''}${delta.toFixed(row.digits)}`;
    console.log(
      `${row.label.padEnd(26)} ${targetText.padStart(9)} ${actualText.padStart(9)} ${deltaText.padStart(8)}  ${ok ? 'OK' : 'OUT'}`
    );
  }
  console.log(
    `  ${summary.ok}/${targets.length} inside tolerance` +
      (summary.missing > 0 ? `, ${summary.missing} not measured` : '') +
      (summary.failed.length > 0 ? ` | out: ${summary.failed.join(', ')}` : '')
  );
  return summary;
}

function main(): void {
  console.log(
    `Realism gap report | target: 2025-26 NBA regular season + playoffs | seeds ${BASE_SEED}..${BASE_SEED + SEASONS - 1} | seasons ${SEASONS}`
  );
  const regularResults: GameSimulationResult[] = [];
  const seasonRegular: GameSimulationResult[][] = [];
  const playoffResults: GameSimulationResult[] = [];
  setGlobalSimDiagnostics(true);
  try {
    for (let i = 0; i < SEASONS; i++) {
      const run = simulateSeason(BASE_SEED + i, runPlayoffs);
      regularResults.push(...run.regular);
      seasonRegular.push(run.regular);
      playoffResults.push(...run.playoffs);
      console.log(
        `  season ${i + 1}: ${run.regular.length} regular games, ${run.playoffs.length} playoff games`
      );
    }
  } finally {
    setGlobalSimDiagnostics(false);
  }

  const regular = aggregate(regularResults);
  const playoffs = playoffResults.length > 0 ? aggregate(playoffResults) : null;

  const sections: Summary[] = [];
  sections.push(
    printSection(
      `REGULAR SEASON — TEAM PER GAME (${regular.games} games)`,
      REGULAR_SEASON_TARGETS,
      teamMetrics(regular)
    )
  );
  sections.push(
    printSection(
      `GAME SHAPE (${regular.games} games)`,
      GAME_SHAPE_TARGETS,
      gameShapeMetrics(regular)
    )
  );
  // Player IDs repeat across generated leagues, so leaders are computed per
  // season and then averaged across seasons.
  const leaderAggs = seasonRegular.map((results) => aggregate(results));
  const leaderMetrics = leaderAggs.map((agg) => playerMetrics(agg));
  const averagedLeaders: Record<string, number> = {};
  for (const key of Object.keys(leaderMetrics[0] ?? {})) {
    averagedLeaders[key] =
      leaderMetrics.reduce((sum, m) => sum + (m[key] ?? 0), 0) / Math.max(1, leaderMetrics.length);
  }
  sections.push(
    printSection(
      `PLAYER LEADERS (58-game qualifier, mean of ${leaderAggs.length} season${leaderAggs.length === 1 ? '' : 's'})`,
      PLAYER_TARGETS,
      averagedLeaders
    )
  );
  const qualified = [...(leaderAggs[0]?.players.values() ?? [])].filter((p) => p.gp >= 58);
  const ppgOf = (p: PlayerAgg) => p.pts / p.gp;
  console.log('\n=== SCORING / MINUTES DISTRIBUTION (info, not scored) ===');
  console.log(
    `  qualified ${qualified.length} | 15+ PPG ${qualified.filter((p) => ppgOf(p) >= 15).length} | 18+ ${qualified.filter((p) => ppgOf(p) >= 18).length} | 20+ ${qualified.filter((p) => ppgOf(p) >= 20).length} | 25+ ${qualified.filter((p) => ppgOf(p) >= 25).length} | 30+ ${qualified.filter((p) => ppgOf(p) >= 30).length}`
  );
  const topScorers = [...qualified].sort((a, b) => ppgOf(b) - ppgOf(a)).slice(0, 6);
  for (const p of topScorers) {
    console.log(
      `  ${ppgOf(p).toFixed(1)} PPG, ${(p.ast / p.gp).toFixed(1)} APG, ${(p.reb / p.gp).toFixed(1)} RPG, ${(p.minutes / p.gp).toFixed(1)} MPG`
    );
  }
  const topPlaymakers = [...qualified].sort((a, b) => b.ast / b.gp - a.ast / a.gp).slice(0, 3);
  console.log(
    `  assist leaders: ${topPlaymakers.map((p) => `${(p.ast / p.gp).toFixed(1)} (${(p.minutes / p.gp).toFixed(0)} MPG)`).join(', ')}`
  );

  const zones = zoneMetrics(regular);
  sections.push(
    printSection(
      'SHOT ZONES (share of FGA, FG% by zone)',
      ZONE_TARGETS,
      zones,
      zones ? undefined : 'Shot-zone diagnostics were not present in the game results.'
    )
  );
  const plays = playMetrics(regular);
  sections.push(
    printSection(
      'PLAY TYPES (share of offensive plays, points per play)',
      PLAY_TYPE_TARGETS,
      plays,
      plays
        ? 'Play-type shares use the sim diagnostic counter (shot/foul/turnover plays).'
        : 'Play types are not measured: the current sim has no chain-of-events diagnostics.'
    )
  );
  if (playoffs) {
    sections.push(
      printSection(
        `PLAYOFFS — TEAM PER GAME (${playoffs.games} games)`,
        PLAYOFF_TARGETS,
        teamMetrics(playoffs)
      )
    );
  } else if (runPlayoffs) {
    console.log('\nNo playoff results were produced.');
  }

  const totals = sections.reduce(
    (acc, s) => ({ ok: acc.ok + s.ok, out: acc.out + s.out, missing: acc.missing + s.missing }),
    { ok: 0, out: 0, missing: 0 }
  );
  console.log(
    `\nSUMMARY: ${totals.ok} inside tolerance, ${totals.out} out of tolerance, ${totals.missing} not measured`
  );
}

main();
