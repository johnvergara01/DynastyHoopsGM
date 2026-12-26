/**
 * Pure mapping between `LeagueSnapshot` and the cloud `leagues.state_json`
 * payload (keep in sync with LeagueSnapshot). No AsyncStorage / Supabase
 * imports, so unit tests can run it under Node.
 */
import type {
  DraftPreview,
  FutureDraftPick,
  HallOfFameEntry,
  LeagueNewsItem,
  LeagueSnapshot,
  LotteryHistoryEntry,
  OffseasonState,
  PendingTradeOffer,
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
  waivers: WaiverEntry[];
  seasonGoals: SeasonGoal[];
  draftPreview: DraftPreview | null;
  prospectScouting: NonNullable<LeagueSnapshot['prospectScouting']>;
  tradeHistory: TradeHistoryEntry[];
}

/** Field list of the snapshot that travels in `leagues.state_json`. */
export function buildCloudStateJson(snapshot: LeagueSnapshot): CloudStateJson {
  return {
    schemaVersion: snapshot.schemaVersion ?? CURRENT_SCHEMA_VERSION,
    teams: snapshot.teams,
    players: snapshot.players,
    schedule: snapshot.schedule,
    news: snapshot.news ?? [],
    newsSeenKey: snapshot.newsSeenKey ?? null,
    watchlistIds: snapshot.watchlistIds ?? [],
    futurePicks: snapshot.futurePicks ?? [],
    lotteryHistory: snapshot.lotteryHistory ?? [],
    history: snapshot.history ?? [],
    hallOfFame: snapshot.hallOfFame ?? [],
    playoffs: snapshot.playoffs ?? null,
    offseason: snapshot.offseason ?? null,
    pendingTradeOffer: snapshot.pendingTradeOffer ?? null,
    waivers: snapshot.waivers ?? [],
    seasonGoals: snapshot.seasonGoals ?? [],
    draftPreview: snapshot.draftPreview ?? null,
    prospectScouting: snapshot.prospectScouting ?? {},
    tradeHistory: snapshot.tradeHistory ?? [],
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
  state_json?: Partial<CloudStateJson>;
}

/** Rebuilds a LeagueSnapshot from a pulled `leagues` row. */
export function snapshotFromCloudRow(
  row: CloudLeagueRow,
  userTeamId: string,
  lastSyncedAt: string
): LeagueSnapshot {
  const stateJson = row.state_json ?? {};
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
    },
    teams: stateJson.teams ?? [],
    players: stateJson.players ?? [],
    schedule: stateJson.schedule ?? [],
    news: stateJson.news ?? [],
    newsSeenKey: stateJson.newsSeenKey ?? undefined,
    watchlistIds: stateJson.watchlistIds ?? [],
    futurePicks: stateJson.futurePicks,
    lotteryHistory: stateJson.lotteryHistory,
    history: stateJson.history ?? [],
    hallOfFame: stateJson.hallOfFame ?? [],
    playoffs: stateJson.playoffs ?? null,
    offseason: stateJson.offseason ?? null,
    pendingTradeOffer: stateJson.pendingTradeOffer ?? null,
    waivers: stateJson.waivers ?? [],
    seasonGoals: stateJson.seasonGoals,
    draftPreview: stateJson.draftPreview ?? null,
    prospectScouting: stateJson.prospectScouting ?? {},
    tradeHistory: stateJson.tradeHistory ?? [],
    userTeamId,
    lastSyncedAt,
    cloudRev: row.rev ?? 0,
  };
}
