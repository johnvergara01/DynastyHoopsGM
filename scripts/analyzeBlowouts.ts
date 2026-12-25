/**
 * Deep diagnostic for the game-level blowout rate (margin >= 20).
 *
 * Run all sections:   npx tsx scripts/analyzeBlowouts.ts
 * Run one section:    npx tsx scripts/analyzeBlowouts.ts --section=overview
 * Sections: overview, levers (opt-in; not in the default set), coeff, paired,
 * season (comma-separated is allowed).
 * `--spread=3.4` overrides the league team-strength target spread for any section;
 * `--spreads=5.2,4.2` sets the list used by the levers section.
 *
 * Sections:
 * - overview: margin distribution, strength-gap/style/home splits and the
 *   box-score point sources of blowouts (fresh generated leagues, balanced
 *   possession allocation).
 * - levers: fresh leagues generated at several team-strength target spreads
 *   (`--spreads=5.2,4.2,3.4,2.7` overrides the list).
 * - coeff: balanced-possession sensitivity to the shot-rating coefficient.
 * - paired: repeated games for every pairing, to separate true matchup-level
 *   margin spread from within-matchup game randomness.
 * - season: multi-season league simulation, adding rest, fatigue, injuries,
 *   roster changes and pregame record to the analysis.
 */
import { runCpuRosterManagement } from '../src/engine/cpuAI';
import { generateFutureDraftPicks } from '../src/engine/draft';
import {
  DEFAULT_TEAM_TARGET_SPREAD,
  generateBellCurveLeague,
} from '../src/engine/generateLeague';
import { simulateLeagueDay } from '../src/engine/leagueDay';
import {
  autoCompleteOffseason,
  beginOffseason,
  isRegularSeasonComplete,
} from '../src/engine/offseason';
import { generateSeasonSchedule } from '../src/engine/schedule';
import {
  DEFAULT_SHOT_RATING_COEFFICIENT,
  GameSimulationResult,
  simulateGame,
} from '../src/engine/simulateGame';
import { defStyleOf, offStyleOf } from '../src/engine/teamStyle';
import { LeagueSnapshot, Player, Team } from '../src/engine/types';
import { withSeededRandom } from './seededRandom';

const BLOWOUT_MARGIN = 20;
const CLOSE_MARGIN = 5;
const OVERVIEW_SEEDS = [20261218, 20261219, 20261220];
const PAIRED_SEED = 20261218;
const PAIRED_REPEATS = 30;
const SEASON_SEEDS = [20261218, 20261219, 20261220];
const SEASONS_PER_SEED = 3;

