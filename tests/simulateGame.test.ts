/// <reference types="node" />
import { isTeamInPenalty } from '../src/engine/simulateGame';
/**
 * Invariant tests for the possession game sim (src/engine/simulateGame.ts).
 * The sim is tuned often, so these tests check structural rules only:
 *  - box-score points sum to the team scores; lines are internally coherent
 *  - player minutes total 480 in regulation (+ about 50 per overtime)
 *  - every box-score player is on the correct roster; inputs are not mutated
 *  - the same seed gives an identical result
 *  - fatigue stays in bounds; injury events reference real players
 *  - play-by-play is non-empty and carries the quarter markers
 *  - every named offense/defense style produces a complete game
 *  - a roster under five players forfeits in schedule.ts
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  HOME_COURT_EDGE_MAX,
  homeCourtEdgeFor,
  setGlobalSimDiagnostics,
  simulateGame,
  type GameSimulationResult,
} from '../src/engine/simulateGame';
import { PLAY_TYPES } from '../src/engine/simulation/playTypes';
import { MIN_PLAYABLE_ROSTER, simulateCurrentGameDay } from '../src/engine/schedule';
import type {
  DefensiveSchemeStyle,
  OffensiveSchemeStyle,
  Player,
  Position,
  ScheduledGame,
  Team,
} from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam, withSeededRandom } from './helpers';

const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];

interface RosterOpts {
  size?: number;
  baseOvr?: number;
  durability?: number;
  fatigue?: number;
}

function buildRoster(teamId: string, opts: RosterOpts = {}): Player[] {
  const size = opts.size ?? 8;
  const base = opts.baseOvr ?? 75;
  const out: Player[] = [];
  for (let i = 0; i < size; i++) {
    const minutes = i < 5 ? 36 - i * 2 : Math.max(4, 18 - (i - 5) * 3);
    const p = makePlayer({
      id: `${teamId.toLowerCase()}-p${i + 1}`,
      teamId,
      pos: POSITIONS[i % POSITIONS.length],
      ovr: base + ((i % 3) - 1) * 4 - (i >= 5 ? 3 : 0),
      age: 24 + (i % 5),
      durability: opts.durability ?? 70,
      jersey: i + 1,
    });
    out.push({ ...p, rotationMinutes: minutes, fatigue: opts.fatigue ?? 0 });
  }
  return out;
}

function startingFive(roster: Player[]): string[] {
  return [...roster]
    .sort((a, b) => b.rotationMinutes - a.rotationMinutes)
    .slice(0, 5)
    .map((p) => p.id);
}

interface Matchup {
  homeTeam: Team;
  awayTeam: Team;
  homeRoster: Player[];
  awayRoster: Player[];
}

function makeMatchup(homeOpts: RosterOpts = {}, awayOpts: RosterOpts = {}): Matchup {
  const homeTeam = makeTeam('HOM', { city: 'Home', name: 'Town' });
  const awayTeam = makeTeam('AWY', { city: 'Away', name: 'Town' });
  const homeRoster = buildRoster('HOM', homeOpts);
  const awayRoster = buildRoster('AWY', awayOpts);
  homeTeam.startingLineupIds = startingFive(homeRoster);
  awayTeam.startingLineupIds = startingFive(awayRoster);
  return { homeTeam, awayTeam, homeRoster, awayRoster };
}

/** Checks every structural rule on one game result. */
function checkGame(
  sim: GameSimulationResult,
  m: Matchup
): { homeMinutes: number; awayMinutes: number } {
  assert.equal(sim.homeTeamId, m.homeTeam.id);
  assert.equal(sim.awayTeamId, m.awayTeam.id);
  assert.ok(sim.homeScore > 0 && sim.awayScore > 0, `scores ${sim.homeScore}-${sim.awayScore}`);
  assert.notEqual(sim.homeScore, sim.awayScore, 'a finished game cannot be tied');
  assert.ok(sim.possessions > 0);

  const all = [...m.homeRoster, ...m.awayRoster];
  const rosterIds = new Set(all.map((p) => p.id));
  assert.deepEqual(
    Object.keys(sim.boxScores).sort(),
    [...rosterIds].sort(),
    'one box-score line per rostered player'
  );

  let homePoints = 0;
  let awayPoints = 0;
  let homeMinutes = 0;
  let awayMinutes = 0;

  for (const box of Object.values(sim.boxScores)) {
    const p = all.find((x) => x.id === box.playerId);
    assert.ok(p, `box-score player ${box.playerId} is on a roster`);
    assert.equal(box.teamId, p.teamId, `${box.playerId} team`);

    const numbers = [
      box.minutes,
      box.points,
      box.rebounds,
      box.offensiveRebounds,
      box.defensiveRebounds,
      box.assists,
      box.steals,
      box.blocks,
      box.turnovers,
      box.fgMade,
      box.fgAttempted,
      box.threePtMade,
      box.threePtAttempted,
      box.ftMade,
      box.ftAttempted,
      box.fouls ?? 0,
      box.fatigueEnd,
    ];
    for (const n of numbers) {
      assert.ok(Number.isFinite(n) && n >= 0, `${box.playerId}: bad stat value ${n}`);
    }
    assert.ok(box.fgMade <= box.fgAttempted, `${box.playerId}: FG made > attempts`);
    assert.ok(box.threePtAttempted <= box.fgAttempted, `${box.playerId}: 3PA > FGA`);
    assert.ok(box.threePtMade <= box.threePtAttempted, `${box.playerId}: 3PM > 3PA`);
    assert.ok(box.threePtMade <= box.fgMade, `${box.playerId}: 3PM > FGM`);
    assert.ok(box.ftMade <= box.ftAttempted, `${box.playerId}: FTM > FTA`);
    assert.equal(
      box.rebounds,
      box.offensiveRebounds + box.defensiveRebounds,
      `${box.playerId}: rebounds split`
    );
    // points = 2 per two, 3 per three, 1 per free throw
    assert.equal(
      box.points,
      2 * (box.fgMade - box.threePtMade) + 3 * box.threePtMade + box.ftMade,
      `${box.playerId}: points match shooting line`
    );
    assert.ok(box.fatigueEnd <= 100, `${box.playerId}: fatigue over 100`);

    if (box.teamId === m.homeTeam.id) {
      homePoints += box.points;
      homeMinutes += box.minutes;
    } else {
      awayPoints += box.points;
      awayMinutes += box.minutes;
    }
  }

  assert.equal(homePoints, sim.homeScore, 'home box-score points sum to the team score');
  assert.equal(awayPoints, sim.awayScore, 'away box-score points sum to the team score');

  // Quarter scores cover every period and add up to the final score.
  assert.ok(sim.quarterScores, 'quarter scores are recorded');
  assert.equal(sim.quarterScores.home.length, 4 + (sim.overtimes ?? 0), 'quarter slots');
  assert.equal(sim.quarterScores.away.length, 4 + (sim.overtimes ?? 0), 'quarter slots');
  assert.equal(
    sim.quarterScores.home.reduce((a, b) => a + b, 0),
    sim.homeScore,
    'home quarter scores sum to the final score'
  );
  assert.equal(
    sim.quarterScores.away.reduce((a, b) => a + b, 0),
    sim.awayScore,
    'away quarter scores sum to the final score'
  );
  let homePlusMinus = 0;
  let awayPlusMinus = 0;
  for (const box of Object.values(sim.boxScores)) {
    assert.equal(typeof box.isStarter, 'boolean', `${box.playerId}: starter flag`);
    assert.ok(Number.isFinite(box.plusMinus), `${box.playerId}: plus-minus recorded`);
    if (box.teamId === m.homeTeam.id) homePlusMinus += box.plusMinus ?? 0;
    else awayPlusMinus += box.plusMinus ?? 0;
  }
  // Five players are on the court for each team at every score, so each
  // team's plus-minus sums to 5 x its point differential (the last-second
  // overtime free throw credits one shooter only, so skip the overtime cap).
  if ((sim.overtimes ?? 0) < 8) {
    const diff = sim.homeScore - sim.awayScore;
    assert.equal(homePlusMinus, 5 * diff, 'home plus-minus matches the score margin');
    assert.equal(awayPlusMinus, -5 * diff, 'away plus-minus matches the score margin');
  }
  // The five starters get the starter flag on each side.
  for (const team of [m.homeTeam, m.awayTeam]) {
    const starters = Object.values(sim.boxScores).filter(
      (b) => b.teamId === team.id && b.isStarter
    );
    assert.equal(starters.length, 5, `${team.id}: five starters flagged`);
  }

  // 48 minutes x 5 players = 240 player-minutes per team (480 both sides);
  // each 5-minute overtime adds 25 per team (50 both sides). Small rounding slack.
  const ot = sim.overtimes ?? 0;
  const totalMinutes = homeMinutes + awayMinutes;
  const expectedMinutes = 480 + ot * 50;
  const slack = ot > 0 ? 6 * ot : 1.5;
  assert.ok(
    Math.abs(totalMinutes - expectedMinutes) <= slack,
    `total minutes ${totalMinutes.toFixed(1)} vs expected ${expectedMinutes} (OT ${ot})`
  );
  assert.ok(homeMinutes > 0 && awayMinutes > 0, 'both teams log minutes');

  assert.ok(sim.playByPlay.length > 0, 'play-by-play is not empty');
  for (const line of sim.playByPlay) {
    assert.equal(typeof line, 'string');
    assert.ok(line.length > 0, 'no empty play-by-play lines');
  }
  for (const label of ['2nd Quarter', '3rd Quarter', '4th Quarter']) {
    assert.ok(
      sim.playByPlay.some((line) => line.includes(label)),
      `play-by-play has the ${label} marker`
    );
  }

  return { homeMinutes, awayMinutes };
}

