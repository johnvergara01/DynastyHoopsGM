/**
 * League snapshot builders: the deterministic 30-team shell and the roster
 * dealing that turns a shell into a playable league. Pure engine calls plus
 * timestamps; the AsyncStorage persistence lives in localStore.ts.
 */
import {
  draftClassSizeFor,
  FUTURE_DRAFT_YEARS,
  generateDraftClass,
  generateFutureDraftPicks,
} from '../engine/draft';
import {
  dealLeaguePlayers,
  generateLeagueTeams,
  TeamQualityPreference,
} from '../engine/generateLeague';
import { capScaleFor } from '../engine/gmActions';
import { optimizeTeamLineupAndRotation } from '../engine/cpuAI';
import { generateSeasonSchedule } from '../engine/schedule';
import { profileForRoster, suggestedStrategy } from '../engine/teamStyle';
import { suggestedTraining } from '../engine/training';
import { LeagueSnapshot, LeagueState, Player } from '../engine/types';
import { CURRENT_SCHEMA_VERSION } from './migrations';

/** Temporary local id for a new multiplayer league until league-admin returns
 * the random invite code. Never sent to cloud tables. */
export function makeTempLeagueId(): string {
  return `pending-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** League metadata + the deterministic 30-team shell, with NO players dealt
 * yet. Cheap enough to build at startup so onboarding can render immediately;
 * `dealLeagueSnapshot` fills in rosters once the GM picks a franchise. */
export function createLeagueShellSnapshot(
  leagueName = 'Dynasty Hoops GM',
  simIntervalHours = 8,
  draftTimerMinutes = 5,
  multiplayer?: boolean
): LeagueSnapshot {
  const teams = generateLeagueTeams(30);
  const seasonYear = 2026;
  // Multiplayer leagues start with a temporary local id: the league-admin
  // Edge Function returns the real random invite code when the league is
  // created (after the first roster deal). Single-player ids never leave the
  // device.
  const leagueId =
    multiplayer === true ? makeTempLeagueId() : `league-${Date.now().toString(36)}`;
  const league: LeagueState = {
    id: leagueId,
    name: leagueName,
    seasonYear,
    currentGameDay: 1,
    nextSimTimestamp: new Date(Date.now() + simIntervalHours * 60 * 60 * 1000).toISOString(),
    simIntervalHours,
    salaryCap: 140_000_000,
    draftTimerMinutes,
    ...(multiplayer !== undefined ? { multiplayer } : {}),
  };

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    league,
    teams,
    players: [],
    schedule: [],
    futurePicks: [],
    // Highlight a random franchise in the picker instead of always the first
    // team (Dallas Wranglers). Picking a team overwrites this.
    userTeamId: teams[Math.floor(Math.random() * teams.length)].id,
    lastSyncedAt: new Date().toISOString(),
  };
}

/** Deals players into the shell's rosters (optionally targeting one team's
 * quality) and builds the schedule + future picks. Reuses the shell's teams
 * so claims/ownerUserId survive; safe to re-run on a day-1 league. */
export function dealLeagueSnapshot(
  shell: LeagueSnapshot,
  preferredTeam?: { teamIndex: number; quality: TeamQualityPreference }
): LeagueSnapshot {
  // 14-man rosters leave one open spot per team so waiver claims and FA
  // signings have room to happen (the 15-man cap still applies as a limit).
  const players = dealLeaguePlayers(
    shell.teams,
    14,
    50,
    {
      ...(preferredTeam
        ? {
            preferredTeamIndex: preferredTeam.teamIndex,
            teamQuality: preferredTeam.quality,
          }
        : {}),
      capScale: capScaleFor(shell.league.salaryCap),
    }
  );
  const seasonYear = shell.league.seasonYear;
  let dealtPlayers: Player[] = players.map((p) => ({ ...p, seasonStartRatings: { ...p.ratings } }));
  let dealtTeams = shell.teams;
  // Every team starts with a legal 240-minute rotation instead of deal-time
  // defaults that only the user's team would fix on day 1.
  for (const team of dealtTeams) {
    const optimized = optimizeTeamLineupAndRotation(team, dealtPlayers);
    dealtTeams = dealtTeams.map((t) => (t.id === team.id ? optimized.team : t));
    dealtPlayers = optimized.players;
  }
  return {
    ...shell,
    teams: dealtTeams,
    players: dealtPlayers,
    schedule: generateSeasonSchedule(shell.teams, 82, seasonYear),
    futurePicks: generateFutureDraftPicks(shell.teams, seasonYear, FUTURE_DRAFT_YEARS),
    // The next rookie class is generated now so League > Draft can preview it
    // all season; the draft later uses these exact prospects.
    draftPreview: {
      draftYear: seasonYear + 1,
      prospects: generateDraftClass(seasonYear + 1, draftClassSizeFor(shell.teams.length)),
    },
  };
}

/**
 * Day-1 franchise setup: applies the same auto-optimized lineup/rotation and
 * roster-fit style + training plan the in-game AUTO buttons offer, so a new
 * league's user team starts ready to play instead of on deal-time defaults.
 * Only call this when a franchise is first claimed on day 1 — it would
 * overwrite deliberate mid-season settings otherwise.
 */
export function applyDayOneTeamSetup(
  snapshot: LeagueSnapshot,
  teamId: string
): LeagueSnapshot {
  if (snapshot.players.length === 0) return snapshot;
  const team = snapshot.teams.find((t) => t.id === teamId);
  if (!team) return snapshot;
  const optimized = optimizeTeamLineupAndRotation(team, snapshot.players);
  const roster = optimized.players.filter((p) => p.teamId === teamId);
  const training = suggestedTraining(roster);
  const nextTeam = {
    ...optimized.team,
    strategy: suggestedStrategy(profileForRoster(roster)),
    trainingFocus: training.focus,
    trainingIntensity: training.intensity,
  };
  return {
    ...snapshot,
    teams: snapshot.teams.map((t) => (t.id === teamId ? nextTeam : t)),
    players: optimized.players,
  };
}

export function createFreshLeagueSnapshot(
  leagueName = 'Dynasty Hoops GM',
  simIntervalHours = 8,
  preferredTeam?: { teamIndex: number; quality: TeamQualityPreference },
  draftTimerMinutes = 5,
  multiplayer?: boolean
): LeagueSnapshot {
  return dealLeagueSnapshot(
    createLeagueShellSnapshot(leagueName, simIntervalHours, draftTimerMinutes, multiplayer),
    preferredTeam
  );
}
