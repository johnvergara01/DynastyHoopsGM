import { generateBellCurveLeague } from './generateLeague';
import { LeagueState, Player, Team } from './types';

// 30 teams * 14 players = 420 team players + 50 free agents = 470 total players
const generated = generateBellCurveLeague(30, 14, 50);

export const INITIAL_LEAGUE: LeagueState = {
  id: 'league-001',
  name: 'Continental Basketball Association',
  seasonYear: 2026,
  currentGameDay: 1,
  nextSimTimestamp: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  simIntervalHours: 24,
  salaryCap: 140_000_000,
};

export const INITIAL_TEAMS: Team[] = generated.teams;
export const INITIAL_PLAYERS: Player[] = generated.players;