test('box-score totals match the team scores and every line is coherent', () => {
  for (const seed of [1, 2, 3, 2026]) {
    const m = makeMatchup({ baseOvr: 78 }, { baseOvr: 72 });
    const sim = withSeededRandom(seed, () =>
      simulateGame(m.homeTeam, m.awayTeam, m.homeRoster, m.awayRoster)
    );
    checkGame(sim, m);
  }
});

test('a five-player roster still completes a game', () => {
  const m = makeMatchup({ size: 5 }, { size: 5 });
  const sim = withSeededRandom(5, () =>
    simulateGame(m.homeTeam, m.awayTeam, m.homeRoster, m.awayRoster)
  );
  checkGame(sim, m);
});

test('totalPossessions sets the pace target and the sim does not mutate its inputs', () => {
  const m = makeMatchup();
  const before = JSON.stringify({ m });
  const sim = withSeededRandom(9, () =>
    simulateGame(m.homeTeam, m.awayTeam, m.homeRoster, m.awayRoster, 180, undefined, false)
  );
  checkGame(sim, m);
  // The real clock varies possession length (4–24 s), so the total lands near
  // the target instead of matching it exactly.
  assert.ok(
    sim.possessions >= 140 && sim.possessions <= 230,
    `possessions ${sim.possessions} near 180`
  );
  assert.equal(JSON.stringify({ m }), before, 'simulateGame leaves teams and players untouched');
});

