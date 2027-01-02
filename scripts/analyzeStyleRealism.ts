/**
 * Style realism report: measures how each named offense and defense style
 * changes the simulated box score, then compares the style-to-style deltas
 * with real 2024-25 NBA numbers in scripts/nbaStyleTargets2025.ts.
 *
 * Method: generate 30-team leagues from seeds, then for every roster play the
 * same opponents with all four offensive styles (defense fixed at Drop) and
 * all four defensive styles (offense fixed at PnR). Rosters and opponents are
 * held constant across styles, so a style's delta isolates the scheme itself.
 * Values are averages of 4 or more games per roster per style, both venues.
 *
 * Run:  npx tsx scripts/analyzeStyleRealism.ts
 * Flags: --seeds=20270101,20270102,20270103  --games=4 (per roster per style)
 *        --check (exit 1 if any enforced target is OUT)
 */
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import {
  setGlobalSimDiagnostics,
  simulateGame,
  type GameSimulationResult,
  type PlayerBoxScore,
} from '../src/engine/simulateGame';
import {
  PLAY_TYPES,
  type DefStyleKey,
  type OffStyleKey,
  type PlayType,
} from '../src/engine/simulation/playTypes';
import { profileForRoster, strategyForStyles } from '../src/engine/teamStyle';
import { Player, Team } from '../src/engine/types';
import {
  DEF_STYLE_DELTAS,
  OFF_PLAY_SHARE_DELTAS,
  OFF_STYLE_DELTAS,
  STYLE_METRIC_LABELS,
  StyleMetricKey,
  StyleTargetMap,
} from './nbaStyleTargets2025';
import { withSeededRandom } from './seededRandom';

const OFF_STYLES: OffStyleKey[] = ['pace-space', 'motion', 'pnr', 'heliocentric'];
const DEF_STYLES: DefStyleKey[] = ['switch', 'drop', 'blitz', 'zone'];
const GAMES_ARG = process.argv.find((arg: string) => arg.startsWith('--games='));
const GAMES = Math.max(2, Number(GAMES_ARG?.split('=')[1] ?? 4));
const SEEDS_ARG = process.argv.find((arg: string) => arg.startsWith('--seeds='));
const SEEDS = SEEDS_ARG
  ? SEEDS_ARG.slice('--seeds='.length)
      .split(',')
      .map((value) => Number(value.trim()))
  : [20270101, 20270102, 20270103];
const CHECK = process.argv.includes('--check');

interface LeagueData {
  teams: Team[];
  rosters: Map<string, Player[]>;
  strength: Map<string, number>;
}

const rosterStrength = (players: Player[]) =>
  [...players]
    .sort((a, b) => b.ratings.overall - a.ratings.overall)
    .slice(0, 8)
    .reduce((sum, p) => sum + p.ratings.overall, 0) /
  Math.max(1, Math.min(8, players.length));

function loadLeague(seed: number): LeagueData {
  const league = withSeededRandom(seed, () => generateBellCurveLeague(30, 15, 50));
  const rosters = new Map<string, Player[]>();
  for (const team of league.teams) {
    rosters.set(team.id, league.players.filter((p) => p.teamId === team.id));
  }
  return {
    teams: league.teams,
    rosters,
    strength: new Map(league.teams.map((t) => [t.id, rosterStrength(rosters.get(t.id) ?? [])])),
  };
}

interface Bucket {
  games: number;
  minutes: number;
  points: number;
  fgm: number;
  fga: number;
  tpm: number;
  tpa: number;
  fta: number;
  ast: number;
  tov: number;
  orb: number;
  drb: number;
  oppDrb: number;
  oppFga: number;
  oppFgm: number;
  oppFta: number;
  oppOrb: number;
  oppTov: number;
  oppPoints: number;
  topFga: number;
  zones: Record<string, { fga: number; fgm: number }>;
  plays: Record<string, { plays: number; points: number }>;
}

