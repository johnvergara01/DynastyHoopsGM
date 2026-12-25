/**
 * Shared fake-data builders for the React Native screen tests (tests/ui).
 * Engine builders come from tests/helpers.ts so the shapes stay in sync with
 * the real engine types.
 */
import { PlayerBoxScore, GameSimulationResult } from '../../src/engine/simulateGame';
import type {
  LeagueSnapshot,
  OffseasonPhase,
  OffseasonState,
  Player,
  Position,
  Team,
} from '../../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam, picksFor } from '../helpers';

const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];

function roster(
  teamId: string,
  names: [string, string][],
  opts: { expiringLast?: boolean } = {}
): Player[] {
  return names.map(([first, last], i) => {
    const base = makePlayer({
      id: `${teamId}-p${i + 1}`,
      teamId,
      pos: POSITIONS[i % POSITIONS.length],
      ovr: 84 - i * 3,
      age: 24 + i,
      years: opts.expiringLast && i === names.length - 1 ? 1 : 2,
      salaryM: 28 - i * 4,
      yearsPro: i,
      jersey: i + 1,
    });
    return {
      ...base,
      firstName: first,
      lastName: last,
      rotationMinutes: i < 5 ? 30 : 0,
      seasonStats: {
        ...base.seasonStats,
        gamesPlayed: 10,
        minutes: 300,
        points: 180,
        rebounds: 60,
        assists: 40,
      },
    };
  });
}

export const USER_TEAM_ID = 'T1';
export const PARTNER_TEAM_ID = 'T2';

export function makeTestTeams(): Team[] {
  const t1 = makeTeam(USER_TEAM_ID, {
    city: 'Metro',
    name: 'Dynamos',
    wins: 12,
    losses: 5,
    conference: 'East',
  });
  const t2 = makeTeam(PARTNER_TEAM_ID, {
    city: 'Harbor',
    name: 'Comets',
    wins: 9,
    losses: 8,
    conference: 'East',
  });
  const t3 = makeTeam('T3', {
    city: 'Summit',
    name: 'Forge',
    wins: 7,
    losses: 10,
    conference: 'West',
  });
  const t4 = makeTeam('T4', {
    city: 'Alpine',
    name: 'Hawks',
    wins: 14,
    losses: 3,
    conference: 'West',
  });
  return [t1, t2, t3, t4];
}

export function makeTestPlayers(): Player[] {
  const user = roster(
    USER_TEAM_ID,
    [
      ['Marcus', 'Reed'],
      ['Theo', 'Lane'],
      ['Dante', 'Cruz'],
      ['Owen', 'Park'],
      ['Kai', 'Stone'],
    ],
    { expiringLast: true }
  );
  const t2 = roster(PARTNER_TEAM_ID, [
    ['Eli', 'Vance'],
    ['Nico', 'Boyd'],
    ['Remy', 'Holt'],
    ['Jonah', 'Pierce'],
    ['Seth', 'Kirby'],
  ]);
  const t3 = roster('T3', [
    ['Cole', 'Mercer'],
    ['Ivan', 'Tate'],
    ['Luca', 'Frost'],
    ['Miles', 'Drake'],
    ['Beau', 'Wynn'],
  ]);
  const t4 = roster('T4', [
    ['Zane', 'Cobb'],
    ['Rhys', 'Moor'],
    ['Trey', 'Nolan'],
    ['Finn', 'Rook'],
    ['Ari', 'Quinn'],
  ]);
  const freeAgent = {
    ...makePlayer({
      id: 'fa-1',
      teamId: null,
      pos: 'SF',
      ovr: 76,
      age: 26,
      salaryM: 8,
      years: 1,
      jersey: 7,
    }),
    firstName: 'Avery',
    lastName: 'Free',
  };
  const teams = makeTestTeams();
  teams[0] = {
    ...teams[0],
    startingLineupIds: user.slice(0, 5).map((p) => p.id),
  };
  return [...user, ...t2, ...t3, ...t4, freeAgent];
}

/** A small 4-team league snapshot with rosters, picks, news and one free agent. */
export function makeTestLeague(): LeagueSnapshot {
  const teams = makeTestTeams();
  const players = makeTestPlayers();
  const futurePicks = picksFor(
    teams.map((t) => t.id),
    [2027, 2028]
  );
  return makeSnapshotShell(teams, players, {
    userTeamId: USER_TEAM_ID,
    futurePicks,
    news: [{ text: 'Dynamos win the opener', seasonYear: 2026, gameDay: 1 }],
    history: [],
    hallOfFame: [],
    watchlistIds: [],
    playoffs: null,
    offseason: null,
    waivers: [],
    seasonGoals: [],
  });
}

export function makeOffseasonState(phase: OffseasonPhase): OffseasonState {
  return {
    seasonYear: 2026,
    phase,
    report: {
      risers: [],
      fallers: [],
      userTeam: [],
      retired: [],
      retiredCount: 0,
    },
    expiringPlayerIds: [`${USER_TEAM_ID}-p5`],
    prospects: [],
    draftOrder: [],
    lottery: [],
    freeAgencyDay: 0,
    freeAgencyDays: 14,
    userOffers: [],
    news: [],
  };
}

export function makeBoxScore(
  teamId: string,
  playerId: string,
  name: string,
  points: number
): PlayerBoxScore {
  return {
    playerId,
    teamId,
    name,
    position: 'SG',
    minutes: 32,
    points,
    rebounds: 5,
    offensiveRebounds: 1,
    defensiveRebounds: 4,
    assists: 4,
    steals: 1,
    blocks: 0,
    turnovers: 2,
    fgMade: 8,
    fgAttempted: 16,
    threePtMade: 2,
    threePtAttempted: 5,
    ftMade: 2,
    ftAttempted: 2,
    fouls: 2,
    isStarter: true,
    plusMinus: 4,
    fatigueEnd: 20,
  };
}

export function makeGameBox(): GameSimulationResult {
  return {
    homeTeamId: USER_TEAM_ID,
    awayTeamId: PARTNER_TEAM_ID,
    homeScore: 101,
    awayScore: 98,
    possessions: 96,
    overtimes: 0,
    quarterScores: { home: [25, 26, 25, 25], away: [24, 24, 25, 25] },
    boxScores: {
      'T1-p1': makeBoxScore(USER_TEAM_ID, 'T1-p1', 'Marcus Reed', 28),
      'T2-p1': makeBoxScore(PARTNER_TEAM_ID, 'T2-p1', 'Eli Vance', 24),
    },
    playByPlay: ['Q1 12:00 — Tip-off, Dynamos ball.'],
  };
}