test('the same seed gives an identical result; another seed differs', () => {
  const run = (seed: number) => {
    const m = makeMatchup();
    return withSeededRandom(seed, () =>
      simulateGame(m.homeTeam, m.awayTeam, m.homeRoster, m.awayRoster)
    );
  };
  assert.deepEqual(run(11), run(11));
  assert.notDeepEqual(run(11), run(12));
});

test('fatigue starts from the player value, rises for heavy minutes and stays in bounds', () => {
  const m = makeMatchup({ fatigue: 15 }, { fatigue: 15 });
  const sim = withSeededRandom(21, () =>
    simulateGame(m.homeTeam, m.awayTeam, m.homeRoster, m.awayRoster)
  );
  const boxes = Object.values(sim.boxScores);
  assert.ok(boxes.every((b) => b.fatigueEnd >= 0 && b.fatigueEnd <= 100));
  const heavy = boxes.filter((b) => b.minutes >= 20);
  assert.ok(heavy.length >= 4, 'several players log 20+ minutes');
  assert.ok(
    heavy.some((b) => b.fatigueEnd > 15),
    'at least one heavy-minute player ends more tired than he started'
  );
  assert.ok(
    heavy.some((b) => b.minutes >= 30),
    'starters carry a heavy minute load'
  );
  // Input players keep their pre-game fatigue value.
  const all = [...m.homeRoster, ...m.awayRoster];
  assert.ok(all.every((p) => p.fatigue === 15));
});

