/**
 * Deep diagnostics for the game engine (scripts/analyzeEngine.ts).
 *
 * Holds the roster and opponent fixed and steps through the four named
 * offenses (defense fixed at Drop) and the four named defenses (offense fixed
 * at PnR), both venues. Prints points, shooting, turnovers, fouls and
 * rebounds for the team under test, so scheme balance can be tuned from
 * box-score rates instead of margins alone.
 *
 * Run: npx tsx scripts/analyzeEngine.ts [--seed=20261218]
 */
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { simulateGame } from '../src/engine/simulateGame';
import {
  DefStyle,
  OffStyle,
  strategyForStyles,
} from '../src/engine/teamStyle';
import { Player, Team } from '../src/engine/types';
import { withSeededRandom } from './seededRandom';

const GAMES_PER_VENUE = 40;
const seedArg = process.argv.find((arg: string) => arg.startsWith('--seed='));
const LEAGUE_SEED = seedArg ? Number(seedArg.slice('--seed='.length)) : 20261218;
if (!Number.isInteger(LEAGUE_SEED)) throw new Error(`Invalid --seed value: ${seedArg}`);
let scenarioSeed = LEAGUE_SEED + 3; // default league seed keeps 20261221

const OFF_STYLES: OffStyle[] = ['pace-space', 'motion', 'pnr', 'heliocentric'];
const DEF_STYLES: DefStyle[] = ['switch', 'drop', 'blitz', 'zone'];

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

interface Totals {
  games: number;
  points: number;
  oppPoints: number;
  possessions: number;
  fga: number;
  fgm: number;
  threePa: number;
  threePm: number;
  fta: number;
  turnovers: number;
  oppTurnovers: number;
  offRebounds: number;
  oppOffRebounds: number;
  fouls: number;
  oppFouls: number;
  oppFga: number;
  oppFgm: number;
  oppThreePa: number;
  oppThreePm: number;
  oppFta: number;
}

const emptyTotals = (): Totals => ({
  games: 0, points: 0, oppPoints: 0, possessions: 0,
  fga: 0, fgm: 0, threePa: 0, threePm: 0, fta: 0,
  turnovers: 0, oppTurnovers: 0, offRebounds: 0, oppOffRebounds: 0,
  fouls: 0, oppFouls: 0,
  oppFga: 0, oppFgm: 0, oppThreePa: 0, oppThreePm: 0, oppFta: 0,
});

function accumulate(
  totals: Totals,
  teamId: string,
  oppId: string,
  result: ReturnType<typeof simulateGame>
) {
  totals.games++;
  const isHome = result.homeTeamId === teamId;
  const points = isHome ? result.homeScore : result.awayScore;
  const oppPoints = isHome ? result.awayScore : result.homeScore;
  totals.points += points;
  totals.oppPoints += oppPoints;
  totals.possessions += result.possessions / 2;
  for (const box of Object.values(result.boxScores)) {
    if (box.teamId === teamId) {
      totals.fga += box.fgAttempted;
      totals.fgm += box.fgMade;
      totals.threePa += box.threePtAttempted;
      totals.threePm += box.threePtMade;
      totals.fta += box.ftAttempted;
      totals.turnovers += box.turnovers;
      totals.offRebounds += box.offensiveRebounds;
      totals.fouls += box.fouls ?? 0;
    } else if (box.teamId === oppId) {
      totals.oppTurnovers += box.turnovers;
      totals.oppOffRebounds += box.offensiveRebounds;
      totals.oppFouls += box.fouls ?? 0;
      totals.oppFga += box.fgAttempted;
      totals.oppFgm += box.fgMade;
      totals.oppThreePa += box.threePtAttempted;
      totals.oppThreePm += box.threePtMade;
      totals.oppFta += box.ftAttempted;
    }
  }
}

