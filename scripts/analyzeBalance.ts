/**
 * Reproducible matchup-level single-player balance diagnostic.
 *
 * Run: npx tsx scripts/analyzeBalance.ts
 * Add --details to print one CSV row per simulated game after the summaries.
 */
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { defStyleOf, offStyleOf } from '../src/engine/teamStyle';
import { Player, Team } from '../src/engine/types';
import { DEFAULT_SHOT_RATING_COEFFICIENT, simulateGame } from '../src/engine/simulateGame';
import { withSeededRandom } from './seededRandom';

const SEEDS = [20261218, 20261219, 20261220];
const SHOT_COEFFICIENTS = [0.0035, DEFAULT_SHOT_RATING_COEFFICIENT, 0.0055];
const ANALYSIS_CASES = [
  ...SHOT_COEFFICIENTS.map((coefficient) => ({
    label: `random-${coefficient.toFixed(4)}`,
    coefficient,
    balanced: false,
  })),
  { label: 'balanced-baseline', coefficient: DEFAULT_SHOT_RATING_COEFFICIENT, balanced: true },
];
const DETAILS = process.argv.includes('--details');
const BLOWOUT_MARGIN = 20;
const CLOSE_MARGIN = 5;

interface GameRow {
  seed: number;
  home: Team;
  away: Team;
  homeStrength: number;
  awayStrength: number;
  homeOff: string;
  homeDef: string;
  awayOff: string;
  awayDef: string;
  homeScore: number;
  awayScore: number;
  margin: number;
  totalPoints: number;
  estimatedPossessionGap: number;
  strongerWon: boolean | null;
}

interface Summary {
  games: number;
  blowouts: number;
  close: number;
  marginTotal: number;
  pointsTotal: number;
  possessionGapTotal: number;
  blowoutPossessionGapTotal: number;
  blowoutsWithPossessionEstimate: number;
  strongerWins: number;
  strongerDecisions: number;
}

const rosterStrength = (players: Player[]) => {
  const rotation = [...players]
    .sort((a, b) => b.ratings.overall - a.ratings.overall)
    .slice(0, 8);
  return rotation.reduce((sum, p) => sum + p.ratings.overall, 0) / Math.max(1, rotation.length);
};

function newSummary(): Summary {
  return {
    games: 0,
    blowouts: 0,
    close: 0,
    marginTotal: 0,
    pointsTotal: 0,
    possessionGapTotal: 0,
    blowoutPossessionGapTotal: 0,
    blowoutsWithPossessionEstimate: 0,
    strongerWins: 0,
    strongerDecisions: 0,
  };
}

function add(summary: Summary, row: GameRow) {
  summary.games++;
  summary.blowouts += row.margin >= BLOWOUT_MARGIN ? 1 : 0;
  summary.close += row.margin <= CLOSE_MARGIN ? 1 : 0;
  summary.marginTotal += row.margin;
  summary.pointsTotal += row.totalPoints;
  summary.possessionGapTotal += row.estimatedPossessionGap;
  if (row.margin >= BLOWOUT_MARGIN) {
    summary.blowoutPossessionGapTotal += row.estimatedPossessionGap;
    summary.blowoutsWithPossessionEstimate++;
  }
  if (row.strongerWon !== null) {
    summary.strongerDecisions++;
    summary.strongerWins += row.strongerWon ? 1 : 0;
  }
}

const rate = (count: number, total: number) => `${(100 * count / Math.max(1, total)).toFixed(1)}%`;

function pearsonCorrelation(valuesA: number[], valuesB: number[]): number {
  if (valuesA.length !== valuesB.length || valuesA.length === 0) return 0;
  const meanA = valuesA.reduce((sum, value) => sum + value, 0) / valuesA.length;
  const meanB = valuesB.reduce((sum, value) => sum + value, 0) / valuesB.length;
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
  return covariance / Math.sqrt(Math.max(1, varianceA * varianceB));
}

function estimateTeamPossessions(teamId: string, boxScores: Record<string, {
  teamId: string;
  fgAttempted: number;
  ftAttempted: number;
  offensiveRebounds: number;
  turnovers: number;
}>): number {
  return Object.values(boxScores)
    .filter((box) => box.teamId === teamId)
    .reduce((sum, box) => sum + box.fgAttempted + 0.44 * box.ftAttempted - box.offensiveRebounds + box.turnovers, 0);
}