test('missing player fatigue defaults to zero and keeps the rotation intact', () => {
  const m = makeMatchup();
  const strip = (p: Player): Player => {
    const copy: Partial<Player> = { ...p };
    delete copy.fatigue;
    return copy as Player;
  };
  m.homeRoster = m.homeRoster.map(strip);
  m.awayRoster = m.awayRoster.map(strip);
  const sim = withSeededRandom(7, () =>
    simulateGame(m.homeTeam, m.awayTeam, m.homeRoster, m.awayRoster)
  );
  checkGame(sim, m);
  const starterMinutes = m.homeRoster
    .filter((p) => p.rotationMinutes >= 30)
    .map((p) => sim.boxScores[p.id].minutes);
  assert.ok(
    starterMinutes.every((min) => min > 0),
    'rotation starters play when fatigue is missing'
  );
});

const OFF_STYLES: OffensiveSchemeStyle[] = ['pace-space', 'motion', 'pnr', 'heliocentric'];
const DEF_STYLES: DefensiveSchemeStyle[] = ['switch', 'drop', 'blitz', 'zone'];

test('every named offense and defense style produces a complete, coherent game', () => {
  for (const offStyle of OFF_STYLES) {
    for (const defStyle of DEF_STYLES) {
      const m = makeMatchup();
      m.homeTeam = {
        ...m.homeTeam,
        strategy: { pace: 65, threePointRate: 60, defensiveScheme: 55, offStyle, defStyle },
      };
      m.awayTeam = {
        ...m.awayTeam,
        strategy: {
          pace: 50,
          threePointRate: 50,
          defensiveScheme: 50,
          offStyle: 'motion',
          defStyle: 'drop',
        },
      };
      const sim = withSeededRandom(100 + OFF_STYLES.indexOf(offStyle) * 10 + DEF_STYLES.indexOf(defStyle), () =>
        simulateGame(m.homeTeam, m.awayTeam, m.homeRoster, m.awayRoster)
      );
      checkGame(sim, m);
    }
  }
});

test('injury events reference roster players and carry a positive days-out value', () => {
  let found: { sim: GameSimulationResult; m: Matchup } | null = null;
  for (let seed = 1; seed <= 50 && !found; seed++) {
    const m = makeMatchup({ size: 15, durability: 0 }, { size: 15, durability: 0 });
    const sim = withSeededRandom(seed, () =>
      simulateGame(m.homeTeam, m.awayTeam, m.homeRoster, m.awayRoster)
    );
    checkGame(sim, m);
    for (const inj of sim.injuries ?? []) {
      const rosterIds = new Set([...m.homeRoster, ...m.awayRoster].map((p) => p.id));
      assert.ok(rosterIds.has(inj.playerId), `injury for unknown player ${inj.playerId}`);
      assert.ok(inj.daysRemaining > 0, 'injury has a positive days-out value');
      assert.ok(inj.description.length > 0, 'injury has a description');
      const box = sim.boxScores[inj.playerId];
      assert.ok(box, 'injured player has a box-score line');
      assert.ok(box.minutes > 0, 'only players who logged minutes can be injured');
    }
    if ((sim.injuries ?? []).length > 0) found = { sim, m };
  }
  assert.ok(found, 'injuries occur within 50 low-durability seeded games');
  // The injury is also announced in the play-by-play.
  const p = found.m.homeRoster.concat(found.m.awayRoster).find((x) => x.id === found!.sim.injuries![0].playerId);
  assert.ok(p);
  assert.ok(
    found.sim.playByPlay.some((line) => line.includes(`${p.firstName} ${p.lastName}`)),
    'injury line names the player'
  );
});