const emptyBucket = (): Bucket => ({
  games: 0,
  minutes: 0,
  points: 0,
  fgm: 0,
  fga: 0,
  tpm: 0,
  tpa: 0,
  fta: 0,
  ast: 0,
  tov: 0,
  orb: 0,
  drb: 0,
  oppDrb: 0,
  oppFga: 0,
  oppFgm: 0,
  oppFta: 0,
  oppOrb: 0,
  oppTov: 0,
  oppPoints: 0,
  topFga: 0,
  zones: {},
  plays: {},
});

function addGame(bucket: Bucket, result: GameSimulationResult, teamId: string) {
  const boxes: PlayerBoxScore[] = Object.values(result.boxScores);
  const own = boxes.filter((b) => b.teamId === teamId);
  const opp = boxes.filter((b) => b.teamId !== teamId);
  const sum = (list: PlayerBoxScore[], pick: (b: PlayerBoxScore) => number) =>
    list.reduce((total, b) => total + pick(b), 0);
  const isHome = result.homeTeamId === teamId;
  const side = isHome ? result.diagnostics?.home : result.diagnostics?.away;
  bucket.games += 1;
  bucket.minutes += 48 + 5 * (result.overtimes ?? 0);
  bucket.points += sum(own, (b) => b.points);
  bucket.oppPoints += sum(own, (b) => 0) + (isHome ? result.awayScore : result.homeScore);
  bucket.fgm += sum(own, (b) => b.fgMade);
  bucket.fga += sum(own, (b) => b.fgAttempted);
  bucket.tpm += sum(own, (b) => b.threePtMade);
  bucket.tpa += sum(own, (b) => b.threePtAttempted);
  bucket.fta += sum(own, (b) => b.ftAttempted);
  bucket.ast += sum(own, (b) => b.assists);
  bucket.tov += sum(own, (b) => b.turnovers);
  bucket.orb += sum(own, (b) => b.offensiveRebounds);
  bucket.drb += sum(own, (b) => b.defensiveRebounds);
  bucket.oppDrb += sum(opp, (b) => b.defensiveRebounds);
  bucket.oppFga += sum(opp, (b) => b.fgAttempted);
  bucket.oppFgm += sum(opp, (b) => b.fgMade);
  bucket.oppFta += sum(opp, (b) => b.ftAttempted);
  bucket.oppOrb += sum(opp, (b) => b.offensiveRebounds);
  bucket.oppTov += sum(opp, (b) => b.turnovers);
  bucket.topFga += Math.max(0, ...own.map((b) => b.fgAttempted));
  for (const sideName of ['inside', 'close', 'mid', 'three']) {
    const line = side?.shotZones?.[sideName as keyof typeof side.shotZones];
    if (!line) continue;
    const zone = (bucket.zones[sideName] ??= { fga: 0, fgm: 0 });
    zone.fga += line.fga;
    zone.fgm += line.fgm;
  }
  if (side?.playTypes) {
    for (const type of PLAY_TYPES) {
      const line = side.playTypes[type];
      if (!line || line.plays <= 0) continue;
      const play = (bucket.plays[type] ??= { plays: 0, points: 0 });
      play.plays += line.plays;
      play.points += line.points;
    }
  }
}