function main() {
  const rowsByCase = new Map<string, GameRow[]>();
  for (const analysisCase of ANALYSIS_CASES) {
    const { coefficient, balanced } = analysisCase;
    const rows: GameRow[] = [];
    for (const seed of SEEDS) {
    const league = withSeededRandom(seed, () => generateBellCurveLeague(30, 15, 50));
    const rosters = new Map<string, Player[]>();
    for (const team of league.teams) {
      rosters.set(team.id, league.players.filter((p) => p.teamId === team.id));
    }
    const strengths = new Map(
      league.teams.map((team) => [team.id, rosterStrength(rosters.get(team.id) ?? [])])
    );

    // Simulate each pairing in both venues, balancing home-court exposure.
    withSeededRandom(seed ^ 0x5eed1234, () => {
      for (let i = 0; i < league.teams.length; i++) {
        for (let j = i + 1; j < league.teams.length; j++) {
          for (const [home, away] of [
            [league.teams[i], league.teams[j]],
            [league.teams[j], league.teams[i]],
          ] as const) {
            const homeRoster = rosters.get(home.id) ?? [];
            const awayRoster = rosters.get(away.id) ?? [];
              const result = simulateGame(home, away, homeRoster, awayRoster, undefined, coefficient, balanced);
              const homePossessions = estimateTeamPossessions(home.id, result.boxScores);
              const awayPossessions = estimateTeamPossessions(away.id, result.boxScores);
            const homeStrength = strengths.get(home.id) ?? 0;
            const awayStrength = strengths.get(away.id) ?? 0;
            const strongerWon = homeStrength === awayStrength
              ? null
              : (homeStrength > awayStrength) === (result.homeScore > result.awayScore);
            rows.push({
              seed,
              home,
              away,
              homeStrength,
              awayStrength,
              homeOff: offStyleOf(home.strategy),
              homeDef: defStyleOf(home),
              awayOff: offStyleOf(away.strategy),
              awayDef: defStyleOf(away),
              homeScore: result.homeScore,
              awayScore: result.awayScore,
              margin: Math.abs(result.homeScore - result.awayScore),
              totalPoints: result.homeScore + result.awayScore,
                estimatedPossessionGap: Math.abs(homePossessions - awayPossessions),
              strongerWon,
            });
          }
        }
      }
    });
    }
    rowsByCase.set(analysisCase.label, rows);
  }

  const rows = rowsByCase.get(`random-${DEFAULT_SHOT_RATING_COEFFICIENT.toFixed(4)}`) ?? [];
  const overall = newSummary();
  for (const row of rows) add(overall, row);
  console.log(`Seeds: ${SEEDS.join(', ')} | ${overall.games} games per coefficient | roster strength = top-8 average OVR`);
  console.log('\nShot-conversion coefficient sensitivity (one variable changed; generated leagues and pairing order held fixed)');
  console.log('coefficient | blowouts | close | mean margin | avg team points | poss gap (all/blowouts) | stronger-team wins');
  for (const coefficient of SHOT_COEFFICIENTS) {
    const summary = newSummary();
    for (const row of rowsByCase.get(`random-${coefficient.toFixed(4)}`) ?? []) add(summary, row);
    const allPossGap = summary.possessionGapTotal / summary.games;
    const blowoutPossGap = summary.blowoutPossessionGapTotal / Math.max(1, summary.blowoutsWithPossessionEstimate);
    console.log(`${coefficient.toFixed(4).padStart(11)} | ${rate(summary.blowouts, summary.games).padStart(8)} | ${rate(summary.close, summary.games).padStart(5)} | ${(summary.marginTotal / summary.games).toFixed(1).padStart(11)} | ${(summary.pointsTotal / (summary.games * 2)).toFixed(1).padStart(15)} | ${allPossGap.toFixed(1)} / ${blowoutPossGap.toFixed(1)}             | ${rate(summary.strongerWins, summary.strongerDecisions)}`);
  }
  const balancedSummary = newSummary();
  for (const row of rowsByCase.get('balanced-baseline') ?? []) add(balancedSummary, row);
  console.log(`Balanced possessions (same baseline coefficient): blowouts ${rate(balancedSummary.blowouts, balancedSummary.games)} | close ${rate(balancedSummary.close, balancedSummary.games)} | mean margin ${(balancedSummary.marginTotal / balancedSummary.games).toFixed(1)} | avg team points ${(balancedSummary.pointsTotal / (balancedSummary.games * 2)).toFixed(1)} | mean possession gap ${(balancedSummary.possessionGapTotal / balancedSummary.games).toFixed(1)}`);
  console.log(`Overall: blowouts (20+) ${rate(overall.blowouts, overall.games)} | close (<=5) ${rate(overall.close, overall.games)} | mean margin ${(overall.marginTotal / overall.games).toFixed(1)} | stronger-team wins ${rate(overall.strongerWins, overall.strongerDecisions)}`);
  console.log('\nPregame roster-strength gap');
  console.log('gap range | games | blowouts | close | mean margin | stronger-team wins');
  const bands = [
    { label: '0-2', min: 0, max: 2 },
    { label: '2-4', min: 2, max: 4 },
    { label: '4-6', min: 4, max: 6 },
    { label: '6-8', min: 6, max: 8 },
    { label: '8-12', min: 8, max: 12 },
    { label: '12+', min: 12, max: Infinity },
  ];
  for (const band of bands) {
    const group = rows.filter((row) => {
      const gap = Math.abs(row.homeStrength - row.awayStrength);
      return gap >= band.min && gap < band.max;
    });
    if (!group.length) continue;
    const summary = newSummary();
    group.forEach((row) => add(summary, row));
    console.log(`${band.label.padEnd(8)} | ${String(summary.games).padStart(5)} | ${rate(summary.blowouts, summary.games).padStart(8)} | ${rate(summary.close, summary.games).padStart(5)} | ${(summary.marginTotal / summary.games).toFixed(1).padStart(11)} | ${rate(summary.strongerWins, summary.strongerDecisions)}`);
  }

  console.log(`\nEstimated possession imbalance (FGA + 0.44*FTA - offensive rebounds + turnovers); corr with margin=${pearsonCorrelation(rows.map((row) => row.estimatedPossessionGap), rows.map((row) => row.margin)).toFixed(2)}`);
  console.log('absolute gap | games | blowouts | mean margin');
  for (const band of [
    { label: '0-8', min: 0, max: 8 },
    { label: '8-12', min: 8, max: 12 },
    { label: '12-16', min: 12, max: 16 },
    { label: '16+', min: 16, max: Infinity },
  ]) {
    const group = rows.filter((row) => row.estimatedPossessionGap >= band.min && row.estimatedPossessionGap < band.max);
    if (!group.length) continue;
    const summary = newSummary();
    group.forEach((row) => add(summary, row));
    console.log(`${band.label.padEnd(11)} | ${String(summary.games).padStart(5)} | ${rate(summary.blowouts, summary.games).padStart(8)} | ${(summary.marginTotal / summary.games).toFixed(1).padStart(11)}`);
  }

  const interactions = new Map<string, { games: number; points: number; wins: number }>();
  for (const row of rows) {
    for (const [offense, defense, points, opponentPoints] of [
      [row.homeOff, row.awayDef, row.homeScore, row.awayScore],
      [row.awayOff, row.homeDef, row.awayScore, row.homeScore],
    ] as const) {
      const key = `${offense} vs ${defense}`;
      const item = interactions.get(key) ?? { games: 0, points: 0, wins: 0 };
      item.games++;
      item.points += points;
      item.wins += points > opponentPoints ? 1 : 0;
      interactions.set(key, item);
    }
  }
  console.log('\nNamed offense vs opposing defense (observational; roster quality varies)');
  console.log('offense vs defense | samples | points/game | win rate');
  for (const [key, item] of [...interactions.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`${key.padEnd(28)} | ${String(item.games).padStart(7)} | ${(item.points / item.games).toFixed(1).padStart(11)} | ${rate(item.wins, item.games)}`);
  }

  if (DETAILS) {
    console.log('\nshotCoefficient,seed,home,away,homeTop8Ovr,awayTop8Ovr,homeOff,homeDef,awayOff,awayDef,homeScore,awayScore,margin');
    for (const row of rows) {
      console.log([
        DEFAULT_SHOT_RATING_COEFFICIENT,
        row.seed,
        row.home.abbreviation,
        row.away.abbreviation,
        row.homeStrength.toFixed(2),
        row.awayStrength.toFixed(2),
        row.homeOff,
        row.homeDef,
        row.awayOff,
        row.awayDef,
        row.homeScore,
        row.awayScore,
        row.margin,
      ].join(','));
    }
  }
}

main();