test('injured rotation players are replaced by healthy bench players and team minutes stay at 240', () => {
  const rotation = [36, 34, 32, 30, 28, 22, 18, 14, 12, 10, 4, 0];
  const build = (teamId: string, injured: Set<string>): Player[] =>
    rotation.map((minutes, i) => {
      const p = makePlayer({
        id: `${teamId.toLowerCase()}-p${i + 1}`,
        teamId,
        pos: POSITIONS[i % POSITIONS.length],
        ovr: 82 - i,
        age: 25,
        durability: 80,
        jersey: i + 1,
      });
      return {
        ...p,
        rotationMinutes: minutes,
        injury: injured.has(p.id)
          ? { description: 'Ankle Sprain', daysRemaining: 5 }
          : null,
      };
    });

  for (const injured of [['hom-p1'], ['hom-p1', 'hom-p2', 'hom-p3', 'hom-p4']]) {
    const idSet = new Set(injured);
    let benchMinutes = 0;
    let starReplacementMinutes = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const homeTeam = makeTeam('HOM', { city: 'Home', name: 'Town' });
      const awayTeam = makeTeam('AWY', { city: 'Away', name: 'Town' });
      const homeRoster = build('HOM', idSet);
      const awayRoster = build('AWY', new Set());
      const healthyHome = [...homeRoster]
        .filter((p) => !p.injury)
        .sort((a, b) => b.rotationMinutes - a.rotationMinutes);
      homeTeam.startingLineupIds = healthyHome.slice(0, 5).map((p) => p.id);
      awayTeam.startingLineupIds = awayRoster.slice(0, 5).map((p) => p.id);
      const m = { homeTeam, awayTeam, homeRoster, awayRoster };
      const sim = withSeededRandom(seed, () =>
        simulateGame(homeTeam, awayTeam, homeRoster, awayRoster)
      );
      checkGame(sim, m);
      for (const id of injured) {
        assert.equal(sim.boxScores[id].minutes, 0, `${id} must not play`);
      }
      benchMinutes += sim.boxScores['hom-p11'].minutes + sim.boxScores['hom-p12'].minutes;
      starReplacementMinutes += sim.boxScores['hom-p5'].minutes;
    }
    assert.ok(
      benchMinutes / 20 >= 16,
      `${injured.length} injuries: bench averages ${(benchMinutes / 20).toFixed(1)} minutes`
    );
    assert.ok(
      starReplacementMinutes / 20 <= 44,
      `${injured.length} injuries: top healthy player averages ${(starReplacementMinutes / 20).toFixed(1)} minutes`
    );
  }
});

