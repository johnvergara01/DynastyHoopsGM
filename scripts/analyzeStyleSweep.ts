/**
 * Multi-roster style balance sweep (single-player balance follow-up, §76).
 *
 * 1. Counter checks across many near-equal roster pairs, both venues:
 *    - Heliocentric vs Blitz / Trap (control: Heliocentric vs Drop)
 *    - Motion vs Switch Everything (control: Motion vs Drop)
 *    Each check keeps the offense rosters and the opposing offense fixed and
 *    only changes the opposing defense, with a non-target offense (PnR) run
 *    through the same cell to separate a general Blitz/Switch effect from a
 *    matchup-specific counter.
 * 2. Pace & Space review: every team roster runs all four named offenses
 *    against one fixed reference opponent, both venues, so roster quality is
 *    held constant across styles. Also groups results by the roster's
 *    suggested (fit-based) offense.
 * 3. Named defense review (same structure, team offense fixed at PnR).
 * 4. Higher-power paired fit test: every roster plays all four offenses and
 *    all four defenses with PAIRED_GAMES games per cell (6x the review's
 *    sample). Reports roster-level paired differences between the suggested
 *    style and each other style with standard errors, so we can see whether
 *    suggestedStrategy fit is real before tuning weights.
 *
 * Run: npx tsx scripts/analyzeStyleSweep.ts
 * Fast paired-only runs: --paired-offense | --paired-defense | --paired-only
 * Alternate leagues: --seeds=20270101,20270102,20270103 (defaults to the seeds below)
 */
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { simulateGame } from '../src/engine/simulateGame';
import {
  DefStyle,
  OffStyle,
  profileForRoster,
  strategyForStyles,
  suggestedStrategy,
} from '../src/engine/teamStyle';
import { Player, Team } from '../src/engine/types';
import { withSeededRandom } from './seededRandom';

const COUNTER_GAMES = 60;
const COUNTER_PAIRS_PER_LEAGUE = 4;
const PACE_GAMES = 25;
const PAIRED_GAMES = 150; // per roster per cell, split across both venues
const seedsArg = process.argv.find((arg: string) => arg.startsWith('--seeds='));
const LEAGUE_SEEDS: number[] = seedsArg
  ? seedsArg
      .slice('--seeds='.length)
      .split(',')
      .map((value: string) => {
        const seed = Number(value.trim());
        if (!Number.isInteger(seed)) throw new Error(`Invalid --seeds value: ${value}`);
        return seed;
      })
  : [20261218, 20261219, 20261220];
const PACE_LEAGUES = 2;

const OFF_STYLES: OffStyle[] = ['pace-space', 'motion', 'pnr', 'heliocentric'];
const DEF_STYLES: DefStyle[] = ['switch', 'drop', 'blitz', 'zone'];

// Default league seeds keep the original starting scenario seed (20261221).
let scenarioSeed = LEAGUE_SEEDS[0] + 3;

interface LeagueData {
  teams: Team[];
  rosters: Map<string, Player[]>;
  strength: Map<string, number>;
}

const rosterStrength = (players: Player[]) => {
  const rotation = [...players]
    .sort((a, b) => b.ratings.overall - a.ratings.overall)
    .slice(0, 8);
  return rotation.reduce((sum, p) => sum + p.ratings.overall, 0) / Math.max(1, rotation.length);
};

function loadLeague(seed: number): LeagueData {
  const league = withSeededRandom(seed, () => generateBellCurveLeague(30, 15, 50));
  const rosters = new Map<string, Player[]>();
  for (const team of league.teams) {
    rosters.set(team.id, league.players.filter((p) => p.teamId === team.id));
  }
  const strength = new Map(
    league.teams.map((team) => [team.id, rosterStrength(rosters.get(team.id) ?? [])])
  );
  return { teams: league.teams, rosters, strength };
}

interface TeamGameLine {
  points: number;
  oppPoints: number;
  turnovers: number;
  threePa: number;
  fga: number;
  possessions: number;
}

function teamLine(result: ReturnType<typeof simulateGame>, teamId: string): TeamGameLine {
  let turnovers = 0;
  let threePa = 0;
  let fga = 0;
  for (const box of Object.values(result.boxScores)) {
    if (box.teamId !== teamId) continue;
    turnovers += box.turnovers;
    threePa += box.threePtAttempted;
    fga += box.fgAttempted;
  }
  const isHome = result.homeTeamId === teamId;
  return {
    points: isHome ? result.homeScore : result.awayScore,
    oppPoints: isHome ? result.awayScore : result.homeScore,
    turnovers,
    threePa,
    fga,
    possessions: result.possessions,
  };
}

