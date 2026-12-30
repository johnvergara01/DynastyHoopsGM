/**
 * Pure mapping between `LeagueSnapshot` and the cloud `leagues.state_json`
 * payload (keep in sync with LeagueSnapshot). No AsyncStorage / Supabase
 * imports, so unit tests can run it under Node.
 */
import type {
  DraftPreview,
  FutureDraftPick,
  HallOfFameEntry,
  LeagueAlert,
  LeagueClockCommand,
  LeagueNewsItem,
  LeagueSnapshot,
  LotteryHistoryEntry,
  OffseasonState,
  PendingCpuTrade,
  PendingTradeOffer,
  PendingUserTrade,
  PlayoffState,
  ScheduledGame,
  SeasonGoal,
  SeasonHistoryEntry,
  Team,
  TradeHistoryEntry,
  WaiverEntry,
} from '../engine/types';
import { CURRENT_SCHEMA_VERSION } from './migrations';

export interface CloudStateJson {
  schemaVersion: number;
  teams: Team[];
  players: LeagueSnapshot['players'];
  schedule: ScheduledGame[];
  news: LeagueNewsItem[];
  newsSeenKey: string | null;
  watchlistIds: string[];
  futurePicks: FutureDraftPick[];
  lotteryHistory: LotteryHistoryEntry[];
  history: SeasonHistoryEntry[];
  hallOfFame: HallOfFameEntry[];
  playoffs: PlayoffState | null;
  offseason: OffseasonState | null;
  pendingTradeOffer: PendingTradeOffer | null;
  pendingTradeOffers: PendingTradeOffer[];
  waivers: WaiverEntry[];
  seasonGoals: SeasonGoal[];
  draftPreview: DraftPreview | null;
  prospectScouting: NonNullable<LeagueSnapshot['prospectScouting']>;
  tradeHistory: TradeHistoryEntry[];
  pendingCpuTrades: PendingCpuTrade[];
  pendingUserTrades: PendingUserTrade[];
  pendingThreeTeamTrades: NonNullable<LeagueSnapshot['pendingThreeTeamTrades']>;
  leagueAlerts: LeagueAlert[];
  draftTimerMinutes: number;
  inactivitySeasons: number;
  serverManagedClock: boolean;
  clockPausedAt: string | null;
  commissionerUserId: string | null;
  clockCommand: LeagueClockCommand | null;
  multiplayer?: boolean;
  /** Legacy inline box scores — read-only fallback for rows written before
   *  payloads moved to the league_shared_box_scores table. Never written. */
  sharedBoxScores?: NonNullable<LeagueSnapshot['sharedBoxScores']>;
}

/** Field list of the snapshot that travels in `leagues.state_json`. */
export function buildCloudStateJson(snapshot: LeagueSnapshot): CloudStateJson {
  // Watchlist and read marker are per-device preferences: shared leagues do
  // not sync them, so one GM cannot overwrite another GM's prefs.
  const sharedLeague = snapshot.league.multiplayer !== false;
  return {
    schemaVersion: snapshot.schemaVersion ?? CURRENT_SCHEMA_VERSION,
    teams: snapshot.teams,
    players: snapshot.players,
    schedule: snapshot.schedule,
    news: snapshot.news ?? [],
    newsSeenKey: sharedLeague ? null : snapshot.newsSeenKey ?? null,
    watchlistIds: sharedLeague ? [] : snapshot.watchlistIds ?? [],
    futurePicks: snapshot.futurePicks ?? [],
    lotteryHistory: snapshot.lotteryHistory ?? [],
    history: snapshot.history ?? [],
    hallOfFame: snapshot.hallOfFame ?? [],
    playoffs: snapshot.playoffs ?? null,
    offseason: snapshot.offseason ?? null,
    pendingTradeOffer: snapshot.pendingTradeOffer ?? null,
    pendingTradeOffers: snapshot.pendingTradeOffers ?? [],
    waivers: snapshot.waivers ?? [],
    seasonGoals: snapshot.seasonGoals ?? [],
    draftPreview: snapshot.draftPreview ?? null,
    prospectScouting: snapshot.prospectScouting ?? {},
    tradeHistory: snapshot.tradeHistory ?? [],
    pendingCpuTrades: snapshot.pendingCpuTrades ?? [],
    pendingUserTrades: snapshot.pendingUserTrades ?? [],
    pendingThreeTeamTrades: snapshot.pendingThreeTeamTrades ?? [],
    leagueAlerts: snapshot.leagueAlerts ?? [],
    draftTimerMinutes: snapshot.league.draftTimerMinutes ?? 5,
    inactivitySeasons: snapshot.league.inactivitySeasons ?? 1,
    serverManagedClock: snapshot.league.serverManagedClock ?? false,
    clockPausedAt: snapshot.league.clockPausedAt ?? null,
    commissionerUserId: snapshot.league.commissionerUserId ?? null,
    clockCommand: snapshot.league.clockCommand ?? null,
    multiplayer: snapshot.league.multiplayer,
    // sharedBoxScores intentionally absent: box-score payloads live in the
    // league_shared_box_scores table so state_json stays small.
  };
}