test('a team with fewer than five players forfeits in simulateCurrentGameDay', () => {
  const build = (homeSize: number, awaySize: number) => {
    const homeTeam = makeTeam('HOM', { city: 'Home', name: 'Town' });
    const awayTeam = makeTeam('AWY', { city: 'Away', name: 'Town' });
    const homeRoster = buildRoster('HOM', { size: homeSize });
    const awayRoster = buildRoster('AWY', { size: awaySize });
    homeTeam.startingLineupIds = startingFive(homeRoster);
    awayTeam.startingLineupIds = startingFive(awayRoster);
    const shell = makeSnapshotShell([homeTeam, awayTeam], [...homeRoster, ...awayRoster]);
    return { shell, homeTeam, awayTeam };
  };

  // Away is short: home gets the forfeit win, no box score is recorded.
  const one = build(MIN_PLAYABLE_ROSTER, MIN_PLAYABLE_ROSTER - 1);
  const game: ScheduledGame = {
    id: 'g-forfeit-1',
    gameDay: 1,
    homeTeamId: 'HOM',
    awayTeamId: 'AWY',
    played: false,
  };
  const out = withSeededRandom(3, () =>
    simulateCurrentGameDay(one.shell.league, one.shell.teams, one.shell.players, [game])
  );
  assert.equal(out.results[game.id], undefined, 'no box score for a forfeit');
  assert.equal(out.schedule[0].played, true);
  assert.equal(out.schedule[0].forfeit, true);
  assert.ok((out.schedule[0].homeScore ?? 0) > 0, 'winner gets a forfeit score');
  assert.equal(out.schedule[0].awayScore, 0);
  const records = Object.fromEntries(out.teams.map((t) => [t.id, [t.wins, t.losses]]));
  assert.deepEqual(records.HOM, [1, 0]);
  assert.deepEqual(records.AWY, [0, 1]);

  // Both short: 0-0 no-decision, no W/L change.
  const two = build(MIN_PLAYABLE_ROSTER - 1, MIN_PLAYABLE_ROSTER - 1);
  const game2: ScheduledGame = { ...game, id: 'g-forfeit-2' };
  const out2 = withSeededRandom(4, () =>
    simulateCurrentGameDay(two.shell.league, two.shell.teams, two.shell.players, [game2])
  );
  assert.equal(out2.results[game2.id], undefined);
  assert.equal(out2.schedule[0].played, true);
  assert.equal(out2.schedule[0].forfeit, true);
  assert.equal(out2.schedule[0].homeScore, 0);
  assert.equal(out2.schedule[0].awayScore, 0);
  for (const t of out2.teams) {
    assert.equal(t.wins, 0);
    assert.equal(t.losses, 0);
  }
});

test('team penalty thresholds reset by period and differ in overtime', () => {
  assert.equal(isTeamInPenalty(4, 0, false), false);
  assert.equal(isTeamInPenalty(5, 0, false), true);
  assert.equal(isTeamInPenalty(3, 0, true), false);
  assert.equal(isTeamInPenalty(4, 0, true), true);
  assert.equal(isTeamInPenalty(2, 1, false), false);
  assert.equal(isTeamInPenalty(2, 2, false), true);
});

test('home-court edge is a small, stable, per-arena value', () => {
  assert.equal(HOME_COURT_EDGE_MAX, 0.02);
  const home = makeTeam('HOM', { city: 'Home', name: 'Town' });
  const edge = homeCourtEdgeFor(home);
  assert.ok(edge >= 0 && edge <= HOME_COURT_EDGE_MAX, `edge ${edge} is in 0–2%`);
  assert.equal(homeCourtEdgeFor({ ...home }), edge, 'the same arena keeps the same edge');
  const edges = ['Home', 'Away', 'Dallas', 'Chicago', 'Miami', 'Denver', 'Boston'].map(
    (city) => homeCourtEdgeFor(makeTeam(city.slice(0, 3).toUpperCase(), { city, name: 'Club' }))
  );
  for (const e of edges) {
    assert.ok(e >= 0 && e <= HOME_COURT_EDGE_MAX, `edge ${e} is in 0–2%`);
  }
  assert.ok(new Set(edges.map((e) => e.toFixed(6))).size > 1, 'arenas get different edges');
});

test('extra possessions keep the home share when the clock plays past the target', () => {
  // Identical teams over many seeds: the split must not hand extra possessions
  // to the away team (home court gives only a tiny edge).
  const m = makeMatchup();
  const games = 400;
  let homeWins = 0;
  let homePts = 0;
  let awayPts = 0;
  let homeFga = 0;
  let awayFga = 0;
  for (let seed = 1; seed <= games; seed++) {
    const sim = withSeededRandom(seed, () =>
      simulateGame(m.homeTeam, m.awayTeam, m.homeRoster, m.awayRoster, 200)
    );
    if (sim.homeScore > sim.awayScore) homeWins++;
    homePts += sim.homeScore;
    awayPts += sim.awayScore;
    for (const box of Object.values(sim.boxScores)) {
      if (box.teamId === 'HOM') homeFga += box.fgAttempted;
      else awayFga += box.fgAttempted;
      assert.ok((box.fouls ?? 0) <= 6, `${box.playerId}: fouls ${box.fouls}`);
    }
  }
  const homeWinPct = homeWins / games;
  const fgaDiff = Math.abs(homeFga - awayFga) / (homeFga + awayFga);
  assert.ok(homeWinPct > 0.46 && homeWinPct < 0.6, `home win share ${homeWinPct.toFixed(3)}`);
  assert.ok(
    (homePts - awayPts) / games > -1,
    `home/away points ${(homePts / games).toFixed(1)} / ${(awayPts / games).toFixed(1)}`
  );
  assert.ok(fgaDiff < 0.008, `shot attempt share gap ${(100 * fgaDiff).toFixed(2)}%`);
});