function metricsOf(b: Bucket): Record<StyleMetricKey, number> & {
  playShares: Record<PlayType, number>;
} {
  const games = Math.max(1, b.games);
  // Basketball-Reference team possession estimate: weighted offensive rebounds,
  // 0.4 per free throw, averaged with the opponent's side estimate.
  const ownOrbWeight = b.orb + b.oppDrb > 0 ? b.orb / (b.orb + b.oppDrb) : 0;
  const oppOrbWeight = b.oppOrb + b.drb > 0 ? b.oppOrb / (b.oppOrb + b.drb) : 0;
  const ownPoss =
    b.fga + 0.4 * b.fta - 1.07 * ownOrbWeight * (b.fga - b.fgm) + b.tov;
  const oppPoss =
    b.oppFga + 0.4 * b.oppFta - 1.07 * oppOrbWeight * (b.oppFga - b.oppFgm) + b.oppTov;
  const poss = 0.5 * (ownPoss + oppPoss);
  const typeFga = Object.values(b.zones).reduce((s, z) => s + z.fga, 0);
  const playTotal = Object.values(b.plays).reduce((s, p) => s + p.plays, 0);
  const paint = { fga: (b.zones.inside?.fga ?? 0) + (b.zones.close?.fga ?? 0),
    fgm: (b.zones.inside?.fgm ?? 0) + (b.zones.close?.fgm ?? 0) };
  const playShares = {} as Record<PlayType, number>;
  for (const type of PLAY_TYPES) {
    playShares[type] = playTotal > 0 ? (100 * (b.plays[type]?.plays ?? 0)) / playTotal : 0;
  }
  return {
    pace: b.minutes > 0 ? (poss / b.minutes) * 48 : 0,
    ortg: poss > 0 ? (100 * b.points) / poss : 0,
    threeAr: b.fga > 0 ? (100 * b.tpa) / b.fga : 0,
    threePct: b.tpa > 0 ? (100 * b.tpm) / b.tpa : 0,
    astPct: b.fgm > 0 ? (100 * b.ast) / b.fgm : 0,
    ast: b.ast / games,
    tovPct: b.fga + 0.44 * b.fta + b.tov > 0
      ? (100 * b.tov) / (b.fga + 0.44 * b.fta + b.tov)
      : 0,
    orbPct: b.orb + b.oppDrb > 0 ? (100 * b.orb) / (b.orb + b.oppDrb) : 0,
    ftaRate: b.fga > 0 ? (100 * b.fta) / b.fga : 0,
    paintShare: typeFga > 0 ? (100 * paint.fga) / typeFga : 0,
    paintFgPct: paint.fga > 0 ? (100 * paint.fgm) / paint.fga : 0,
    transitionShare: playShares.transition,
    transitionPts: (b.plays.transition?.points ?? 0) / games,
    topFgaShare: b.fga > 0 ? (100 * b.topFga) / b.fga : 0,
    // The defense report reads the same bucket from the opponent's side.
    oppThreeAr: 0,
    oppThreePct: 0,
    oppAstPct: 0,
    oppTovPct: 0,
    oppOrbPct: 0,
    oppPaintShare: 0,
    oppPaintFgPct: 0,
    oppOrtg: 0,
    oppTransitionShare: 0,
    playShares,
  };
}

type Metrics = ReturnType<typeof metricsOf>;

function collectOffense(leagues: LeagueData[]): Map<OffStyleKey, Metrics> {
  const buckets = new Map<OffStyleKey, Bucket>(OFF_STYLES.map((s) => [s, emptyBucket()]));
  let scenarioSeed = SEEDS[0] + 100;
  for (const league of leagues) {
    const rosterOf = (id: string) => league.rosters.get(id) ?? [];
    const ranked = [...league.teams].sort(
      (a, b) => (league.strength.get(b.id) ?? 0) - (league.strength.get(a.id) ?? 0)
    );
    for (let idx = 0; idx < ranked.length; idx++) {
      const team = ranked[idx];
      const opponent = ranked[(idx + 15) % ranked.length];
      if (opponent.id === team.id) continue;
      const roster = rosterOf(team.id);
      const oppRoster = rosterOf(opponent.id);
      for (const off of OFF_STYLES) {
        const styled: Team = { ...team, strategy: strategyForStyles(off, 'drop') };
        const oppStyled: Team = { ...opponent, strategy: strategyForStyles('pnr', 'drop') };
        withSeededRandom(scenarioSeed++, () => {
          const perVenue = Math.ceil(GAMES / 2);
          for (let g = 0; g < perVenue; g++) {
            const home = simulateGame(styled, oppStyled, roster, oppRoster);
            addGame(buckets.get(off)!, home, team.id);
            const away = simulateGame(oppStyled, styled, oppRoster, roster);
            addGame(buckets.get(off)!, away, team.id);
          }
        });
      }
    }
  }
  const out = new Map<OffStyleKey, Metrics>();
  for (const style of OFF_STYLES) out.set(style, metricsOf(buckets.get(style)!));
  return out;
}