function printTable(
  title: string,
  styles: string[],
  totalsByStyle: Map<string, Totals>
) {
  console.log(`\n=== ${title} ===`);
  console.log(
    'style         | poss/g | pts/g | opp/g | margin | pts/poss | opp/poss | 3PA%  | 3P%   | 2P%   | o3PA% | o3P%  | o2P%  | FTA/g | TOV/g | oTOV/g | OReb/g | oOReb/g | PF/g'
  );
  for (const style of styles) {
    const t = totalsByStyle.get(style)!;
    const n = Math.max(1, t.games);
    const twoPa = t.fga - t.threePa;
    const twoPm = t.fgm - t.threePm;
    const oppTwoPa = t.oppFga - t.oppThreePa;
    const oppTwoPm = t.oppFgm - t.oppThreePm;
    const pct = (a: number, b: number) => (b > 0 ? ((100 * a) / b).toFixed(1) : '  -  ');
    console.log(
      `${style.padEnd(13)} | ${(t.possessions / n).toFixed(1).padStart(6)} | ` +
        `${(t.points / n).toFixed(1).padStart(5)} | ${(t.oppPoints / n).toFixed(1).padStart(5)} | ` +
        `${((t.points - t.oppPoints) / n).toFixed(2).padStart(6)} | ` +
        `${(t.points / Math.max(1, t.possessions)).toFixed(3).padStart(8)} | ` +
        `${(t.oppPoints / Math.max(1, t.possessions)).toFixed(3).padStart(8)} | ` +
        `${pct(t.threePa, t.fga).padStart(5)} | ${pct(t.threePm, t.threePa).padStart(5)} | ` +
        `${pct(twoPm, twoPa).padStart(5)} | ${pct(t.oppThreePa, t.oppFga).padStart(5)} | ` +
        `${pct(t.oppThreePm, t.oppThreePa).padStart(5)} | ${pct(oppTwoPm, oppTwoPa).padStart(5)} | ` +
        `${(t.fta / n).toFixed(1).padStart(5)} | ` +
        `${(t.turnovers / n).toFixed(1).padStart(5)} | ${(t.oppTurnovers / n).toFixed(1).padStart(6)} | ` +
        `${(t.offRebounds / n).toFixed(1).padStart(6)} | ${(t.oppOffRebounds / n).toFixed(1).padStart(7)} | ` +
        `${(t.fouls / n).toFixed(1).padStart(4)}`
    );
  }
}

function main() {
  const league = loadLeague(LEAGUE_SEED);
  const rosterOf = (teamId: string) => league.rosters.get(teamId) ?? [];
  const ranked = [...league.teams].sort(
    (a, b) => (league.strength.get(b.id) ?? 0) - (league.strength.get(a.id) ?? 0)
  );

  const offTotals = new Map<string, Totals>();
  for (const off of OFF_STYLES) offTotals.set(off, emptyTotals());
  const defTotals = new Map<string, Totals>();
  for (const def of DEF_STYLES) defTotals.set(def, emptyTotals());

  let rostersPlayed = 0;
  for (let idx = 0; idx < ranked.length; idx++) {
    const team = ranked[idx];
    const opponent = ranked[(idx + Math.floor(ranked.length / 2)) % ranked.length];
    if (opponent.id === team.id) continue;
    const roster = rosterOf(team.id);
    const oppRoster = rosterOf(opponent.id);
    rostersPlayed++;

    // Offense arm: defense fixed at Drop, opponent PnR / Drop.
    for (const off of OFF_STYLES) {
      const totals = offTotals.get(off)!;
      const teamStyled: Team = { ...team, strategy: strategyForStyles(off, 'drop') };
      const oppStyled: Team = { ...opponent, strategy: strategyForStyles('pnr', 'drop') };
      withSeededRandom(scenarioSeed++, () => {
        for (const teamAtHome of [true, false]) {
          const home = teamAtHome ? teamStyled : oppStyled;
          const away = teamAtHome ? oppStyled : teamStyled;
          const homeRoster = teamAtHome ? roster : oppRoster;
          const awayRoster = teamAtHome ? oppRoster : roster;
          for (let g = 0; g < GAMES_PER_VENUE; g++) {
            const result = simulateGame(home, away, homeRoster, awayRoster);
            accumulate(totals, team.id, opponent.id, result);
          }
        }
      });
    }

    // Defense arm: offense fixed at PnR, opponent PnR / Drop.
    for (const def of DEF_STYLES) {
      const totals = defTotals.get(def)!;
      const teamStyled: Team = { ...team, strategy: strategyForStyles('pnr', def) };
      const oppStyled: Team = { ...opponent, strategy: strategyForStyles('pnr', 'drop') };
      withSeededRandom(scenarioSeed++, () => {
        for (const teamAtHome of [true, false]) {
          const home = teamAtHome ? teamStyled : oppStyled;
          const away = teamAtHome ? oppStyled : teamStyled;
          const homeRoster = teamAtHome ? roster : oppRoster;
          const awayRoster = teamAtHome ? oppRoster : roster;
          for (let g = 0; g < GAMES_PER_VENUE; g++) {
            const result = simulateGame(home, away, homeRoster, awayRoster);
            accumulate(totals, team.id, opponent.id, result);
          }
        }
      });
    }
  }

  console.log(
    `League seed ${LEAGUE_SEED} | rosters ${rostersPlayed} | ${GAMES_PER_VENUE} games per venue per cell | ` +
      `opponent = team half a league away`
  );
  printTable('Named offenses (defense fixed Drop, opponent PnR / Drop)', OFF_STYLES, offTotals);
  printTable('Named defenses (offense fixed PnR, opponent PnR / Drop)', DEF_STYLES, defTotals);
}

main();
