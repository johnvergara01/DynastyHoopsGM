import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { generateSeasonSchedule } from '../src/engine/schedule';
import { autoCompleteOffseason, beginOffseason } from '../src/engine/offseason';
import { simulateLeagueDay } from '../src/engine/leagueDay';
import { LeagueSnapshot } from '../src/engine/types';

// Build a minimal snapshot with one future Hall-of-Famer on team[0]
const gen = generateBellCurveLeague(30, 15, 50);
const legend = { ...gen.players[0], age: 37, teamId: gen.teams[0].id };
const players = gen.players.map((p) => (p.id === legend.id ? legend : p));
const snap: LeagueSnapshot = {
  league: {
    id: 'hof-test', name: 'HoF Test', seasonYear: 2026,
    currentGameDay: 999, nextSimTimestamp: new Date().toISOString(),
    simIntervalHours: 24, salaryCap: 140_000_000,
  },
  teams: gen.teams.map((t) => ({ ...t, ownerUserId: null })),
  players: players.map((p) => ({
    ...p,
    careerStats: p.id === legend.id
      ? { ...p.seasonStats, gamesPlayed: 1200, points: 30000, rebounds: 11000, assists: 9000, steals: 1500, blocks: 800, turnovers: 3000, fgMade: 11000, fgAttempted: 22000, threePtMade: 2000, threePtAttempted: 6000, ftMade: 4000, ftAttempted: 5000, minutes: 40000 }
      : p.careerStats,
    awards: p.id === legend.id ? { mvps: 3, finalsMvps: 2, championships: 4 } : p.awards,
    seasonStats: { ...p.seasonStats, gamesPlayed: 0 },
  })),
  schedule: generateSeasonSchedule(gen.teams, 82),
  futurePicks: [],
  userTeamId: gen.teams[0].id,
  lastSyncedAt: new Date().toISOString(),
  history: [],
};

// Mark all games played so the season is complete, then begin offseason
const complete: LeagueSnapshot = {
  ...snap,
  schedule: snap.schedule.map((g) => ({ ...g, played: true, homeScore: 100, awayScore: 99 })),
};

const begun = beginOffseason(complete);
const hof = begun.snapshot.hallOfFame ?? [];
console.log('HoF entries:', hof.length);
console.log('Legend inducted:', hof.some((h) => h.playerId === legend.id));
const team = begun.snapshot.teams.find((t) => t.id === gen.teams[0].id);
console.log('Retired numbers for legend team:', team?.retiredNumbers);
const entry = hof.find((h) => h.playerId === legend.id);
console.log('Entry:', JSON.stringify(entry));

// Also verify gamesMissed reset + injury decline path doesn't crash full offseason
const done = autoCompleteOffseason(begun.snapshot);
console.log('Offseason completed, seasonYear:', done.league.seasonYear);