function collectDefense(leagues: LeagueData[]): Map<DefStyleKey, Metrics> {
  const buckets = new Map<DefStyleKey, Bucket>(DEF_STYLES.map((s) => [s, emptyBucket()]));
  let scenarioSeed = SEEDS[0] + 200;
  for (const league of leagues) {
    const rosterOf = (id: string) => league.rosters.get(id) ?? [];
    const ranked = [...league.teams].sort(
      (a, b) => (league.strength.get(b.id) ?? 0) - (league.strength.get(a.id) ?? 0)
    );
    for (let idx = 0; idx < ranked.length; idx++) {
      const team = ranked[idx];
      const opponent = ranked[(idx + 15) % ranked.length];
      if (opponent.id === team.id) continue;
      const roster = rosterOf(team.id);
      const oppRoster = rosterOf(opponent.id);
      for (const def of DEF_STYLES) {
        const styled: Team = { ...team, strategy: strategyForStyles('pnr', def) };
        const oppStyled: Team = { ...opponent, strategy: strategyForStyles('pnr', 'drop') };
        withSeededRandom(scenarioSeed++, () => {
          const perVenue = Math.ceil(GAMES / 2);
          for (let g = 0; g < perVenue; g++) {
            const home = simulateGame(styled, oppStyled, roster, oppRoster);
            addGame(buckets.get(def)!, home, opponent.id);
            const away = simulateGame(oppStyled, styled, oppRoster, roster);
            addGame(buckets.get(def)!, away, opponent.id);
          }
        });
      }
    }
  }
  const out = new Map<DefStyleKey, Metrics>();
  for (const style of DEF_STYLES) {
    const raw = metricsOf(buckets.get(style)!);
    out.set(style, {
      ...raw,
      // The bucket holds the opponent's offense, so re-label it as "opp".
      oppThreeAr: raw.threeAr,
      oppThreePct: raw.threePct,
      oppAstPct: raw.astPct,
      oppTovPct: raw.tovPct,
      oppOrbPct: raw.orbPct,
      oppPaintShare: raw.paintShare,
      oppPaintFgPct: raw.paintFgPct,
      oppOrtg: raw.ortg,
      oppTransitionShare: raw.transitionShare,
    });
  }
  return out;
}

const METRIC_DIGITS: Partial<Record<StyleMetricKey, number>> = {
  ast: 1,
  transitionPts: 1,
};

function reportMetricBlock(
  styles: string[],
  title: string,
  values: Record<string, number>,
  targets: Record<string, [number, number] | undefined>,
  digits = 1
): number {
  const mean = styles.reduce((sum, s) => sum + values[s], 0) / styles.length;
  console.log(`\n${title}  (all-style mean ${mean.toFixed(digits)})`);
  console.log('style         |   value |   delta | real delta target | status');
  let outs = 0;
  for (const style of styles) {
    const delta = values[style] - mean;
    const target = targets[style];
    const ok = !target || (delta >= target[0] - 1e-9 && delta <= target[1] + 1e-9);
    if (!ok) outs += 1;
    const sign = delta >= 0 ? '+' : '';
    console.log(
      `${style.padEnd(13)} | ${values[style].toFixed(digits).padStart(7)} | ` +
        `${sign + delta.toFixed(digits)}`.padStart(7) +
        ` | ${(target ? `${target[0]} .. ${target[1]}` : 'info').padEnd(17)} | ` +
        `${target ? (ok ? 'OK' : 'OUT') : 'info'}`
    );
  }
  return outs;
}

