/**
 * Analyzes whether TeamStrategy (pace / threePointRate / defensiveScheme)
 * measurably changes simulated game outcomes.
 *
 * Run: npx tsx scripts/analyzeStrategy.ts
 */
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { simulateGame } from '../src/engine/simulateGame';
import { strategyForStyles, OffStyle } from '../src/engine/teamStyle';
import { Player, Team, TeamStrategy } from '../src/engine/types';
import { withSeededRandom } from './seededRandom';

const GAMES = 400;
const GENERATION_SEED = 20261218;
let scenarioSeed = 20261219;

const gen = withSeededRandom(GENERATION_SEED, () => generateBellCurveLeague(30, 15, 50));
const rosterOf = (teamId: string): Player[] =>
  gen.players.filter((p) => p.teamId === teamId);

const avgOvr = (players: Player[]) =>
  players.reduce((s, p) => s + p.ratings.overall, 0) / Math.max(1, players.length);

// Strongest vs weakest team by roster strength for the win-rate test
const ranked = [...gen.teams].sort(
  (a, b) => avgOvr(rosterOf(b.id)) - avgOvr(rosterOf(a.id))
);
const strong = ranked[0];
const weak = ranked[ranked.length - 1];
const midA = ranked[10];
const midB = ranked[19];

const strat = (pace: number, three: number, scheme: number): TeamStrategy => ({
  pace,
  threePointRate: three,
  defensiveScheme: scheme,
});
const withStrategy = (team: Team, s: TeamStrategy): Team => ({
  ...team,
  strategy: s,
});

interface Agg {
  games: number;
  possessions: number;
  homePts: number;
  awayPts: number;
  homeWins: number;
  ot: number;
  // per-team rate stats
  home3pa: number;
  homeFga: number;
  away3pa: number;
  awayFga: number;
  homeTov: number;
  awayTov: number;
  homeSteals: number;
  awaySteals: number;
  blowouts: number;
  closeGames: number;
  marginTotal: number;
}

const agg: Agg = {
  games: 0, possessions: 0, homePts: 0, awayPts: 0, homeWins: 0, ot: 0,
  home3pa: 0, homeFga: 0, away3pa: 0, awayFga: 0,
  homeTov: 0, awayTov: 0, homeSteals: 0, awaySteals: 0,
  blowouts: 0, closeGames: 0, marginTotal: 0,
};

function run(label: string, home: Team, away: Team, homeRoster: Player[], awayRoster: Player[]) {
  agg.games = 0; agg.possessions = 0; agg.homePts = 0; agg.awayPts = 0;
  agg.homeWins = 0; agg.ot = 0;
  agg.home3pa = 0; agg.homeFga = 0; agg.away3pa = 0; agg.awayFga = 0;
  agg.homeTov = 0; agg.awayTov = 0; agg.homeSteals = 0; agg.awaySteals = 0;
  agg.blowouts = 0; agg.closeGames = 0; agg.marginTotal = 0;

  const seed = scenarioSeed++;
  withSeededRandom(seed, () => {
    for (let i = 0; i < GAMES; i++) {
      const r = simulateGame(home, away, homeRoster, awayRoster);
      agg.games++;
      agg.possessions += r.possessions;
      agg.homePts += r.homeScore;
      agg.awayPts += r.awayScore;
      agg.ot += r.overtimes ?? 0;
      const margin = Math.abs(r.homeScore - r.awayScore);
      agg.marginTotal += margin;
      if (margin >= 20) agg.blowouts++;
      if (margin <= 5) agg.closeGames++;
      if (r.homeScore > r.awayScore) agg.homeWins++;
      for (const b of Object.values(r.boxScores)) {
        if (b.teamId === home.id) {
          agg.home3pa += b.threePtAttempted; agg.homeFga += b.fgAttempted;
          agg.homeTov += b.turnovers; agg.homeSteals += b.steals;
        } else {
          agg.away3pa += b.threePtAttempted; agg.awayFga += b.fgAttempted;
          agg.awayTov += b.turnovers; agg.awaySteals += b.steals;
        }
      }
    }
  });

  const n = agg.games;
  const pct = (x: number, d = 1) => (x / n).toFixed(d);
  const share = (a: number, b: number) => ((a / Math.max(1, a + b)) * 100).toFixed(1);
  console.log(
    `${label.padEnd(34)} poss=${pct(agg.possessions, 0).padStart(4)}  ` +
    `pts=${pct(agg.homePts)}/${pct(agg.awayPts)}  ` +
    `3PA% H=${share(agg.home3pa, agg.homeFga)} A=${share(agg.away3pa, agg.awayFga)}  ` +
    `TOV H=${pct(agg.homeTov, 2)} A=${pct(agg.awayTov, 2)}  ` +
    `STL H=${pct(agg.homeSteals, 2)} A=${pct(agg.awaySteals, 2)}  ` +
    `OT=${pct(agg.ot, 2)}  meanMargin=${(agg.marginTotal / n).toFixed(1)}  ` +
    `blowout%=${((agg.blowouts / n) * 100).toFixed(1)}  close%=${((agg.closeGames / n) * 100).toFixed(1)}  ` +
    `homeWin%=${((agg.homeWins / n) * 100).toFixed(1)}`
  );
}