test('assisted baskets, reach-in fouls and team rebounds appear and keep the box score coherent', () => {
  let reachFouls = 0;
  let teamRebounds = 0;
  let assists = 0;
  let madeShots = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const m = makeMatchup();
    const sim = withSeededRandom(seed, () =>
      simulateGame(m.homeTeam, m.awayTeam, m.homeRoster, m.awayRoster)
    );
    checkGame(sim, m);
    reachFouls += sim.playByPlay.filter((line) => line.includes('reaches in')).length;
    teamRebounds += sim.playByPlay.filter((line) => line.includes('out of bounds')).length;
    for (const box of Object.values(sim.boxScores)) {
      assists += box.assists;
      madeShots += box.fgMade;
    }
  }
  assert.ok(reachFouls > 0, 'reach-in fouls occur');
  assert.ok(teamRebounds > 0, 'team rebounds occur');
  assert.ok(assists > 0, 'assists are credited');
  assert.ok(assists >= 0.35 * madeShots, `assisted share ${(assists / madeShots).toFixed(2)}`);
});

test('offensive fouls and free-throw rebounds occur and keep the box score coherent', () => {
  let offensiveFouls = 0;
  let ftRebounds = 0;
  let totalTurnovers = 0;
  let games = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const m = makeMatchup();
    const sim = withSeededRandom(seed, () =>
      simulateGame(m.homeTeam, m.awayTeam, m.homeRoster, m.awayRoster)
    );
    checkGame(sim, m);
    games++;
    offensiveFouls += sim.playByPlay.filter((line) => line.includes('offensive foul')).length;
    ftRebounds += sim.playByPlay.filter(
      (line) =>
        line.includes('rebounds the missed free throw') ||
        line.includes('offensive rebound on the missed free throw')
    ).length;
    for (const box of Object.values(sim.boxScores)) {
      totalTurnovers += box.turnovers;
      assert.ok((box.fouls ?? 0) <= 6, `${box.playerId}: fouls ${box.fouls}`);
    }
  }
  assert.ok(offensiveFouls > 0, 'offensive fouls occur');
  assert.ok(ftRebounds > 0, 'missed final free throws are rebounded');
  const tovPerTeam = totalTurnovers / (games * 2);
  assert.ok(tovPerTeam > 8 && tovPerTeam < 19, `turnovers per team ${tovPerTeam.toFixed(1)}`);
});