/** Columns of a `leagues` row used to rebuild a snapshot on cloud pull. */
export interface CloudLeagueRow {
  id: string;
  name: string;
  season_year: number;
  current_game_day: number;
  next_sim_timestamp: string;
  sim_interval_hours: number;
  salary_cap: number;
  rev?: number;
  /** Set by the clock runner when the league was auto-paused for inactivity. */
  idle_paused_at?: string | null;
  /** Tick-schedule flag mirroring whether state_json has clockPausedAt. */
  clock_paused?: boolean;
  clock_command_pending?: boolean;
  state_json?: Partial<CloudStateJson>;
}

/** Rebuilds a LeagueSnapshot from a pulled `leagues` row.
 *  `sharedBoxScores` is the payload from league_shared_box_scores; when omitted
 *  the legacy inline `state_json.sharedBoxScores` is used as a fallback. */
export function snapshotFromCloudRow(
  row: CloudLeagueRow,
  userTeamId: string,
  lastSyncedAt: string,
  sharedBoxScores?: NonNullable<LeagueSnapshot['sharedBoxScores']>,
  /** This device's own prefs, kept for shared leagues (prefs do not sync). */
  localPrefs?: { watchlistIds?: string[]; newsSeenKey?: string }
): LeagueSnapshot {
  const stateJson = row.state_json ?? {};
  const sharedLeague = stateJson.multiplayer !== false;
  return {
    schemaVersion: stateJson.schemaVersion,
    league: {
      id: row.id,
      name: row.name,
      seasonYear: row.season_year,
      currentGameDay: row.current_game_day,
      nextSimTimestamp: row.next_sim_timestamp,
      simIntervalHours: row.sim_interval_hours,
      salaryCap: row.salary_cap,
      draftTimerMinutes: stateJson.draftTimerMinutes ?? 5,
      inactivitySeasons: stateJson.inactivitySeasons ?? 1,
      serverManagedClock: stateJson.serverManagedClock ?? false,
      clockPausedAt: stateJson.clockPausedAt ?? undefined,
      // Only a row that is actually paused carries an idle deadline. A stale
      // column value on a running row (e.g. a force push that cleared
      // clockPausedAt) must not show the idle-pause notice or shift joins.
      ...(row.idle_paused_at && (row.clock_paused === true || stateJson.clockPausedAt)
        ? { idlePausedAt: row.idle_paused_at }
        : {}),
      commissionerUserId: stateJson.commissionerUserId ?? undefined,
      clockCommand: stateJson.clockCommand ?? undefined,
      multiplayer: stateJson.multiplayer ?? undefined,
    },
    teams: stateJson.teams ?? [],
    players: stateJson.players ?? [],
    schedule: stateJson.schedule ?? [],
    news: stateJson.news ?? [],
    // Shared leagues keep this device's own prefs; private cloud leagues
    // still round-trip prefs through the cloud payload.
    newsSeenKey: sharedLeague
      ? localPrefs?.newsSeenKey
      : stateJson.newsSeenKey ?? undefined,
    watchlistIds: sharedLeague
      ? localPrefs?.watchlistIds ?? []
      : stateJson.watchlistIds ?? [],
    futurePicks: stateJson.futurePicks,
    lotteryHistory: stateJson.lotteryHistory,
    history: stateJson.history ?? [],
    hallOfFame: stateJson.hallOfFame ?? [],
    playoffs: stateJson.playoffs ?? null,
    offseason: stateJson.offseason ?? null,
    pendingTradeOffer: stateJson.pendingTradeOffer ?? null,
    pendingTradeOffers: stateJson.pendingTradeOffers ?? [],
    sharedBoxScores: sharedBoxScores ?? stateJson.sharedBoxScores ?? {},
    waivers: stateJson.waivers ?? [],
    seasonGoals: stateJson.seasonGoals,
    draftPreview: stateJson.draftPreview ?? null,
    prospectScouting: stateJson.prospectScouting ?? {},
    tradeHistory: stateJson.tradeHistory ?? [],
    pendingCpuTrades: stateJson.pendingCpuTrades ?? [],
    pendingUserTrades: stateJson.pendingUserTrades ?? [],
    pendingThreeTeamTrades: stateJson.pendingThreeTeamTrades ?? [],
    leagueAlerts: stateJson.leagueAlerts ?? [],
    userTeamId,
    lastSyncedAt,
    cloudRev: row.rev ?? 0,
  };
}