interface CellTotals {
  games: number;
  wins: number;
  points: number;
  oppPoints: number;
  turnovers: number;
  threePa: number;
  fga: number;
  possessions: number;
}

const emptyCell = (): CellTotals => ({
  games: 0, wins: 0, points: 0, oppPoints: 0, turnovers: 0, threePa: 0, fga: 0, possessions: 0,
});

const cellAvg = (cell: CellTotals) => {
  const n = Math.max(1, cell.games);
  return {
    winPct: (100 * cell.wins) / n,
    points: cell.points / n,
    oppPoints: cell.oppPoints / n,
    margin: (cell.points - cell.oppPoints) / n,
    turnovers: cell.turnovers / n,
    threePaShare: (100 * cell.threePa) / Math.max(1, cell.fga),
    possessions: cell.possessions / n,
  };
};

// ---------------------------------------------------------------------------
// 1. Counter sweep across near-equal roster pairs
// ---------------------------------------------------------------------------

interface PairSample {
  gap: number;
  teamA: Team;
  teamB: Team;
  rosterA: Player[];
  rosterB: Player[];
}

function nearEqualPairs(league: LeagueData): PairSample[] {
  const ranked = [...league.teams].sort(
    (a, b) => (league.strength.get(b.id) ?? 0) - (league.strength.get(a.id) ?? 0)
  );
  const used = new Set<number>();
  const pairs: PairSample[] = [];
  const startIndexes = ranked.length <= 8
    ? [0, 2]
    : [0, Math.floor(ranked.length * 0.25), Math.floor(ranked.length * 0.5), Math.floor(ranked.length * 0.75)];
  for (const start of startIndexes) {
    if (pairs.length >= COUNTER_PAIRS_PER_LEAGUE) break;
    let best: { i: number; j: number; gap: number } | null = null;
    for (let i = Math.max(0, start - 2); i < Math.min(ranked.length, start + 3); i++) {
      for (let j = i + 1; j < Math.min(ranked.length, i + 3); j++) {
        if (used.has(i) || used.has(j)) continue;
        const gap = Math.abs(
          (league.strength.get(ranked[i].id) ?? 0) - (league.strength.get(ranked[j].id) ?? 0)
        );
        if (!best || gap < best.gap) best = { i, j, gap };
      }
    }
    if (!best) continue;
    used.add(best.i);
    used.add(best.j);
    const teamA = ranked[best.i];
    const teamB = ranked[best.j];
    pairs.push({
      gap: best.gap,
      teamA,
      teamB,
      rosterA: league.rosters.get(teamA.id) ?? [],
      rosterB: league.rosters.get(teamB.id) ?? [],
    });
  }
  return pairs;
}