test('chain-of-events diagnostics cover plays, zones and shot quality', () => {
  const aggregate = {
    plays: 0,
    fga: 0,
    transition: 0,
    types: new Set<string>(),
  };
  try {
    setGlobalSimDiagnostics(true);
    for (let seed = 1; seed <= 6; seed++) {
      const m = makeMatchup();
      const sim = withSeededRandom(seed, () =>
        simulateGame(m.homeTeam, m.awayTeam, m.homeRoster, m.awayRoster)
      );
      checkGame(sim, m);
      assert.ok(sim.diagnostics, 'diagnostics are attached when the script hook is on');
      for (const team of [sim.diagnostics.home, sim.diagnostics.away]) {
        assert.ok(team.playTypes, 'play-type lines exist');
        assert.ok(team.quality, 'quality buckets exist');
        let plays = 0;
        let fga = 0;
        let fgm = 0;
        let points = 0;
        for (const [type, line] of Object.entries(team.playTypes)) {
          assert.ok((PLAY_TYPES as string[]).includes(type), `${type} is a known play type`);
          assert.ok(line.plays >= 0 && line.fga >= 0 && line.fgm <= line.fga);
          assert.ok(line.turnovers >= 0 && line.foulsDrawn >= 0 && line.points >= 0);
          plays += line.plays;
          fga += line.fga;
          fgm += line.fgm;
          points += line.points;
          aggregate.types.add(type);
        }
        const zoneFga = Object.values(team.shotZones).reduce((sum, z) => sum + z.fga, 0);
        const zoneFgm = Object.values(team.shotZones).reduce((sum, z) => sum + z.fgm, 0);
        const q = team.quality;
        assert.ok(plays > 50, `plays ${plays}`);
        assert.equal(zoneFga, fga, 'zone attempts match play-type attempts');
        assert.equal(zoneFgm, fgm, 'zone makes match play-type makes');
        assert.equal(q.count, fga, 'quality buckets cover every attempt');
        assert.equal(q.lowFga + q.midFga + q.highFga, q.count, 'bucket attempts add up');
        assert.ok(q.lowFgm <= q.lowFga && q.midFgm <= q.midFga && q.highFgm <= q.highFga);
        assert.ok(q.sum >= q.count * 0.05 && q.sum <= q.count * 0.95, 'mean quality is in bounds');
        assert.ok(points > 0, 'play types score points');
        assert.ok((team.transitionPlays ?? 0) > 0, 'transition plays occur');
        aggregate.plays += plays;
        aggregate.fga += fga;
        aggregate.transition += team.transitionPlays ?? 0;
      }
    }
  } finally {
    setGlobalSimDiagnostics(false);
  }
  const share = aggregate.transition / aggregate.plays;
  assert.ok(aggregate.types.size >= 8, `distinct play types used: ${aggregate.types.size}`);
  assert.ok(share > 0.08 && share < 0.35, `transition share ${share.toFixed(3)}`);

  // The hook is opt-in: a plain call carries no diagnostics.
  const m = makeMatchup();
  const plain = withSeededRandom(1, () =>
    simulateGame(m.homeTeam, m.awayTeam, m.homeRoster, m.awayRoster)
  );
  assert.equal(plain.diagnostics, undefined);
});

test('playoff mode slows the game and lowers free-throw shooting', () => {
  const games = 30;
  let regularPoss = 0;
  let playoffPoss = 0;
  let regularFtPct = 0;
  let playoffFtPct = 0;
  let regularFta = 0;
  let playoffFta = 0;
  let changed = 0;
  for (let seed = 1; seed <= games; seed++) {
    const m = makeMatchup();
    const reg = withSeededRandom(seed, () =>
      simulateGame(m.homeTeam, m.awayTeam, m.homeRoster, m.awayRoster)
    );
    const post = withSeededRandom(seed, () =>
      simulateGame(
        m.homeTeam,
        m.awayTeam,
        m.homeRoster,
        m.awayRoster,
        undefined,
        undefined,
        undefined,
        undefined,
        true
      )
    );
    checkGame(reg, m);
    checkGame(post, m);
    if (reg.homeScore !== post.homeScore || reg.awayScore !== post.awayScore) changed++;
    regularPoss += reg.possessions;
    playoffPoss += post.possessions;
    for (const [sim, addFt] of [
      [reg, (att: number, made: number) => { regularFta += att; regularFtPct += made; }],
      [post, (att: number, made: number) => { playoffFta += att; playoffFtPct += made; }],
    ] as const) {
      for (const box of Object.values(sim.boxScores)) {
        if (box.teamId !== 'HOM' && box.teamId !== 'AWY') continue;
        addFt(box.ftAttempted, box.ftMade);
      }
    }
  }
  assert.ok(changed > 0, 'playoff mode changes game results');
  assert.ok(playoffPoss < regularPoss, `possessions ${playoffPoss} vs ${regularPoss}`);
  assert.ok(regularFta > 500 && playoffFta > 500, 'enough free throws to compare');
  assert.ok(
    playoffFtPct / playoffFta < regularFtPct / regularFta - 0.01,
    `FT% ${(playoffFtPct / playoffFta).toFixed(3)} vs ${(regularFtPct / regularFta).toFixed(3)}`
  );
});