function report(
  title: string,
  styles: string[],
  metrics: Map<string, Metrics>,
  deltas: Record<string, StyleTargetMap>
) {
  console.log(`\n=== ${title} ===`);
  console.log(
    `${SEEDS.length} leagues x 30 rosters x ${GAMES} games per style; ` +
      `deltas are vs the mean of the four styles (info = measured, not enforced)`
  );
  const keys = new Set<StyleMetricKey>();
  for (const style of styles) {
    for (const key of Object.keys(deltas[style] ?? {}) as StyleMetricKey[]) keys.add(key);
  }
  // Always print these context metrics as info rows, even without a target.
  const context: StyleMetricKey[] =
    styles[0] === 'switch'
      ? ['oppThreePct', 'oppAstPct', 'oppTransitionShare']
      : ['threePct', 'paintShare', 'paintFgPct', 'ftaRate', 'topFgaShare', 'transitionPts'];
  for (const key of context) keys.add(key);
  let outCount = 0;
  for (const key of keys) {
    const values: Record<string, number> = {};
    const targets: Record<string, [number, number] | undefined> = {};
    for (const style of styles) {
      values[style] = metrics.get(style)![key];
      targets[style] = deltas[style]?.[key];
    }
    outCount += reportMetricBlock(
      styles,
      STYLE_METRIC_LABELS[key],
      values,
      targets,
      METRIC_DIGITS[key] ?? 1
    );
  }
  console.log(`\n${title}: ${outCount} OUT (enforced rows only)`);
  return outCount;
}

function reportPlayShares(
  title: string,
  styles: string[],
  metrics: Map<string, Metrics>,
  deltas: Record<string, Partial<Record<PlayType, [number, number]>>>
): number {
  console.log(`\n=== ${title} ===`);
  let outCount = 0;
  const plays = new Set<PlayType>();
  for (const style of styles) {
    for (const key of Object.keys(deltas[style] ?? {}) as PlayType[]) plays.add(key);
  }
  for (const play of plays) {
    const values: Record<string, number> = {};
    const targets: Record<string, [number, number] | undefined> = {};
    for (const style of styles) {
      values[style] = metrics.get(style)!.playShares[play];
      targets[style] = deltas[style]?.[play];
    }
    outCount += reportMetricBlock(styles, `Play share: ${play}`, values, targets, 1);
  }
  console.log(`\n${title}: ${outCount} OUT (enforced rows only)`);
  return outCount;
}

function main() {
  setGlobalSimDiagnostics(true);
  const leagues = SEEDS.map(loadLeague);
  console.log(
    `Style realism report | seeds ${SEEDS.join(', ')} | ${GAMES} games/roster/style | ` +
      `rosters held constant within each arm`
  );

  const offMetrics = collectOffense(leagues);
  const defMetrics = collectDefense(leagues);
  let outs = report(
    'OFFENSE STYLES (opponent fixed PnR/Drop, own defense Drop)',
    OFF_STYLES,
    offMetrics,
    OFF_STYLE_DELTAS
  );
  outs += reportPlayShares(
    'OFFENSE PLAY-TYPE SHARES',
    OFF_STYLES,
    offMetrics,
    OFF_PLAY_SHARE_DELTAS
  );
  outs += report(
    'DEFENSE STYLES (own offense fixed PnR, opponent PnR/Drop) — opponent offense stats',
    DEF_STYLES,
    defMetrics,
    DEF_STYLE_DELTAS
  );

  // Extra info rows (not enforced): play-type points per play and top-scorer shares.
  console.log('\n=== INFO: top-scorer share and transition points ===');
  for (const style of OFF_STYLES) {
    const m = offMetrics.get(style)!;
    console.log(
      `${style.padEnd(13)} | top FGA share ${m.topFgaShare.toFixed(1)}% | ` +
        `top scorer pts share | transition pts/g ${m.transitionPts.toFixed(1)} | ` +
        `paint share ${m.paintShare.toFixed(1)}% | paint FG% ${m.paintFgPct.toFixed(1)} | ` +
        `FTA/100 FGA ${m.ftaRate.toFixed(1)}`
    );
  }
  if (CHECK) {
    if (outs > 0) process.exitCode = 1;
  }
}

main();
