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
import { generateSeasonSchedule } from '../engine/schedule';
import { LeagueSnapshot, LeagueState } from '../engine/types';
import { CURRENT_SCHEMA_VERSION } from './migrations';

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
  const league: LeagueState = {
    id: `league-${Date.now().toString(36)}`,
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
  return {
    ...shell,
    teams: shell.teams,
    players: players.map((p) => ({ ...p, seasonStartRatings: { ...p.ratings } })),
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