const BAL = strat(50, 50, 50);
const midHome = midA;
const midAway = midB;
const hR = rosterOf(midA.id);
const aR = rosterOf(midB.id);
const sR = rosterOf(strong.id);
const wR = rosterOf(weak.id);

console.log(`League seed=${GENERATION_SEED}; scenario seeds start=${scenarioSeed} | Strong=${strong.abbreviation} Weak=${weak.abbreviation} | ${GAMES} sims/scenario\n`);

// --- Pace ---
run('pace: both 50 (baseline)', withStrategy(midHome, BAL), withStrategy(midAway, BAL), hR, aR);
run('pace: home 75 / away 25', withStrategy(midHome, strat(75, 50, 50)), withStrategy(midAway, strat(25, 50, 50)), hR, aR);
run('pace: both 75 (all fast)', withStrategy(midHome, strat(75, 50, 50)), withStrategy(midAway, strat(75, 50, 50)), hR, aR);
run('pace: both 25 (all slow)', withStrategy(midHome, strat(25, 50, 50)), withStrategy(midAway, strat(25, 50, 50)), hR, aR);

// --- Three-point rate ---
run('3pt: both 50 (baseline)', withStrategy(midHome, BAL), withStrategy(midAway, BAL), hR, aR);
run('3pt: home 75 / away 25', withStrategy(midHome, strat(50, 75, 50)), withStrategy(midAway, strat(50, 25, 50)), hR, aR);
run('3pt: both 75 (all perimeter)', withStrategy(midHome, strat(50, 75, 50)), withStrategy(midAway, strat(50, 75, 50)), hR, aR);
run('3pt: both 25 (all inside)', withStrategy(midHome, strat(50, 25, 50)), withStrategy(midAway, strat(50, 25, 50)), hR, aR);

// --- Defensive scheme (25=paint, 75=perimeter) ---
run('def: both 50 (baseline)', withStrategy(midHome, BAL), withStrategy(midAway, BAL), hR, aR);
run('def: home 75 / away 25', withStrategy(midHome, strat(50, 50, 75)), withStrategy(midAway, strat(50, 50, 25)), hR, aR);
run('def: both 75 (all pressure)', withStrategy(midHome, strat(50, 50, 75)), withStrategy(midAway, strat(50, 50, 75)), hR, aR);
run('def: both 25 (all pack)', withStrategy(midHome, strat(50, 50, 25)), withStrategy(midAway, strat(50, 50, 25)), hR, aR);

// --- Win-rate impact: strong home vs weak away ---
console.log(`\nWin-rate test: ${strong.abbreviation} (home) vs ${weak.abbreviation} (away)`);
run('WR: both balanced', withStrategy(strong, BAL), withStrategy(weak, BAL), sR, wR);
run('WR: strong slow+pack D', withStrategy(strong, strat(25, 25, 75)), withStrategy(weak, strat(75, 75, 25)), sR, wR);
run('WR: strong fast+pressure', withStrategy(strong, strat(75, 75, 75)), withStrategy(weak, strat(25, 25, 25)), sR, wR);
run('WR: strong inside+pack', withStrategy(strong, strat(25, 25, 25)), withStrategy(weak, strat(75, 75, 75)), sR, wR);

// Explicit named-style counter checks. These styles have matchup-specific
// modifiers that numeric dials alone cannot represent.
const named = (off: OffStyle, def: 'switch' | 'drop' | 'blitz' | 'zone') =>
  strategyForStyles(off, def);
const switchTeam = withStrategy(midHome, named('pnr', 'switch'));
const motionTeam = withStrategy(midAway, named('motion', 'drop'));
const motionControlTeam = withStrategy(midHome, named('pnr', 'drop'));
run('control: motion vs drop D', motionControlTeam, motionTeam, hR, aR);
run('control: motion vs drop D (venue reverse)', motionTeam, motionControlTeam, aR, hR);
run('counter: motion offense vs switch D', switchTeam, motionTeam, hR, aR);
run('counter: motion vs switch (venue reverse)', motionTeam, switchTeam, aR, hR);

const blitzTeam = withStrategy(midHome, named('pnr', 'blitz'));
const heliocentricTeam = withStrategy(midAway, named('heliocentric', 'drop'));
const heliocentricControlTeam = withStrategy(midHome, named('pnr', 'drop'));
run('control: heliocentric vs drop D', heliocentricControlTeam, heliocentricTeam, hR, aR);
run('control: heliocentric vs drop D (venue reverse)', heliocentricTeam, heliocentricControlTeam, aR, hR);
run('counter: heliocentric offense vs blitz D', blitzTeam, heliocentricTeam, hR, aR);
run('counter: heliocentric vs blitz (venue reverse)', heliocentricTeam, blitzTeam, aR, hR);