const sectionArg = process.argv.find((arg: string) => arg.startsWith('--section='));
const sections = new Set<string>(
  sectionArg
    ? sectionArg.split('=')[1].split(',').map((s: string) => s.trim())
    : ['overview', 'coeff', 'paired', 'season']
);
function parsePositiveNumber(raw: string, flag: string): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${flag} value: ${raw}`);
  }
  return value;
}
const spreadsArg = process.argv.find((arg: string) => arg.startsWith('--spreads='));
const LEVER_SPREADS = spreadsArg
  ? spreadsArg
      .slice('--spreads='.length)
      .split(',')
      .map((value: string) => parsePositiveNumber(value.trim(), '--spreads'))
  : [DEFAULT_TEAM_TARGET_SPREAD, 4.2, 3.4, 2.7];
const spreadArg = process.argv.find((arg: string) => arg.startsWith('--spread='));
const SPREAD_OVERRIDE = spreadArg
  ? parsePositiveNumber(spreadArg.slice('--spread='.length), '--spread')
  : undefined;

const pct = (count: number, total: number) =>
  `${((100 * count) / Math.max(1, total)).toFixed(1)}%`;
const fixed = (value: number, digits = 1) => value.toFixed(digits);
const pad = (value: string | number, width: number) => String(value).padStart(width);

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
}

function variance(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return values.reduce((sum, value) => sum + (value - m) ** 2, 0) / (values.length - 1);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function correlation(valuesA: number[], valuesB: number[]): number {
  if (valuesA.length !== valuesB.length || valuesA.length < 2) return 0;
  const meanA = mean(valuesA);
  const meanB = mean(valuesB);
  let covariance = 0;
  let varianceA = 0;
  let varianceB = 0;
  for (let i = 0; i < valuesA.length; i++) {
    const deltaA = valuesA[i] - meanA;
    const deltaB = valuesB[i] - meanB;
    covariance += deltaA * deltaB;
    varianceA += deltaA * deltaA;
    varianceB += deltaB * deltaB;
  }
  return covariance / Math.sqrt(Math.max(1e-12, varianceA * varianceB));
}

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t *
      Math.exp(-ax * ax);
  return sign * y;
}

function normalCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

/** P(|M| >= 20) for M ~ Normal(mu, sigma^2). */
function normalBlowoutProb(mu: number, sigma: number): number {
  if (sigma <= 1e-9) return Math.abs(mu) >= BLOWOUT_MARGIN ? 1 : 0;
  const m = Math.abs(mu);
  return (1 - normalCdf((BLOWOUT_MARGIN - m) / sigma)) + normalCdf((-BLOWOUT_MARGIN - m) / sigma);
}

/** P(|M| <= 5) for M ~ Normal(mu, sigma^2). */
function normalCloseProb(mu: number, sigma: number): number {
  if (sigma <= 1e-9) return Math.abs(mu) <= CLOSE_MARGIN ? 1 : 0;
  const m = Math.abs(mu);
  return normalCdf((CLOSE_MARGIN - m) / sigma) - normalCdf((-CLOSE_MARGIN - m) / sigma);
}

/** E[|M|] for M ~ Normal(mu, sigma^2). */
function normalAbsMean(mu: number, sigma: number): number {
  const m = Math.abs(mu);
  if (sigma <= 1e-9) return m;
  return (
    sigma * Math.sqrt(2 / Math.PI) * Math.exp(-(m * m) / (2 * sigma * sigma)) +
    m * (2 * normalCdf(m / sigma) - 1)
  );
}

// ---------------------------------------------------------------------------
// Shared league setup
// ---------------------------------------------------------------------------

interface LeagueData {
  teams: Team[];
  rosters: Map<string, Player[]>;
  strength: Map<string, number>;
}

function rosterStrength(players: Player[]): number {
  const rotation = [...players]
    .sort((a, b) => b.ratings.overall - a.ratings.overall)
    .slice(0, 8);
  return mean(rotation.map((p) => p.ratings.overall));
}

function loadLeague(seed: number, teamTargetSpread = SPREAD_OVERRIDE): LeagueData {
  const league = withSeededRandom(seed, () =>
    generateBellCurveLeague(30, 15, 50, { teamTargetSpread })
  );
  const rosters = new Map<string, Player[]>();
  for (const team of league.teams) {
    rosters.set(team.id, league.players.filter((p) => p.teamId === team.id));
  }
  const strength = new Map(
    league.teams.map((team) => [team.id, rosterStrength(rosters.get(team.id) ?? [])])
  );
  return { teams: league.teams, rosters, strength };
}

function strengthGapBands(): { label: string; min: number; max: number }[] {
  return [
    { label: '0-0.5', min: 0, max: 0.5 },
    { label: '0.5-1', min: 0.5, max: 1 },
    { label: '1-1.5', min: 1, max: 1.5 },
    { label: '1.5-2', min: 1.5, max: 2 },
    { label: '2-3', min: 2, max: 3 },
    { label: '3-4', min: 3, max: 4 },
    { label: '4+', min: 4, max: Infinity },
  ];
}

// ---------------------------------------------------------------------------
// Overview section
// ---------------------------------------------------------------------------

interface TeamBoxTotals {
  points: number;
  fga: number;
  fgm: number;
  threePa: number;
  threePm: number;
  fta: number;
  ftm: number;
  tov: number;
  oreb: number;
  reb: number;
  fouls: number;
  possessions: number;
}

interface OverviewRow {
  seed: number;
  homeStrength: number;
  awayStrength: number;
  gap: number;
  signedStrengthGap: number;
  homeOff: string;
  homeDef: string;
  awayOff: string;
  awayDef: string;
  homeScore: number;
  awayScore: number;
  margin: number;
  signedMargin: number;
  totalPoints: number;
  overtimes: number;
  strongerWon: boolean | null;
  homeWon: boolean;
  // Winner-minus-loser box-score advantages.
  twoPointContribution: number;
  threePointContribution: number;
  freeThrowContribution: number;
  threePmDiff: number;
  threePaDiff: number;
  ftaDiff: number;
  turnoverAdvantage: number;
  offReboundDiff: number;
  reboundDiff: number;
  possessionDiff: number;
  totalPossessions: number;
  winnerThreePct: number;
  loserThreePct: number;
  winnerFgPct: number;
  loserFgPct: number;
  winnerThreePa: number;
  loserThreePa: number;
}

function totalsFor(teamId: string, result: GameSimulationResult): TeamBoxTotals {
  const totals: TeamBoxTotals = {
    points: 0,
    fga: 0,
    fgm: 0,
    threePa: 0,
    threePm: 0,
    fta: 0,
    ftm: 0,
    tov: 0,
    oreb: 0,
    reb: 0,
    fouls: 0,
    possessions: 0,
  };
  for (const box of Object.values(result.boxScores)) {
    if (box.teamId !== teamId) continue;
    totals.points += box.points;
    totals.fga += box.fgAttempted;
    totals.fgm += box.fgMade;
    totals.threePa += box.threePtAttempted;
    totals.threePm += box.threePtMade;
    totals.fta += box.ftAttempted;
    totals.ftm += box.ftMade;
    totals.tov += box.turnovers;
    totals.oreb += box.offensiveRebounds;
    totals.reb += box.rebounds;
    totals.fouls += box.fouls ?? 0;
  }
  totals.possessions =
    totals.fga + 0.44 * totals.fta - totals.oreb + totals.tov;
  return totals;
}

function buildOverviewRow(
  seed: number,
  home: Team,
  away: Team,
  homeStrength: number,
  awayStrength: number,
  result: GameSimulationResult
): OverviewRow {
  const homeTotals = totalsFor(home.id, result);
  const awayTotals = totalsFor(away.id, result);
  const homeWon = result.homeScore > result.awayScore;
  const winnerTotals = homeWon ? homeTotals : awayTotals;
  const loserTotals = homeWon ? awayTotals : homeTotals;
  const winnerFga = Math.max(1, winnerTotals.fga);
  const loserFga = Math.max(1, loserTotals.fga);
  return {
    seed,
    homeStrength,
    awayStrength,
    gap: Math.abs(homeStrength - awayStrength),
    signedStrengthGap: homeStrength - awayStrength,
    homeOff: offStyleOf(home.strategy),
    homeDef: defStyleOf(home),
    awayOff: offStyleOf(away.strategy),
    awayDef: defStyleOf(away),
    homeScore: result.homeScore,
    awayScore: result.awayScore,
    margin: Math.abs(result.homeScore - result.awayScore),
    signedMargin: result.homeScore - result.awayScore,
    totalPoints: result.homeScore + result.awayScore,
    overtimes: result.overtimes ?? 0,
    strongerWon:
      homeStrength === awayStrength
        ? null
        : (homeStrength > awayStrength) === homeWon,
    homeWon,
    twoPointContribution:
      2 * (winnerTotals.fgm - winnerTotals.threePm - (loserTotals.fgm - loserTotals.threePm)),
    threePointContribution: 3 * (winnerTotals.threePm - loserTotals.threePm),
    freeThrowContribution: winnerTotals.ftm - loserTotals.ftm,
    threePmDiff: winnerTotals.threePm - loserTotals.threePm,
    threePaDiff: winnerTotals.threePa - loserTotals.threePa,
    ftaDiff: winnerTotals.fta - loserTotals.fta,
    turnoverAdvantage: loserTotals.tov - winnerTotals.tov,
    offReboundDiff: winnerTotals.oreb - loserTotals.oreb,
    reboundDiff: winnerTotals.reb - loserTotals.reb,
    possessionDiff: winnerTotals.possessions - loserTotals.possessions,
    totalPossessions: winnerTotals.possessions + loserTotals.possessions,
    winnerThreePct: (100 * winnerTotals.threePm) / Math.max(1, winnerTotals.threePa),
    loserThreePct: (100 * loserTotals.threePm) / Math.max(1, loserTotals.threePa),
    winnerFgPct: (100 * winnerTotals.fgm) / winnerFga,
    loserFgPct: (100 * loserTotals.fgm) / loserFga,
    winnerThreePa: winnerTotals.threePa,
    loserThreePa: loserTotals.threePa,
  };
}

function buildOverviewRows(teamTargetSpread = SPREAD_OVERRIDE): OverviewRow[] {
  const rows: OverviewRow[] = [];
  for (const seed of OVERVIEW_SEEDS) {
    const league = loadLeague(seed, teamTargetSpread);
    const rosters = league.rosters;
    withSeededRandom(seed ^ 0x5eed1234, () => {
      for (let i = 0; i < league.teams.length; i++) {
        for (let j = i + 1; j < league.teams.length; j++) {
          for (const [home, away] of [
            [league.teams[i], league.teams[j]],
            [league.teams[j], league.teams[i]],
          ] as const) {
            const homeRoster = rosters.get(home.id) ?? [];
            const awayRoster = rosters.get(away.id) ?? [];
            const result = simulateGame(home, away, homeRoster, awayRoster);
            rows.push(
              buildOverviewRow(
                seed,
                home,
                away,
                league.strength.get(home.id) ?? 0,
                league.strength.get(away.id) ?? 0,
                result
              )
            );
          }
        }
      }
    });
  }
  return rows;
}

function printRowGroup(
  rows: OverviewRow[],
  label: string,
  width = 30
): void {
  const blowouts = rows.filter((row) => row.margin >= BLOWOUT_MARGIN).length;
  const close = rows.filter((row) => row.margin <= CLOSE_MARGIN).length;
  const strongerDecisions = rows.filter((row) => row.strongerWon !== null).length;
  const strongerWins = rows.filter((row) => row.strongerWon).length;
  const avgGap = mean(rows.map((row) => row.gap));
  console.log(
    `${label.padEnd(width)} | ${pad(rows.length, 5)} | ${pad(pct(blowouts, rows.length), 7)} | ` +
      `${pad(pct(close, rows.length), 6)} | ${pad(fixed(mean(rows.map((row) => row.margin))), 5)} | ` +
      `${pad(fixed(avgGap, 2), 5)} | ${pad(pct(strongerWins, strongerDecisions), 7)}`
  );
}

function runOverview(): void {
  console.log('\n=== 1. OVERVIEW: fresh leagues, balanced possessions ===');
  const rows = buildOverviewRows();
  const margins = rows.map((row) => row.margin);
  const signedMargins = rows.map((row) => row.signedMargin);
  const strongerDecisions = rows.filter((row) => row.strongerWon !== null);
  console.log(
    `Seeds ${OVERVIEW_SEEDS.join(', ')} | ${rows.length} games (all 435 pairings at both venues per league)`
  );
  console.log(
    `Blowouts >=20: ${pct(rows.filter((r) => r.margin >= 20).length, rows.length)} | ` +
      `>=15: ${pct(rows.filter((r) => r.margin >= 15).length, rows.length)} | ` +
      `>=25: ${pct(rows.filter((r) => r.margin >= 25).length, rows.length)} | ` +
      `>=30: ${pct(rows.filter((r) => r.margin >= 30).length, rows.length)}`
  );
  console.log(
    `Close <=5: ${pct(rows.filter((r) => r.margin <= 5).length, rows.length)} | ` +
      `<=3: ${pct(rows.filter((r) => r.margin <= 3).length, rows.length)} | ` +
      `OT games: ${pct(rows.filter((r) => r.overtimes > 0).length, rows.length)}`
  );
  console.log(
    `Mean margin ${fixed(mean(margins))} | median ${fixed(median(margins))} | SD ${fixed(Math.sqrt(variance(margins)))} (signed SD ${fixed(Math.sqrt(variance(signedMargins)))}) | ` +
      `avg team points ${fixed(mean(rows.map((r) => r.totalPoints)) / 2)} | ` +
      `home wins ${pct(rows.filter((r) => r.homeWon).length, rows.length)} | ` +
      `stronger-team wins ${pct(strongerDecisions.filter((r) => r.strongerWon).length, strongerDecisions.length)}`
  );

  console.log('\nMargin distribution');
  const marginBins = [
    { label: '0-3', min: 0, max: 3 },
    { label: '4-5', min: 4, max: 5 },
    { label: '6-9', min: 6, max: 9 },
    { label: '10-14', min: 10, max: 14 },
    { label: '15-19', min: 15, max: 19 },
    { label: '20-24', min: 20, max: 24 },
    { label: '25-29', min: 25, max: 29 },
    { label: '30-39', min: 30, max: 39 },
    { label: '40+', min: 40, max: Infinity },
  ];
  for (const band of marginBins) {
    const group = rows.filter((r) => r.margin >= band.min && r.margin <= band.max);
    console.log(`${band.label.padEnd(6)} | ${pad(group.length, 5)} | ${pad(pct(group.length, rows.length), 6)}`);
  }

  console.log('\nPregame top-8 OVR gap');
  console.log('gap range                | games | blowout |  close | margin | gap   | stronger wins');
  for (const band of strengthGapBands()) {
    const group = rows.filter((row) => row.gap >= band.min && row.gap < band.max);
    if (group.length > 0) printRowGroup(group, band.label);
  }

  console.log('\nStyle similarity (fresh leagues; gap average shown)');
  console.log('category                 | games | blowout |  close | margin | gap   | stronger wins');
  const styleGroups: { label: string; test: (row: OverviewRow) => boolean }[] = [
    {
      label: 'same offense + defense',
      test: (r) => r.homeOff === r.awayOff && r.homeDef === r.awayDef,
    },
    {
      label: 'same offense only',
      test: (r) => r.homeOff === r.awayOff && r.homeDef !== r.awayDef,
    },
    {
      label: 'same defense only',
      test: (r) => r.homeOff !== r.awayOff && r.homeDef === r.awayDef,
    },
    {
      label: 'different both',
      test: (r) => r.homeOff !== r.awayOff && r.homeDef !== r.awayDef,
    },
  ];
  for (const groupDef of styleGroups) {
    const group = rows.filter(groupDef.test);
    if (group.length > 0) printRowGroup(group, groupDef.label);
  }

  console.log('\nBox-score sources of the margin (winner minus loser)');
  const blowoutRows = rows.filter((r) => r.margin >= BLOWOUT_MARGIN);
  const closeRows = rows.filter((r) => r.margin <= CLOSE_MARGIN);
  const nonBlowoutRows = rows.filter((r) => r.margin < BLOWOUT_MARGIN);
  const columns: {
    label: string;
    value: (row: OverviewRow) => number;
    digits: number;
    suffix?: string;
  }[] = [
    { label: 'margin', value: (r) => r.margin, digits: 1 },
    { label: 'points from 3PM', value: (r) => r.threePointContribution, digits: 2 },
    { label: 'points from 2PM', value: (r) => r.twoPointContribution, digits: 2 },
    { label: 'points from FT', value: (r) => r.freeThrowContribution, digits: 2 },
    { label: '3PM advantage', value: (r) => r.threePmDiff, digits: 2 },
    { label: '3PA advantage', value: (r) => r.threePaDiff, digits: 2 },
    { label: 'FTA advantage', value: (r) => r.ftaDiff, digits: 2 },
    { label: 'turnover advantage', value: (r) => r.turnoverAdvantage, digits: 2 },
    { label: 'off. rebound diff', value: (r) => r.offReboundDiff, digits: 2 },
    { label: 'rebound diff', value: (r) => r.reboundDiff, digits: 2 },
    { label: 'possessions diff', value: (r) => r.possessionDiff, digits: 2 },
    { label: 'game possessions', value: (r) => r.totalPossessions, digits: 1 },
    { label: 'winner 3P%', value: (r) => r.winnerThreePct, digits: 1, suffix: '%' },
    { label: 'loser 3P%', value: (r) => r.loserThreePct, digits: 1, suffix: '%' },
    { label: 'winner FG%', value: (r) => r.winnerFgPct, digits: 1, suffix: '%' },
    { label: 'loser FG%', value: (r) => r.loserFgPct, digits: 1, suffix: '%' },
  ];
  console.log('metric                 | blowout | non-bl |  close | corr w/ margin');
  for (const col of columns) {
    console.log(
      `${col.label.padEnd(22)} | ${pad(fixed(mean(blowoutRows.map(col.value)), col.digits) + (col.suffix ?? ''), 7)} | ` +
        `${pad(fixed(mean(nonBlowoutRows.map(col.value)), col.digits) + (col.suffix ?? ''), 6)} | ` +
        `${pad(fixed(mean(closeRows.map(col.value)), col.digits) + (col.suffix ?? ''), 6)} | ` +
        `${pad(fixed(correlation(rows.map(col.value), margins), 2), 6)}`
    );
  }
}

// ---------------------------------------------------------------------------
// Roster-strength spread lever: fresh leagues at several target spreads
// ---------------------------------------------------------------------------

function runSpreadLevers(): void {
  console.log('\n=== SPREAD LEVER: fresh leagues at several team target spreads ===');
  console.log(
    'League generation only: every pairing at both venues, 3 seeds, balanced possessions. '
  );
  console.log('NBA 2025-26 reference: ~22.8% blowouts, ~24.6% close (<=5), mean margin ~13.3.');
  console.log(
    'spread | avg gap | gap 4+ | blowout | >=15 | >=25 | close | <=3 | mean margin | SD | avg team pts | stronger wins'
  );
  for (const spread of LEVER_SPREADS) {
    const rows = buildOverviewRows(spread);
    const margins = rows.map((row) => row.margin);
    const strongerDecisions = rows.filter((row) => row.strongerWon !== null);
    const gaps = rows.map((row) => row.gap);
    console.log(
      `${pad(spread.toFixed(1), 6)} | ${pad(fixed(mean(gaps), 2), 7)} | ` +
        `${pad(pct(gaps.filter((gap) => gap >= 4).length, gaps.length), 6)} | ` +
        `${pad(pct(margins.filter((m) => m >= 20).length, margins.length), 7)} | ` +
        `${pad(pct(margins.filter((m) => m >= 15).length, margins.length), 4)} | ` +
        `${pad(pct(margins.filter((m) => m >= 25).length, margins.length), 4)} | ` +
        `${pad(pct(margins.filter((m) => m <= 5).length, margins.length), 5)} | ` +
        `${pad(pct(margins.filter((m) => m <= 3).length, margins.length), 4)} | ` +
        `${pad(fixed(mean(margins)), 11)} | ${pad(fixed(Math.sqrt(variance(margins))), 4)} | ` +
        `${pad(fixed(mean(rows.map((r) => r.totalPoints)) / 2), 12)} | ` +
        `${pad(pct(strongerDecisions.filter((r) => r.strongerWon).length, strongerDecisions.length), 13)}`
    );
  }
}

// ---------------------------------------------------------------------------
// Coefficient sensitivity on balanced possessions
// ---------------------------------------------------------------------------

function runCoefficientSensitivity(): void {
  console.log('\n=== 2. SHOT-COEFFICIENT SENSITIVITY (balanced possessions) ===');
  const coefficients = [0.0035, DEFAULT_SHOT_RATING_COEFFICIENT, 0.0055];
  console.log('coefficient | blowouts |  close | margin | SD margin | avg team pts');
  for (const coefficient of coefficients) {
    const margins: number[] = [];
    let totalPoints = 0;
    for (const seed of OVERVIEW_SEEDS) {
      const league = loadLeague(seed);
      withSeededRandom(seed ^ 0x5eed1234, () => {
        for (let i = 0; i < league.teams.length; i++) {
          for (let j = i + 1; j < league.teams.length; j++) {
            for (const [home, away] of [
              [league.teams[i], league.teams[j]],
              [league.teams[j], league.teams[i]],
            ] as const) {
              const result = simulateGame(
                home,
                away,
                league.rosters.get(home.id) ?? [],
                league.rosters.get(away.id) ?? [],
                undefined,
                coefficient,
                true
              );
              margins.push(Math.abs(result.homeScore - result.awayScore));
              totalPoints += result.homeScore + result.awayScore;
            }
          }
        }
      });
    }
    console.log(
      `${pad(coefficient.toFixed(4), 11)} | ${pad(pct(margins.filter((m) => m >= 20).length, margins.length), 8)} | ` +
        `${pad(pct(margins.filter((m) => m <= 5).length, margins.length), 6)} | ${pad(fixed(mean(margins)), 6)} | ` +
        `${pad(fixed(Math.sqrt(variance(margins))), 9)} | ${pad(fixed(totalPoints / (margins.length * 2)), 12)}`
    );
  }
}

// ---------------------------------------------------------------------------
// Paired repeated-game decomposition
// ---------------------------------------------------------------------------

interface PairedCell {
  home: Team;
  away: Team;
  signedStrengthGap: number;
  signedMarginMean: number;
  withinVariance: number;
  withinSd: number;
  repeats: number;
}

function fitSimpleRegression(rows: PairedCell[]): {
  intercept: number;
  strengthSlope: number;
  homeSlope: number;
  rSquared: number;
} {
  // Signed cell mean = intercept + strengthSlope * (homeStrength - awayStrength) + homeSlope * isHome.
  // Every cell is one venue, so homeStrength is always the home team's strength. To avoid
  // duplicating a cell's two venues in the predictor, the venue term uses the same signed gap
  // on the home team's side; the home indicator is not separately identifiable from an
  // intercept here because every cell is a home venue. Use a 2-parameter fit.
  const xs = rows.map((row) => row.signedStrengthGap);
  const ys = rows.map((row) => row.signedMarginMean);
  const xMean = mean(xs);
  const yMean = mean(ys);
  let covariance = 0;
  let xVariance = 0;
  for (let i = 0; i < rows.length; i++) {
    covariance += (xs[i] - xMean) * (ys[i] - yMean);
    xVariance += (xs[i] - xMean) ** 2;
  }
  const strengthSlope = xVariance > 0 ? covariance / xVariance : 0;
  const intercept = yMean - strengthSlope * xMean;
  const residualVariance = mean(
    rows.map((row) => (row.signedMarginMean - (intercept + strengthSlope * row.signedStrengthGap)) ** 2)
  );
  const rSquared = variance(ys) > 0 ? 1 - residualVariance / variance(ys) : 0;
  return { intercept, strengthSlope, homeSlope: 0, rSquared };
}

function runPairedDecomposition(): void {
  console.log('\n=== 3. PAIRED DECOMPOSITION: true matchup edge vs game randomness ===');
  const league = loadLeague(PAIRED_SEED);
  const cells: PairedCell[] = [];
  withSeededRandom(PAIRED_SEED ^ 0x9a11c0de, () => {
    for (let i = 0; i < league.teams.length; i++) {
      for (let j = i + 1; j < league.teams.length; j++) {
        for (const [home, away] of [
          [league.teams[i], league.teams[j]],
          [league.teams[j], league.teams[i]],
        ] as const) {
          const homeRoster = league.rosters.get(home.id) ?? [];
          const awayRoster = league.rosters.get(away.id) ?? [];
          let sum = 0;
          let sumSq = 0;
          for (let g = 0; g < PAIRED_REPEATS; g++) {
            const result = simulateGame(home, away, homeRoster, awayRoster);
            const signed = result.homeScore - result.awayScore;
            sum += signed;
            sumSq += signed * signed;
          }
          const cellMean = sum / PAIRED_REPEATS;
          const cellVar = Math.max(0, (sumSq - PAIRED_REPEATS * cellMean * cellMean) / (PAIRED_REPEATS - 1));
          cells.push({
            home,
            away,
            signedStrengthGap:
              (league.strength.get(home.id) ?? 0) - (league.strength.get(away.id) ?? 0),
            signedMarginMean: cellMean,
            withinVariance: cellVar,
            withinSd: Math.sqrt(cellVar),
            repeats: PAIRED_REPEATS,
          });
        }
      }
    }
  });

  const games = cells.length * PAIRED_REPEATS;
  const cellMeans = cells.map((cell) => cell.signedMarginMean);
  const withinVariances = cells.map((cell) => cell.withinVariance);
  const meanWithinVariance = mean(withinVariances);
  const cellMeanVariance = variance(cellMeans);
  const trueBetweenVariance = Math.max(0, cellMeanVariance - meanWithinVariance / PAIRED_REPEATS);
  const withinSd = Math.sqrt(meanWithinVariance);
  const trueMeanSd = Math.sqrt(trueBetweenVariance);
  const totalSignedSd = Math.sqrt(trueBetweenVariance + meanWithinVariance);
  const regression = fitSimpleRegression(cells);

  const model = (edgeScale: number, noiseScale: number) => {
    const blowout = mean(
      cells.map((cell) =>
        normalBlowoutProb(edgeScale * cell.signedMarginMean, noiseScale * cell.withinSd)
      )
    );
    const close = mean(
      cells.map((cell) =>
        normalCloseProb(edgeScale * cell.signedMarginMean, noiseScale * cell.withinSd)
      )
    );
    const margin = mean(
      cells.map((cell) =>
        normalAbsMean(edgeScale * cell.signedMarginMean, noiseScale * cell.withinSd)
      )
    );
    return { blowout, close, margin };
  };
  const actual = model(1, 1);
  const equalTeams = model(0, 1);
  const noNoise = model(1, 0);
  const noStrengthEdge = {
    blowout: mean(
      cells.map((cell) =>
        normalBlowoutProb(
          cell.signedMarginMean - regression.strengthSlope * cell.signedStrengthGap,
          cell.withinSd
        )
      )
    ),
    close: mean(
      cells.map((cell) =>
        normalCloseProb(
          cell.signedMarginMean - regression.strengthSlope * cell.signedStrengthGap,
          cell.withinSd
        )
      )
    ),
    margin: mean(
      cells.map((cell) =>
        normalAbsMean(
          cell.signedMarginMean - regression.strengthSlope * cell.signedStrengthGap,
          cell.withinSd
        )
      )
    ),
  };

  console.log(
    `League seed ${PAIRED_SEED} | ${cells.length} venue cells × ${PAIRED_REPEATS} games = ${games} games`
  );
  console.log(
    `True cell-mean SD ${fixed(trueMeanSd, 2)} | within-cell game SD ${fixed(withinSd, 2)} | total signed SD ${fixed(totalSignedSd, 2)}`
  );
  console.log(
    `Share of signed-margin variance from matchup-level true edge: ` +
      `${fixed((100 * trueBetweenVariance) / Math.max(1e-9, trueBetweenVariance + meanWithinVariance), 1)}%`
  );
  console.log(
    `Strength-only fit: slope ${fixed(regression.strengthSlope, 2)} pts per +1.0 top-8 OVR, ` +
      `R² ${fixed(regression.rSquared, 3)}, residual true-mean SD ${fixed(Math.sqrt(Math.max(0, trueBetweenVariance * (1 - regression.rSquared))), 2)}`
  );
  console.log('scenario                                    | blowout |  close | margin');
  const scenarioRows: { label: string; value: { blowout: number; close: number; margin: number } }[] = [
    { label: 'current fitted model', value: actual },
    { label: 'equal matchup (all true edges = 0)', value: equalTeams },
    { label: 'zero roster-strength edge (style kept)', value: noStrengthEdge },
    { label: 'no game randomness (true edge only)', value: noNoise },
  ];
  for (const row of scenarioRows) {
    console.log(
      `${row.label.padEnd(43)} | ${pad(fixed(100 * row.value.blowout, 1) + '%', 7)} | ` +
        `${pad(fixed(100 * row.value.close, 1) + '%', 6)} | ${pad(fixed(row.value.margin), 6)}`
    );
  }

  console.log('\nCounterfactual grid (scale true cell edge × scale game SD)');
  console.log('edge scale | noise scale | blowout |  close | margin');
  for (const edgeScale of [0, 0.5, 1]) {
    for (const noiseScale of [1, 0.9, 0.85]) {
      const value = model(edgeScale, noiseScale);
      console.log(
        `${pad(edgeScale.toFixed(2), 10)} | ${pad(noiseScale.toFixed(2), 11)} | ` +
          `${pad(fixed(100 * value.blowout, 1) + '%', 7)} | ${pad(fixed(100 * value.close, 1) + '%', 6)} | ${pad(fixed(value.margin), 6)}`
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Season section
// ---------------------------------------------------------------------------

function createSeasonSnapshot(): LeagueSnapshot {
  const gen = generateBellCurveLeague(30, 14, 50, { teamTargetSpread: SPREAD_OVERRIDE });
  const ai = runCpuRosterManagement(
    gen.teams.map((t) => ({ ...t, ownerUserId: null })),
    gen.players,
    140_000_000,
    '__none__'
  );
  return {
    league: {
      id: 'blowout-analysis',
      name: 'Blowout Analysis',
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

interface TeamPregame {
  strengthAll: number;
  strengthAvailable: number;
  injuredTop8: number;
  fatigueAvailableTop8: number;
  winPct: number;
  restDays: number | null;
  offStyle: string;
  defStyle: string;
}

interface SeasonRow {
  seed: number;
  seasonYear: number;
  day: number;
  margin: number;
  signedMargin: number;
  homeStrengthAll: number;
  awayStrengthAll: number;
  strengthGapAll: number;
  signedStrengthGapAll: number;
  strengthGapAvailable: number;
  signedStrengthGapAvailable: number;
  homeInjuredTop8: number;
  awayInjuredTop8: number;
  homeFatigue: number;
  awayFatigue: number;
  signedFatigueDiff: number;
  homeRest: number | null;
  awayRest: number | null;
  homeWinPct: number;
  awayWinPct: number;
  signedWinPctGap: number;
  sameOff: boolean;
  sameDef: boolean;
}

function pregameFor(
  team: Team,
  players: Player[],
  lastPlayedDay: Map<string, number>,
  day: number
): TeamPregame {
  const roster = players.filter((p) => p.teamId === team.id);
  const top8 = [...roster].sort((a, b) => b.ratings.overall - a.ratings.overall).slice(0, 8);
  const healthy = roster.filter((p) => !p.injury || p.injury.daysRemaining <= 0);
  const availableTop8 = [...healthy]
    .sort((a, b) => b.ratings.overall - a.ratings.overall)
    .slice(0, 8);
  const gamesPlayed = team.wins + team.losses;
  return {
    strengthAll: mean(top8.map((p) => p.ratings.overall)),
    strengthAvailable: mean(availableTop8.map((p) => p.ratings.overall)),
    injuredTop8: top8.filter((p) => p.injury && p.injury.daysRemaining > 0).length,
    fatigueAvailableTop8: mean(availableTop8.map((p) => p.fatigue ?? 0)),
    winPct: gamesPlayed > 0 ? team.wins / gamesPlayed : 0.5,
    restDays: lastPlayedDay.has(team.id) ? day - lastPlayedDay.get(team.id)! : null,
    offStyle: offStyleOf(team.strategy),
    defStyle: defStyleOf(team),
  };
}

function buildSeasonRows(
  seed: number,
  variant: 'baseline' | 'no-training' | 'no-cpu' | 'reset-fatigue' = 'baseline'
): { rows: SeasonRow[]; seasonSummaries: string[] } {
  const rows: SeasonRow[] = [];
  const seasonSummaries: string[] = [];
  withSeededRandom(seed, () => {
    let snap = createSeasonSnapshot();
    snap.teams = snap.teams.map((t) => ({ ...t, ownerUserId: null }));
    for (let s = 1; s <= SEASONS_PER_SEED; s++) {
      const lastPlayedDay = new Map<string, number>();
      let guard = 0;
      let seasonGames = 0;
      let seasonBlowouts = 0;
      let seasonClose = 0;
      let seasonMargin = 0;
      let seasonGapTotal = 0;
      let seasonGap4Plus = 0;
      const seasonYear = snap.league.seasonYear;

      while (!isRegularSeasonComplete(snap.schedule) && guard < 300) {
        const day = snap.league.currentGameDay;
        const gamesToday = snap.schedule.filter((g) => !g.played && g.gameDay === day);
        const teamsById = new Map(snap.teams.map((t) => [t.id, t]));
        const pregame = new Map<string, TeamPregame>();
        for (const game of gamesToday) {
          for (const teamId of [game.homeTeamId, game.awayTeamId]) {
            if (pregame.has(teamId)) continue;
            const team = teamsById.get(teamId);
            if (!team) continue;
            pregame.set(teamId, pregameFor(team, snap.players, lastPlayedDay, day));
          }
        }

        if (variant === 'reset-fatigue') {
          snap = { ...snap, players: snap.players.map((p) => ({ ...p, fatigue: 0 })) };
        }
        const dayRes = simulateLeagueDay(snap, false, {
          skipTraining: variant === 'no-training',
          skipCpuManagement: variant === 'no-cpu',
        });
        snap = dayRes.snapshot;

        for (const game of gamesToday) {
          const res = dayRes.results[game.id];
          if (!res) continue;
          const home = pregame.get(game.homeTeamId);
          const away = pregame.get(game.awayTeamId);
          if (!home || !away) continue;
          const margin = Math.abs(res.homeScore - res.awayScore);
          const signedMargin = res.homeScore - res.awayScore;
          const row: SeasonRow = {
            seed,
            seasonYear,
            day,
            margin,
            signedMargin,
            homeStrengthAll: home.strengthAll,
            awayStrengthAll: away.strengthAll,
            strengthGapAll: Math.abs(home.strengthAll - away.strengthAll),
            signedStrengthGapAll: home.strengthAll - away.strengthAll,
            strengthGapAvailable: Math.abs(home.strengthAvailable - away.strengthAvailable),
            signedStrengthGapAvailable: home.strengthAvailable - away.strengthAvailable,
            homeInjuredTop8: home.injuredTop8,
            awayInjuredTop8: away.injuredTop8,
            homeFatigue: home.fatigueAvailableTop8,
            awayFatigue: away.fatigueAvailableTop8,
            signedFatigueDiff: home.fatigueAvailableTop8 - away.fatigueAvailableTop8,
            homeRest: home.restDays,
            awayRest: away.restDays,
            homeWinPct: home.winPct,
            awayWinPct: away.winPct,
            signedWinPctGap: home.winPct - away.winPct,
            sameOff: home.offStyle === away.offStyle,
            sameDef: home.defStyle === away.defStyle,
          };
          rows.push(row);
          seasonGames++;
          if (margin >= BLOWOUT_MARGIN) seasonBlowouts++;
          if (margin <= CLOSE_MARGIN) seasonClose++;
          seasonMargin += margin;
          seasonGapTotal += row.strengthGapAll;
          if (row.strengthGapAll >= 4) seasonGap4Plus++;
        }
        for (const game of gamesToday) {
          lastPlayedDay.set(game.homeTeamId, day);
          lastPlayedDay.set(game.awayTeamId, day);
        }
        guard++;
      }

      seasonSummaries.push(
        `seed ${seed} season ${seasonYear}: ${seasonGames} games | blowouts ${pct(seasonBlowouts, seasonGames)} | ` +
          `close ${pct(seasonClose, seasonGames)} | mean margin ${fixed(seasonMargin / Math.max(1, seasonGames))} | ` +
          `mean gap ${fixed(seasonGapTotal / Math.max(1, seasonGames), 2)} | gap 4+ ${pct(seasonGap4Plus, seasonGames)}`
      );
      const offRes = beginOffseason(snap);
      snap = autoCompleteOffseason(offRes.snapshot);
    }
  });
  return { rows, seasonSummaries };
}

function printSeasonGroup(
  rows: SeasonRow[],
  label: string,
  width = 30
): void {
  const blowouts = rows.filter((r) => r.margin >= BLOWOUT_MARGIN).length;
  const close = rows.filter((r) => r.margin <= CLOSE_MARGIN).length;
  console.log(
    `${label.padEnd(width)} | ${pad(rows.length, 5)} | ${pad(pct(blowouts, rows.length), 7)} | ` +
      `${pad(pct(close, rows.length), 6)} | ${pad(fixed(mean(rows.map((r) => r.margin))), 5)}`
  );
}

function runSeasonAnalysis(): void {
  console.log('\n=== 4. IN-SEASON: rest, fatigue, injuries, record, roster changes ===');
  const allRows: SeasonRow[] = [];
  for (const seed of SEASON_SEEDS) {
    const { rows, seasonSummaries } = buildSeasonRows(seed);
    allRows.push(...rows);
    for (const line of seasonSummaries) console.log(line);
  }
  const rows = allRows;
  console.log(
    `\nTOTAL ${rows.length} regular-season games across ${SEASON_SEEDS.length * SEASONS_PER_SEED} seasons | ` +
      `blowouts ${pct(rows.filter((r) => r.margin >= 20).length, rows.length)} | ` +
      `close ${pct(rows.filter((r) => r.margin <= 5).length, rows.length)} | ` +
      `mean margin ${fixed(mean(rows.map((r) => r.margin)))}`
  );
  console.log(
    `Correlations with signed margin: strength gap (all) ${fixed(correlation(rows.map((r) => r.signedStrengthGapAll), rows.map((r) => r.signedMargin)), 2)} | ` +
      `strength gap (available) ${fixed(correlation(rows.map((r) => r.signedStrengthGapAvailable), rows.map((r) => r.signedMargin)), 2)} | ` +
      `win% gap ${fixed(correlation(rows.map((r) => r.signedWinPctGap), rows.map((r) => r.signedMargin)), 2)} | ` +
      `fatigue diff ${fixed(correlation(rows.map((r) => r.signedFatigueDiff), rows.map((r) => r.signedMargin)), 2)} | ` +
      `rest diff ${fixed(correlation(rows.filter((r) => r.homeRest !== null && r.awayRest !== null).map((r) => (r.homeRest ?? 0) - (r.awayRest ?? 0)), rows.filter((r) => r.homeRest !== null && r.awayRest !== null).map((r) => r.signedMargin)), 2)}`
  );

  console.log('\nPregame top-8 OVR gap (all players)');
  console.log('gap range                      | games | blowout |  close | margin');
  for (const band of strengthGapBands()) {
    const group = rows.filter((r) => r.strengthGapAll >= band.min && r.strengthGapAll < band.max);
    if (group.length > 0) printSeasonGroup(group, band.label);
  }

  console.log('\nPregame top-8 OVR gap (available players only)');
  console.log('gap range                      | games | blowout |  close | margin');
  for (const band of strengthGapBands()) {
    const group = rows.filter(
      (r) => r.strengthGapAvailable >= band.min && r.strengthGapAvailable < band.max
    );
    if (group.length > 0) printSeasonGroup(group, band.label);
  }

  console.log('\nPregame win-percentage gap');
  console.log('win% gap                       | games | blowout |  close | margin');
  for (const band of [
    { label: '0-0.05', min: 0, max: 0.05 },
    { label: '0.05-0.10', min: 0.05, max: 0.1 },
    { label: '0.10-0.20', min: 0.1, max: 0.2 },
    { label: '0.20-0.30', min: 0.2, max: 0.3 },
    { label: '0.30-0.40', min: 0.3, max: 0.4 },
    { label: '0.40+', min: 0.4, max: Infinity },
  ]) {
    const group = rows.filter(
      (r) => Math.abs(r.signedWinPctGap) >= band.min && Math.abs(r.signedWinPctGap) < band.max
    );
    if (group.length > 0) printSeasonGroup(group, band.label);
  }

  console.log('\nRest situation (rest days = game-day gap since last game)');
  console.log('category                       | games | blowout |  close | margin');
  const restCategories: { label: string; test: (r: SeasonRow) => boolean }[] = [
    {
      label: 'season opener (no prior game)',
      test: (r) => r.homeRest === null || r.awayRest === null,
    },
    {
      label: 'both rested (>=2 days)',
      test: (r) =>
        r.homeRest !== null && r.awayRest !== null && r.homeRest >= 2 && r.awayRest >= 2,
    },
    {
      label: 'one on back-to-back',
      test: (r) =>
        r.homeRest !== null &&
        r.awayRest !== null &&
        ((r.homeRest <= 1) !== (r.awayRest <= 1)) &&
        Math.max(r.homeRest, r.awayRest) >= 2,
    },
    {
      label: 'both on back-to-back',
      test: (r) =>
        r.homeRest !== null && r.awayRest !== null && r.homeRest <= 1 && r.awayRest <= 1,
    },
  ];
  for (const category of restCategories) {
    const group = rows.filter(category.test);
    if (group.length > 0) printSeasonGroup(group, category.label);
  }

  console.log('\nInjuries to top-8 rotation players');
  console.log('category                       | games | blowout |  close | margin');
  const injuryCategories: { label: string; test: (r: SeasonRow) => boolean }[] = [
    { label: 'neither missing top-8', test: (r) => r.homeInjuredTop8 === 0 && r.awayInjuredTop8 === 0 },
    {
      label: 'exactly one team missing',
      test: (r) => (r.homeInjuredTop8 > 0) !== (r.awayInjuredTop8 > 0),
    },
    {
      label: 'both missing at least one',
      test: (r) => r.homeInjuredTop8 > 0 && r.awayInjuredTop8 > 0,
    },
    {
      label: 'one side missing 2+',
      test: (r) => Math.max(r.homeInjuredTop8, r.awayInjuredTop8) >= 2 && Math.min(r.homeInjuredTop8, r.awayInjuredTop8) === 0,
    },
  ];
  for (const category of injuryCategories) {
    const group = rows.filter(category.test);
    if (group.length > 0) printSeasonGroup(group, category.label);
  }

  console.log('\nTop-8 fatigue quartiles (available players at tip-off)');
  console.log('category                       | games | blowout |  close | margin');
  const sortedByLoad = [...rows].sort(
    (a, b) => a.homeFatigue + a.awayFatigue - (b.homeFatigue + b.awayFatigue)
  );
  const quartileSize = Math.ceil(sortedByLoad.length / 4);
  for (let q = 0; q < 4; q++) {
    const group = sortedByLoad.slice(q * quartileSize, (q + 1) * quartileSize);
    if (group.length === 0) continue;
    const avgLoad = mean(group.map((r) => (r.homeFatigue + r.awayFatigue) / 2));
    printSeasonGroup(group, `Q${q + 1} avg fatigue ${fixed(avgLoad, 1)}`);
  }

  console.log('\nAbsolute fatigue difference');
  const sortedByFatigueDiff = [...rows].sort(
    (a, b) => Math.abs(a.signedFatigueDiff) - Math.abs(b.signedFatigueDiff)
  );
  for (let q = 0; q < 4; q++) {
    const group = sortedByFatigueDiff.slice(q * quartileSize, (q + 1) * quartileSize);
    if (group.length === 0) continue;
    const avgDiff = mean(group.map((r) => Math.abs(r.signedFatigueDiff)));
    printSeasonGroup(group, `Q${q + 1} avg diff ${fixed(avgDiff, 1)}`);
  }

  console.log('\nSeason stage');
  console.log('category                       | games | blowout |  close | margin');
  const maxDay = Math.max(...rows.map((r) => r.day));
  printSeasonGroup(rows.filter((r) => r.day <= maxDay / 2), 'first half of schedule');
  printSeasonGroup(rows.filter((r) => r.day > maxDay / 2), 'second half of schedule');

  console.log('\nStyle similarity');
  console.log('category                       | games | blowout |  close | margin');
  printSeasonGroup(rows.filter((r) => r.sameOff && r.sameDef), 'same offense + defense', 30);
  printSeasonGroup(rows.filter((r) => r.sameOff !== r.sameDef), 'one side matches only', 30);
  printSeasonGroup(rows.filter((r) => !r.sameOff && !r.sameDef), 'different both', 30);
}

if (sections.has('overview')) runOverview();
if (sections.has('levers')) runSpreadLevers();
if (sections.has('coeff')) runCoefficientSensitivity();
if (sections.has('paired')) runPairedDecomposition();
if (sections.has('season')) runSeasonAnalysis();
if (sections.has('isolate')) {
  for (const variant of ['baseline', 'no-training', 'no-cpu', 'reset-fatigue'] as const) {
    console.log(`\n=== ${variant} ===`);
    for (const seed of SEASON_SEEDS) {
      console.log(buildSeasonRows(seed, variant).seasonSummaries.join('\n'));
    }
  }
}