function runCounterTest(
  title: string,
  pairs: PairSample[],
  offenses: OffStyle[],
  controls: DefStyle[],
  controlDef: DefStyle
) {
  const rows = new Map<string, CellTotals>();
  const keyOf = (off: OffStyle, def: DefStyle) => `${off}|${def}`;
  for (const off of offenses) {
    for (const def of controls) rows.set(keyOf(off, def), emptyCell());
  }

  for (const pair of pairs) {
    for (const off of offenses) {
      for (const def of controls) {
        const totals = rows.get(keyOf(off, def))!;
        withSeededRandom(scenarioSeed++, () => {
          for (const venueAHome of [true, false]) {
            const home = venueAHome ? pair.teamA : pair.teamB;
            const away = venueAHome ? pair.teamB : pair.teamA;
            const homeRoster = venueAHome ? pair.rosterA : pair.rosterB;
            const awayRoster = venueAHome ? pair.rosterB : pair.rosterA;
            // Team A = the offense under test (defense fixed at controlDef).
            // Team B = the opponent (fixed PnR offense, defense under test).
            const aStrategy = strategyForStyles(off, controlDef);
            const bStrategy = strategyForStyles('pnr', def);
            const aTeam: Team = { ...pair.teamA, strategy: aStrategy };
            const bTeam: Team = { ...pair.teamB, strategy: bStrategy };
            const homeTeam = venueAHome ? aTeam : bTeam;
            const awayTeam = venueAHome ? bTeam : aTeam;
            for (let g = 0; g < COUNTER_GAMES; g++) {
              const result = simulateGame(homeTeam, awayTeam, homeRoster, awayRoster);
              const line = teamLine(result, pair.teamA.id);
              totals.games++;
              totals.points += line.points;
              totals.oppPoints += line.oppPoints;
              totals.turnovers += line.turnovers;
              totals.possessions += line.possessions;
              if (line.points > line.oppPoints) totals.wins++;
            }
          }
        });
      }
    }
  }

  console.log(`\n=== ${title} ===`);
  console.log(
    `Offense (team A) vs opponent defense (team B); ${pairs.length} near-equal pairs, ` +
      `${COUNTER_GAMES} games per venue per cell; team B offense fixed PnR, team A defense fixed ${controlDef}`
  );
  console.log('offense       | defense | pts/g | opp pts/g | margin | win%  | TOV/g | pace');
  for (const off of offenses) {
    for (const def of controls) {
      const avg = cellAvg(rows.get(keyOf(off, def))!);
      console.log(
        `${off.padEnd(13)} | ${def.padEnd(7)} | ${avg.points.toFixed(1).padStart(5)} | ` +
          `${avg.oppPoints.toFixed(1).padStart(9)} | ${avg.margin.toFixed(1).padStart(6)} | ` +
          `${avg.winPct.toFixed(1).padStart(5)} | ${avg.turnovers.toFixed(2).padStart(5)} | ` +
          `${avg.possessions.toFixed(0).padStart(4)}`
      );
    }
  }
  // Effect of changing the opponent defense, by offense.
  if (controls.length >= 2) {
    const base = controls[0];
    const alt = controls[1];
    console.log(`Defense effect (${alt} minus ${base}) by offense:`);
    for (const off of offenses) {
      const b = cellAvg(rows.get(keyOf(off, base))!);
      const a = cellAvg(rows.get(keyOf(off, alt))!);
      console.log(
        `  ${off.padEnd(13)}: pts ${(a.points - b.points).toFixed(2).padStart(6)}  ` +
          `opp pts ${(a.oppPoints - b.oppPoints).toFixed(2).padStart(6)}  ` +
          `margin ${(a.margin - b.margin).toFixed(2).padStart(6)}  ` +
          `win% ${(a.winPct - b.winPct).toFixed(1).padStart(5)}  ` +
          `TOV/g ${(a.turnovers - b.turnovers).toFixed(2).padStart(6)}`
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Pace & Space review: every roster under all four offenses
// ---------------------------------------------------------------------------

function runOffenseReview(leagues: LeagueData[]) {
  const styleTotals = new Map<OffStyle, CellTotals>();
  for (const off of OFF_STYLES) styleTotals.set(off, emptyCell());
  // Per roster: margin under each offense, plus suggested offense.
  const rosterResults: { suggested: OffStyle; margin: Record<OffStyle, number> }[] = [];

  for (const league of leagues) {
    const rosterOf = (teamId: string) => league.rosters.get(teamId) ?? [];
    const ranked = [...league.teams].sort(
      (a, b) => (league.strength.get(b.id) ?? 0) - (league.strength.get(a.id) ?? 0)
    );
    for (let idx = 0; idx < ranked.length; idx++) {
      const team = ranked[idx];
      // Fixed reference opponent for this roster: the team half a league away
      // in strength order. Same opponent in all four offense cells.
      const opponent = ranked[(idx + Math.floor(ranked.length / 2)) % ranked.length];
      if (opponent.id === team.id) continue;
      const roster = rosterOf(team.id);
      const oppRoster = rosterOf(opponent.id);
      const suggested = suggestedStrategy(profileForRoster(roster)).offStyle ?? 'pnr';
      const marginByOffense = {} as Record<OffStyle, number>;

      for (const off of OFF_STYLES) {
        const totals = styleTotals.get(off)!;
        const teamStrategy = strategyForStyles(off, 'drop');
        const oppStrategy = strategyForStyles('pnr', 'drop');
        const teamStyled: Team = { ...team, strategy: teamStrategy };
        const oppStyled: Team = { ...opponent, strategy: oppStrategy };
        let styleMargin = 0;
        let styleGames = 0;
        withSeededRandom(scenarioSeed++, () => {
          for (const teamAtHome of [true, false]) {
            const home = teamAtHome ? teamStyled : oppStyled;
            const away = teamAtHome ? oppStyled : teamStyled;
            const homeRoster = teamAtHome ? roster : oppRoster;
            const awayRoster = teamAtHome ? oppRoster : roster;
            for (let g = 0; g < PACE_GAMES; g++) {
              const result = simulateGame(home, away, homeRoster, awayRoster);
              const line = teamLine(result, team.id);
              totals.games++;
              totals.points += line.points;
              totals.oppPoints += line.oppPoints;
              totals.turnovers += line.turnovers;
              totals.threePa += line.threePa;
              totals.fga += line.fga;
              totals.possessions += line.possessions;
              if (line.points > line.oppPoints) totals.wins++;
              styleMargin += line.points - line.oppPoints;
              styleGames++;
            }
          }
        });
        marginByOffense[off] = styleMargin / Math.max(1, styleGames);
      }
      rosterResults.push({ suggested, margin: marginByOffense });
    }
  }

  console.log(`\n=== Named offense review (same roster, fixed reference opponent, both venues) ===`);
  console.log(
    `Rosters: ${rosterResults.length} across ${leagues.length} leagues; ${PACE_GAMES} games per venue per cell`
  );
  console.log('offense       | pts/g | opp pts/g | margin | win%  | TOV/g | 3PA%  | pace');
  for (const off of OFF_STYLES) {
    const avg = cellAvg(styleTotals.get(off)!);
    const threeShare = (100 * styleTotals.get(off)!.threePa) / Math.max(1, styleTotals.get(off)!.fga);
    console.log(
      `${off.padEnd(13)} | ${avg.points.toFixed(1).padStart(5)} | ` +
        `${avg.oppPoints.toFixed(1).padStart(9)} | ${avg.margin.toFixed(2).padStart(6)} | ` +
        `${avg.winPct.toFixed(1).padStart(5)} | ${avg.turnovers.toFixed(2).padStart(5)} | ` +
        `${threeShare.toFixed(1).padStart(5)} | ${avg.possessions.toFixed(0).padStart(4)}`
    );
  }

  console.log('\nMean margin by suggested (fit) offense — is the suggested style actually best?');
  console.log('suggested     | rosters | pace-space | motion |  pnr   | heliocentric | best-matches-fit');
  for (const off of OFF_STYLES) {
    const group = rosterResults.filter((r) => r.suggested === off);
    if (!group.length) {
      console.log(`${off.padEnd(13)} | ${String(0).padStart(7)} | (no rosters)`);
      continue;
    }
    const meanOf = (style: OffStyle) =>
      group.reduce((s, r) => s + r.margin[style], 0) / group.length;
    const bestCount = group.filter((r) => {
      const best = OFF_STYLES.reduce((a, b) => (r.margin[b] > r.margin[a] ? b : a));
      return best === off;
    }).length;
    console.log(
      `${off.padEnd(13)} | ${String(group.length).padStart(7)} | ` +
        OFF_STYLES.map((s) => meanOf(s).toFixed(2).padStart(10)).join(' | ') +
        ` | ${((100 * bestCount) / group.length).toFixed(0)}%`
    );
  }
}

// ---------------------------------------------------------------------------
// 3. Defense review: every roster under all four named defenses
// ---------------------------------------------------------------------------

interface DefenseCellTotals {
  games: number;
  wins: number;
  points: number;
  oppPoints: number;
  oppTurnovers: number;
  oppThreePa: number;
  oppFga: number;
  possessions: number;
}

const emptyDefenseCell = (): DefenseCellTotals => ({
  games: 0, wins: 0, points: 0, oppPoints: 0, oppTurnovers: 0, oppThreePa: 0, oppFga: 0, possessions: 0,
});

function runDefenseReview(leagues: LeagueData[]) {
  const styleTotals = new Map<DefStyle, DefenseCellTotals>();
  for (const def of DEF_STYLES) styleTotals.set(def, emptyDefenseCell());
  const rosterResults: { suggested: DefStyle; margin: Record<DefStyle, number> }[] = [];

  for (const league of leagues) {
    const rosterOf = (teamId: string) => league.rosters.get(teamId) ?? [];
    const ranked = [...league.teams].sort(
      (a, b) => (league.strength.get(b.id) ?? 0) - (league.strength.get(a.id) ?? 0)
    );
    for (let idx = 0; idx < ranked.length; idx++) {
      const team = ranked[idx];
      const opponent = ranked[(idx + Math.floor(ranked.length / 2)) % ranked.length];
      if (opponent.id === team.id) continue;
      const roster = rosterOf(team.id);
      const oppRoster = rosterOf(opponent.id);
      const suggested = suggestedStrategy(profileForRoster(roster)).defStyle ?? 'drop';
      const marginByDefense = {} as Record<DefStyle, number>;

      for (const def of DEF_STYLES) {
        const totals = styleTotals.get(def)!;
        // Team offense is fixed PnR so only the defense changes; opponent
        // stays on a fixed PnR / Drop reference offense.
        const teamStrategy = strategyForStyles('pnr', def);
        const oppStrategy = strategyForStyles('pnr', 'drop');
        const teamStyled: Team = { ...team, strategy: teamStrategy };
        const oppStyled: Team = { ...opponent, strategy: oppStrategy };
        let styleMargin = 0;
        let styleGames = 0;
        withSeededRandom(scenarioSeed++, () => {
          for (const teamAtHome of [true, false]) {
            const home = teamAtHome ? teamStyled : oppStyled;
            const away = teamAtHome ? oppStyled : teamStyled;
            const homeRoster = teamAtHome ? roster : oppRoster;
            const awayRoster = teamAtHome ? oppRoster : roster;
            for (let g = 0; g < PACE_GAMES; g++) {
              const result = simulateGame(home, away, homeRoster, awayRoster);
              const line = teamLine(result, team.id);
              const oppLine = teamLine(result, opponent.id);
              totals.games++;
              totals.points += line.points;
              totals.oppPoints += line.oppPoints;
              totals.oppTurnovers += oppLine.turnovers;
              totals.oppThreePa += oppLine.threePa;
              totals.oppFga += oppLine.fga;
              totals.possessions += line.possessions;
              if (line.points > line.oppPoints) totals.wins++;
              styleMargin += line.points - line.oppPoints;
              styleGames++;
            }
          }
        });
        marginByDefense[def] = styleMargin / Math.max(1, styleGames);
      }
      rosterResults.push({ suggested, margin: marginByDefense });
    }
  }

  console.log(`\n=== Named defense review (same roster, fixed PnR offense, fixed reference opponent, both venues) ===`);
  console.log(
    `Rosters: ${rosterResults.length} across ${leagues.length} leagues; ${PACE_GAMES} games per venue per cell`
  );
  console.log('defense       | pts/g | opp pts/g | margin | win%  | opp TOV/g | opp 3PA% | pace');
  for (const def of DEF_STYLES) {
    const cell = styleTotals.get(def)!;
    const n = Math.max(1, cell.games);
    const winPct = (100 * cell.wins) / n;
    const margin = (cell.points - cell.oppPoints) / n;
    const oppThreeShare = (100 * cell.oppThreePa) / Math.max(1, cell.oppFga);
    console.log(
      `${def.padEnd(13)} | ${(cell.points / n).toFixed(1).padStart(5)} | ` +
        `${(cell.oppPoints / n).toFixed(1).padStart(9)} | ${margin.toFixed(2).padStart(6)} | ` +
        `${winPct.toFixed(1).padStart(5)} | ${(cell.oppTurnovers / n).toFixed(2).padStart(9)} | ` +
        `${oppThreeShare.toFixed(1).padStart(5)} | ${(cell.possessions / n).toFixed(0).padStart(4)}`
    );
  }

  console.log('\nMean margin by suggested (fit) defense — is the suggested scheme actually best?');
  console.log('suggested     | rosters |  switch  |   drop   |  blitz   |   zone   | best-matches-fit');
  for (const def of DEF_STYLES) {
    const group = rosterResults.filter((r) => r.suggested === def);
    if (!group.length) {
      console.log(`${def.padEnd(13)} | ${String(0).padStart(7)} | (no rosters)`);
      continue;
    }
    const meanOf = (style: DefStyle) =>
      group.reduce((s, r) => s + r.margin[style], 0) / group.length;
    const bestCount = group.filter((r) => {
      const best = DEF_STYLES.reduce((a, b) => (r.margin[b] > r.margin[a] ? b : a));
      return best === def;
    }).length;
    console.log(
      `${def.padEnd(13)} | ${String(group.length).padStart(7)} | ` +
        DEF_STYLES.map((s) => meanOf(s).toFixed(2).padStart(8)).join(' | ') +
        ` | ${((100 * bestCount) / group.length).toFixed(0)}%`
    );
  }
}

// ---------------------------------------------------------------------------
// 4. Higher-power paired fit test: suggested style vs the other styles
// ---------------------------------------------------------------------------

interface PairedRosterResult<S extends string> {
  suggested: S;
  margin: Record<S, number>;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const sampleSd = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / (xs.length - 1));
};
const fmtDiff = (d: number, se: number) =>
  `${d >= 0 ? '+' : ''}${d.toFixed(2)} (${se.toFixed(2)})`;

function playCell(
  team: Team,
  opponent: Team,
  roster: Player[],
  oppRoster: Player[],
  teamStrategy: ReturnType<typeof strategyForStyles>,
  oppStrategy: ReturnType<typeof strategyForStyles>
): number {
  const teamStyled: Team = { ...team, strategy: teamStrategy };
  const oppStyled: Team = { ...opponent, strategy: oppStrategy };
  let marginSum = 0;
  withSeededRandom(scenarioSeed++, () => {
    for (const teamAtHome of [true, false]) {
      const home = teamAtHome ? teamStyled : oppStyled;
      const away = teamAtHome ? oppStyled : teamStyled;
      const homeRoster = teamAtHome ? roster : oppRoster;
      const awayRoster = teamAtHome ? oppRoster : roster;
      const gamesPerVenue = Math.ceil(PAIRED_GAMES / 2);
      for (let g = 0; g < gamesPerVenue; g++) {
        const result = simulateGame(home, away, homeRoster, awayRoster);
        const line = teamLine(result, team.id);
        marginSum += line.points - line.oppPoints;
      }
    }
  });
  return marginSum / (2 * Math.ceil(PAIRED_GAMES / 2));
}

function reportPairedFit<S extends string>(
  title: string,
  styles: S[],
  results: PairedRosterResult<S>[]
) {
  console.log(`\n=== ${title} ===`);
  console.log(
    `Rosters: ${results.length}; ${PAIRED_GAMES} games per roster per cell (both venues); ` +
      `value = mean margin per game`
  );
  console.log(
    `suggested     | rosters | ` +
      styles.map((s) => s.padStart(13)).join(' | ') +
      ` | best-other adv | beats-all`
  );

  const printRow = (label: string, group: PairedRosterResult<S>[]) => {
    if (!group.length) return;
    const meanOf = (style: S) => mean(group.map((r) => r.margin[style]));
    const bestOtherAdv = group.map((r) => {
      const others = styles.filter((s) => s !== r.suggested);
      const bestOther = Math.max(...others.map((s) => r.margin[s]));
      return r.margin[r.suggested] - bestOther;
    });
    const beatsAll = group.filter((_, i) => bestOtherAdv[i] > 0).length;
    console.log(
      `${label.padEnd(13)} | ${String(group.length).padStart(7)} | ` +
        styles.map((s) => meanOf(s).toFixed(2).padStart(13)).join(' | ') +
        ` | ${fmtDiff(mean(bestOtherAdv), sampleSd(bestOtherAdv) / Math.sqrt(group.length)).padStart(14)} | ` +
        `${((100 * beatsAll) / group.length).toFixed(0)}%`
    );
  };

  for (const s of styles) printRow(s, results.filter((r) => r.suggested === s));
  printRow('ALL', results);

  // Paired difference: suggested style margin minus each other style margin,
  // on the same roster. SE uses the roster as the unit of observation.
  console.log('\nPaired difference: suggested margin minus each other style, mean (SE over rosters)');
  console.log(
    'suggested     | rosters | ' +
      styles.map((s) => `vs ${s}`.padStart(17)).join(' | ')
  );
  const printDiffs = (label: string, group: PairedRosterResult<S>[]) => {
    if (!group.length) return;
    const cells = styles.map((s) => {
      if (s === label) return 'suggested'.padStart(17);
      const diffs = group
        .filter((r) => r.suggested !== s)
        .map((r) => r.margin[r.suggested] - r.margin[s]);
      const se = diffs.length > 1 ? sampleSd(diffs) / Math.sqrt(diffs.length) : 0;
      return fmtDiff(mean(diffs), se).padStart(17);
    });
    console.log(`${label.padEnd(13)} | ${String(group.length).padStart(7)} | ` + cells.join(' | '));
  };
  for (const s of styles) printDiffs(s, results.filter((r) => r.suggested === s));
  printDiffs('ALL', results);
}

function runPairedFitTest(
  leagues: LeagueData[],
  runOffense = true,
  runDefense = true
) {
  const offResults: PairedRosterResult<OffStyle>[] = [];
  const defResults: PairedRosterResult<DefStyle>[] = [];

  for (const league of leagues) {
    const rosterOf = (teamId: string) => league.rosters.get(teamId) ?? [];
    const ranked = [...league.teams].sort(
      (a, b) => (league.strength.get(b.id) ?? 0) - (league.strength.get(a.id) ?? 0)
    );
    for (let idx = 0; idx < ranked.length; idx++) {
      const team = ranked[idx];
      const opponent = ranked[(idx + Math.floor(ranked.length / 2)) % ranked.length];
      if (opponent.id === team.id) continue;
      const roster = rosterOf(team.id);
      const oppRoster = rosterOf(opponent.id);
      const fit = suggestedStrategy(profileForRoster(roster));
      const sugOff = fit.offStyle ?? 'pnr';
      const sugDef = fit.defStyle ?? 'drop';

      // Offense arm: defense fixed at the roster's suggested defense in every
      // cell; opponent stays on the fixed PnR / Drop reference.
      if (runOffense) {
        const offMargin = {} as Record<OffStyle, number>;
        for (const off of OFF_STYLES) {
          offMargin[off] = playCell(
            team,
            opponent,
            roster,
            oppRoster,
            strategyForStyles(off, sugDef),
            strategyForStyles('pnr', 'drop')
          );
        }
        offResults.push({ suggested: sugOff, margin: offMargin });
      }

      // Defense arm: offense fixed at the roster's suggested offense in every
      // cell; opponent stays on the fixed PnR / Drop reference.
      if (runDefense) {
        const defMargin = {} as Record<DefStyle, number>;
        for (const def of DEF_STYLES) {
          defMargin[def] = playCell(
            team,
            opponent,
            roster,
            oppRoster,
            strategyForStyles(sugOff, def),
            strategyForStyles('pnr', 'drop')
          );
        }
        defResults.push({ suggested: sugDef, margin: defMargin });
      }
    }
  }

  if (runOffense) {
    reportPairedFit(
      'Paired fit test — offense (defense fixed at suggested, opponent PnR / Drop)',
      OFF_STYLES,
      offResults
    );
  }
  if (runDefense) {
    reportPairedFit(
      'Paired fit test — defense (offense fixed at suggested, opponent PnR / Drop)',
      DEF_STYLES,
      defResults
    );
  }
}

function main() {
  const flags = new Set(process.argv.slice(2));
  const onlyOffense = flags.has('--paired-offense');
  const onlyDefense = flags.has('--paired-defense');
  const onlyPaired = onlyOffense || onlyDefense || flags.has('--paired-only');
  const leagues = LEAGUE_SEEDS.map(loadLeague);
  console.log(
    `League seeds: ${LEAGUE_SEEDS.join(', ')} | scenario seeds start ${scenarioSeed} | ` +
      `roster strength = top-8 average OVR`
  );

  if (onlyPaired) {
    runPairedFitTest(
      leagues.slice(0, PACE_LEAGUES),
      !onlyDefense,
      !onlyOffense
    );
    return;
  }

  const pairs = leagues.flatMap(nearEqualPairs);
  const gaps = pairs.map((p) => p.gap);
  console.log(
    `Near-equal pairs: ${pairs.length} (mean top-8 OVR gap ${(gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length)).toFixed(2)}, ` +
      `max ${Math.max(...gaps).toFixed(2)})`
  );

  runCounterTest(
    'Counter check: Heliocentric vs Blitz / Trap',
    pairs,
    ['heliocentric', 'pnr'],
    ['drop', 'blitz'],
    'drop'
  );
  runCounterTest(
    'Counter check: Motion vs Switch Everything',
    pairs,
    ['motion', 'pnr'],
    ['drop', 'switch'],
    'drop'
  );
  runOffenseReview(leagues.slice(0, PACE_LEAGUES));
  runDefenseReview(leagues.slice(0, PACE_LEAGUES));
  runPairedFitTest(leagues.slice(0, PACE_LEAGUES));
}

main();
