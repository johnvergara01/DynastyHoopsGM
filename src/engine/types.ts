export type Position = 'PG' | 'SG' | 'SF' | 'PF' | 'C';

export interface PickProtection {
  /** Protects picks 1..topN of round 1. Mutually exclusive with `lottery`. */
  topN?: number;
  /** Protects every lottery (non-playoff) pick instead of a fixed top N. */
  lottery?: boolean;
  /** Last draft year the protection applies to (inclusive). Up to 3 drafts from the pick year. */
  throughYear: number;
  /** If still protected in `throughYear`, the owner gets the original team's next-year first (unprotected) or second. */
  fallback: 'unprotected' | 'second';
}

export interface FutureDraftPick {
  id: string;
  seasonYear: number;
  round: 1 | 2;
  originalTeamId: string;
  ownerTeamId: string;
  /**
   * NBA-style protection (first-round picks only). It travels with the pick:
   * if the original team's slot lands inside the protected range, the original
   * team keeps the slot and the owner receives the original team's next-year
   * pick instead (same protection while `throughYear` has not passed, then the
   * fallback pick). Restrictions: own first-round picks only, one protection
   * per pick, and rollover targets cannot be traded while committed.
   */
  protection?: PickProtection;
  /**
   * Swap right (first-round picks only): the holder team may swap this pick
   * with the holder's own first-round pick in the same draft. The pick stays
   * with its owner when the right is traded, and the holder can trade the
   * swap right itself to another team.
   */
  swap?: { holderTeamId: string };
}

export interface LeagueState {
  id: string;
  name: string;
  seasonYear: number;
  currentGameDay: number;
  /** ISO timestamp from server dictating when the next day sims */
  nextSimTimestamp: string;
  /** Hours between automatic server-time day progressions (e.g. 24 for daily, 1 for fast leagues) */
  simIntervalHours: number;
  salaryCap: number;
  /** Minutes a user team has on the clock in the live draft (default 5; optional for old saves) */
  draftTimerMinutes?: number;
  /** Full seasons without a GM action before CPU management begins. */
  inactivitySeasons?: number;
  /** Set by the scheduled league clock when it takes over progression. */
  serverManagedClock?: boolean;
  /** ISO time when the scheduled league clock was paused. */
  clockPausedAt?: string;
  /** ISO time the server paused this league for inactivity (from the leagues row; read-only). */
  idlePausedAt?: string;
  /** GM id allowed to pause/resume/advance the shared clock (first GM to issue a command). */
  commissionerUserId?: string;
  /** Pending in-app clock command for the scheduled runner to consume. */
  clockCommand?: LeagueClockCommand;
  /**
   * League mode. `false` = single-player: the league never touches cloud sync
   * (no pushes, pulls, server clock or draft deadlines). `true` or absent
   * (older saves) = cloud/multiplayer when Supabase is configured.
   */
  multiplayer?: boolean;
}

/** An in-app commissioner request the league clock runner applies on its next tick. */
export interface LeagueClockCommand {
  action: 'pause' | 'resume' | 'advance' | 'fastForward';
  /** ISO time the command was requested. */
  requestedAt: string;
  /** GM id that issued the command (must match commissionerUserId). */
  requestedBy: string;
}

export interface ScheduledGame {
  id: string;
  gameDay: number;
  homeTeamId: string;
  awayTeamId: string;
  played: boolean;
  homeScore?: number;
  awayScore?: number;
  /** True when a team could not field a lineup and the game was auto-resolved */
  forfeit?: boolean;
}

export interface SeasonHistoryEntry {
  seasonYear: number;
  championTeamId: string;
  championName: string;
  runnerUpName: string;
  finalsScore: string;
  mvpPlayerId: string;
  mvpName: string;
  mvpStatsLine: string;
  userRecord: string;
  /** Record for every team this season, keyed by team id (shared-league safe; absent on older entries) */
  teamRecords?: Record<string, string>;
  /** Playoff result for every team this season, keyed by team id (shared-league safe) */
  teamPlayoffResults?: Record<string, string>;
  /** Finals MVP (added with the day-by-day playoffs; absent on older history entries) */
  finalsMvpName?: string;
  finalsMvpStatsLine?: string;
  /** Season awards (absent on older history entries) */
  royName?: string;
  royStatsLine?: string;
  dpoyName?: string;
  dpoyStatsLine?: string;
  /** All-NBA honorees formatted as "Name (POS/TEAM)" (flat list; superseded by team lists on newer entries) */
  allNbaNames?: string[];
  /** All-NBA First/Second/Third Team honorees formatted as "Name (POS/TEAM)" */
  allNbaFirstTeam?: string[];
  allNbaSecondTeam?: string[];
  allNbaThirdTeam?: string[];
  /** All-Star selections formatted as "Name (POS/TEAM)" (absent on older entries) */
  allStarNames?: string[];
  /** All-Star selections split by conference, formatted as "Name (POS/TEAM)" */
  allStarEast?: string[];
  allStarWest?: string[];
  /** All-Star exhibition result (absent on older history entries and thin rosters) */
  allStarGame?: {
    eastScore: number;
    westScore: number;
    mvpName: string;
    mvpStatsLine: string;
    overtimes?: number;
  };
  /** e.g. "Champions", "Lost in the Conference Finals", "Missed the playoffs" */
  userPlayoffResult?: string;
  /** Graded season goals for the user's team (absent on older entries) */
  goalResults?: SeasonGoal[];
}

export type SeasonGoalKind = 'wins' | 'playoffs' | 'playin' | 'round' | 'title' | 'seed';

/** A user-team goal for one season, graded at beginOffseason. */
export interface SeasonGoal {
  id: string;
  kind: SeasonGoalKind;
  /** Win total for 'wins'; round number for 'round' (2 = win a series, 3 = Conf Finals);
   *  seed cutoff for 'seed' (finish with seed <= target) */
  target?: number;
  text: string;
  /** Set once the season is graded */
  met?: boolean;
  resultText?: string;
}

export interface HallOfFameEntry {
  playerId: string;
  name: string;
  position: Position;
  retiredYear: number;
  peakOverall: number;
  careerGames: number;
  careerPoints: number;
  careerRebounds: number;
  careerAssists: number;
  mvps: number;
  finalsMvps: number;
  championships: number;
  teamId: string | null;
  jerseyNumber?: number;
}

export interface Milestone {
  icon: string;
  title: string;
  detail?: string;
  seasonYear?: number;
}

export interface LeagueNewsItem {
  text: string;
  seasonYear: number;
  /** Regular-season game day or playoff day when relevant */
  gameDay?: number;
}

/** A CPU team proactively offering a trade to the user's team. */
export interface PendingTradeOffer {
  id: string;
  /** The CPU team making the offer */
  fromTeamId: string;
  /** The user's team */
  toTeamId: string;
  /** Player ids the CPU team sends to the user */
  cpuPlayerIds: string[];
  /** Player ids the user team sends to the CPU team */
  userPlayerIds: string[];
  cpuPickIds: string[];
  userPickIds: string[];
  /** Protections the CPU attaches to its own outgoing first-round picks */
  pickProtections?: Record<string, PickProtection>;
  /** Swap rights the CPU grants on its own first-round picks (pickId -> holder team id) */
  pickSwaps?: Record<string, string>;
  createdGameDay: number;
}

/** A player awaiting waiver clearance or a CPU claim (user-initiated waivers). */
export interface WaiverEntry {
  playerId: string;
  formerTeamId: string;
  waivedGameDay: number;
  expiresGameDay: number;
}

/**
 * What the trade market knows about one draft class: its final pick order once
 * the lottery has run, and how strong the class is (1 = average class).
 */
export interface DraftPickMarket {
  /** Draft year the order and class belong to */
  draftYear: number;
  /** Final order for that draft (lottery, protections and swaps applied) */
  order?: DraftPick[];
  /** Class strength multiplier on pick value (1 = average class) */
  classStrength: number;
}

/** Preview of the next rookie class, shown in League > Draft and used by the draft. */
export interface DraftPreview {
  /** Draft year the class belongs to (seasonYear + 1) */
  draftYear: number;
  /** Prospects in the class (the draft uses these exact players) */
  prospects: Player[];
}

export interface LeagueSnapshot {
  /** Storage schema version; absent on old saves and treated as 0. */
  schemaVersion?: number;
  league: LeagueState;
  teams: Team[];
  players: Player[];
  schedule: ScheduledGame[];
  /** League-wide news ticker, newest first (capped) */
  news?: LeagueNewsItem[];
  /** Key of the newest news item the user has viewed (unread badge watermark) */
  newsSeenKey?: string;
  /** Player ids the user has starred on their watchlist (roster screen) */
  watchlistIds?: string[];
  /** Future draft picks (3 years out, Rounds 1 & 2) */
  futurePicks?: FutureDraftPick[];
  /** Own-pick slots of the last two 3-2-1 lottery draws (for consecutive-pick restrictions) */
  lotteryHistory?: LotteryHistoryEntry[];
  userTeamId: string;
  lastSyncedAt: string;
  /** Cloud `rev` of the last pulled/pushed league row (optimistic concurrency) */
  cloudRev?: number;
  history?: SeasonHistoryEntry[];
  hallOfFame?: HallOfFameEntry[];
  /** Present once the regular season ends; cleared when the next season starts */
  playoffs?: PlayoffState | null;
  /** Present from the end of the playoffs until the next season starts */
  offseason?: OffseasonState | null;
  /** An unanswered CPU trade offer to the user's team (cleared on accept/decline/new season) */
  pendingTradeOffer?: PendingTradeOffer | null;
  pendingTradeOffers?: PendingTradeOffer[];
  /** Players on the waiver wire, processed daily during the regular season */
  waivers?: WaiverEntry[];
  /** The user's goals for the current season (optional for old saves) */
  seasonGoals?: SeasonGoal[];
  /** User scouting visits, keyed by prospect id. */
  prospectScouting?: Record<string, { visits: number; lastWindow: number }>;
  /** Upcoming draft class preview (optional for old saves; created at season start) */
  draftPreview?: DraftPreview | null;
  /** Completed user trades, newest first (optional for old saves) */
  tradeHistory?: TradeHistoryEntry[];
  /**
   * User offers to CPU teams waiting for the next simulated day. The CPU
   * resolves them at day start (best offer first, conflicting assets blocked).
   * Optional for old saves.
   */
  pendingCpuTrades?: PendingCpuTrade[];
  /** User-to-user trade proposals waiting for the receiving GM's answer. */
  pendingUserTrades?: PendingUserTrade[];
  /** One-time alerts for push delivery (e.g. a proposed trade was accepted). */
  leagueAlerts?: LeagueAlert[];
  pendingThreeTeamTrades?: PendingThreeTeamTrade[];
  /** Recent shared game results for leagues advanced by the scheduled clock. */
  sharedBoxScores?: Record<string, import('./simulateGame').GameSimulationResult>;
}

/** A three-team proposal awaiting GM responses and the next league tick. */
export interface PendingThreeTeamTrade {
  id: string;
  proposerTeamId: string;
  teamIds: [string, string, string];
  legs: { fromTeamId: string; toTeamId: string; playerIds: string[]; pickIds: string[] }[];
  pickProtections?: Record<string, PickProtection>;
  pickSwaps?: Record<string, string>;
  approvedTeamIds: string[];
  submittedAt: string;
  seasonYear: number;
}

/** A one-time league alert queued for the recipient team's device push. */
export interface LeagueAlert {
  id: string;
  /** Team that should receive the notification (the trade proposer). */
  teamId: string;
  kind: 'trade-accepted' | 'trade-declined';
  title: string;
  body: string;
  createdAt: string;
}

/** A trade offer from one user-controlled team to another, pending accept/reject. */
export interface PendingUserTrade {
  id: string;
  /** Proposing user team */
  fromTeamId: string;
  /** Receiving user team */
  toTeamId: string;
  fromPlayerIds: string[];
  toPlayerIds: string[];
  fromPickIds: string[];
  toPickIds: string[];
  pickProtections?: Record<string, PickProtection>;
  pickSwaps?: Record<string, string>;
  createdGameDay: number;
  seasonYear: number;
  submittedAt: string;
}

/** A user-team trade offer to a CPU-controlled team, resolved at the next day sim. */
export interface PendingCpuTrade {
  id: string;
  /** User-controlled team that submitted the offer */
  fromTeamId: string;
  /** CPU-controlled team receiving the offer */
  toTeamId: string;
  /** Player ids sent by the offering team */
  fromPlayerIds: string[];
  /** Player ids sent by the CPU team */
  toPlayerIds: string[];
  /** Draft pick ids sent by the offering team */
  fromPickIds: string[];
  /** Draft pick ids sent by the CPU team */
  toPickIds: string[];
  pickProtections?: Record<string, PickProtection>;
  pickSwaps?: Record<string, string>;
  /** ISO time the offer was submitted (tie-break: earlier first) */
  submittedAt: string;
  /** Game day the offer was created on */
  createdGameDay: number;
  seasonYear: number;
}

/** One completed trade involving the user's team, for the Trade history log. */
export interface TradeHistoryEntry {
  id: string;
  seasonYear: number;
  gameDay: number;
  /** Short summary of the assets exchanged */
  summary: string;
  /** Two-team or three-team deal */
  kind: 'two-team' | 'three-team';
}

export type OffseasonPhase = 'resign' | 'lottery' | 'draft' | 'freeAgency';

export interface OffseasonProgressionEntry {
  playerId: string;
  name: string;
  teamId: string | null;
  age: number;
  before: number;
  after: number;
}

export interface OffseasonRetirement {
  name: string;
  age: number;
  overall: number;
  teamId: string | null;
}

export interface OffseasonReport {
  /** Biggest league-wide overall gains / drops */
  risers: OffseasonProgressionEntry[];
  fallers: OffseasonProgressionEntry[];
  /** Every player on the user's team, with their change */
  userTeam: OffseasonProgressionEntry[];
  /** Progression for every team, keyed by team id (shared leagues resolve the viewer's team) */
  teamProgression?: Record<string, OffseasonProgressionEntry[]>;
  /** Highest-rated retirees (max 10) */
  retired: OffseasonRetirement[];
  retiredCount: number;
}

export interface DraftPick {
  /** Overall pick number */
  pick: number;
  /** Active team selecting with this pick */
  teamId: string;
  /** Team whose record/lottery determined this pick slot */
  originalTeamId?: string;
  round?: 1 | 2;
  playerId: string | null;
}

export interface LotteryResult {
  teamId: string;
  pick: number;
  /** Where the team would have picked without the lottery (1 = worst record) */
  seedBefore: number;
}

export interface LotteryHistoryEntry {
  draftYear: number;
  /** Own-pick slot of each lottery team (original team, after the draw and pick floors) */
  slots: { teamId: string; pick: number }[];
}

export interface FreeAgentOffer {
  playerId: string;
  /** Claimed team making the offer in a shared league. */
  teamId?: string;
  /** Annual salary offered */
  salary: number;
  years: number;
  /** Offer includes a no-trade clause (priced in via the NTC premium) */
  noTrade?: boolean;
}

export interface OffseasonState {
  /** The season that just ended */
  seasonYear: number;
  phase: OffseasonPhase;
  report: OffseasonReport;
  /** Players (any team) whose contracts ended and who are awaiting a decision */
  expiringPlayerIds: string[];
  /**
   * Legacy saves only: pending player-option decisions from before player
   * options resolved automatically in beginOffseason. Cleared in advanceToDraft.
   */
  playerOptionIds?: string[];
  /** User-team players whose final-year team option awaits a decision */
  teamOptionIds?: string[];
  /** Undrafted prospects (kept out of the free-agent pool until the draft ends) */
  prospects: Player[];
  draftOrder: DraftPick[];
  /** Shared deadline for the current live draft pick. */
  draftClock?: { pick: number; deadline: string };
  /** CPU draft-day trades already ran for this draft (runs once, before pick 1). */
  draftDayCpuTradesRun?: boolean;
  lottery: LotteryResult[];
  freeAgencyDay: number;
  freeAgencyDays: number;
  /** User offers awaiting the next free-agency day */
  userOffers?: FreeAgentOffer[];
  /** Transaction log, newest first */
  news: string[];
}

export interface PlayoffStatLine {
  teamId: string;
  name: string;
  gp: number;
  min: number;
  pts: number;
  reb: number;
  ast: number;
  stl: number;
  blk: number;
}

export interface PlayoffGame {
  /** Key into the box score map (e.g. `po-2026-E-R1-1-g3`) */
  gameId: string;
  gameNumber: number;
  gameDay: number;
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number;
  awayScore: number;
  overtimes?: number;
  forfeit?: boolean;
  winnerId: string;
}

export interface PlayoffSeries {
  id: string;
  /** 0 = Play-In (single game), 1-4 = playoff rounds (best-of-7) */
  round: 0 | 1 | 2 | 3 | 4;
  conference: 'East' | 'West' | 'Finals';
  /** Position within the round (top of the bracket = 0) */
  slot: number;
  /** The team with home-court advantage */
  highSeedId: string;
  lowSeedId: string;
  /** Conference seed numbers (1-8) */
  highSeedNum?: number;
  lowSeedNum?: number;
  highWins: number;
  lowWins: number;
  games: PlayoffGame[];
  /** Per-player totals for this series, keyed by player id */
  playerStats: Record<string, PlayoffStatLine>;
  winnerId: string | null;
}

export interface PlayoffState {
  seasonYear: number;
  /** The round currently being played (0 = Play-In, 1-4 = playoff rounds) */
  round: 0 | 1 | 2 | 3 | 4;
  /** Conference seed number by team id */
  seeds: Record<string, number>;
  series: PlayoffSeries[];
  championId: string | null;
  finalsMvp?: {
    playerId: string;
    name: string;
    teamId: string;
    statsLine: string;
  };
}

export type TeamLogoShape =
  | 'shield'
  | 'circle'
  | 'diamond'
  | 'hexagon'
  | 'octagon'
  | 'triangle'
  | 'star'
  | 'banner';

export interface TeamLogoConfig {
  primaryColor: string;
  secondaryColor: string;
  shape: TeamLogoShape;
  monogram: string;
}

/**
 * Team coaching style, 0-100 per axis (50 = league average).
 * All three axes are roster-dependent — see teamStyle.ts for the fit model.
 * pace: higher = more possessions; best with young, fast, high-stamina rosters
 * threePointRate: higher = more perimeter-oriented shot diet; needs shooting
 * defensiveScheme: lower = protect the paint, higher = protect the perimeter
 * defStyle: named defensive scheme (switch/drop/blitz/zone) — the dial is the
 *   magnitude, the style picks the flavor (zone sags, blitz traps, etc.)
 */
export type OffensiveSchemeStyle = 'pace-space' | 'motion' | 'pnr' | 'heliocentric';
export type DefensiveSchemeStyle = 'switch' | 'drop' | 'blitz' | 'zone';

export interface TeamStrategy {
  pace: number;
  threePointRate: number;
  defensiveScheme: number;
  /** Named offensive identity — drives scheme-specific sim modifiers. */
  offStyle?: OffensiveSchemeStyle;
  /** Named defensive identity — drives scheme-specific sim modifiers.
   *  Absent on legacy saves (sim falls back to the defensiveScheme dial). */
  defStyle?: DefensiveSchemeStyle;
}

/** In-season training focus for a team. 'none' (or absent) = no focus, so the team rests unless an intensity is picked; 'balanced' trains all three areas a little. */
export type TrainingFocus = 'none' | 'balanced' | 'offense' | 'defense' | 'athleticism';

/** In-season training intensity: how many players train and how hard. 'rest' = no extra gains and no extra fatigue. Absent = 'medium'. */
export type TrainingIntensity = 'rest' | 'low' | 'medium' | 'high';

/** Salary still owed to a waived player; counts against the cap until it runs out. */
export interface DeadMoneyEntry {
  playerId: string;
  annualSalary: number;
  yearsRemaining: number;
  /** Optional per-year dead money schedule (index 0 = current season). */
  salaryByYear?: number[];
}

/** Team intent for this season: contend, buy help, sell vets, or rebuild. */
export type FranchiseDirection = 'contending' | 'buying' | 'selling' | 'rebuilding';

export interface Team {
  /** CPU strategy persists across management cycles to reduce abrupt changes. */
  franchisePlan?: {
    direction: FranchiseDirection;
    pending?: FranchiseDirection;
    observations?: number;
  };
  id: string;
  ownerUserId: string | null;
  /** Expo push token for this franchise's draft alerts (multiplayer only). */
  draftPushToken?: string;
  lastActionAt?: string;
  lastActionSeasonYear?: number;
  lastActionGameDay?: number;
  cpuAutopilot?: boolean;
  city: string;
  name: string;
  abbreviation: string;
  conference: 'East' | 'West';
  wins: number;
  losses: number;
  logo: TeamLogoConfig;
  startingLineupIds: string[];
  strategy?: TeamStrategy;
  /** Jersey numbers retired by this franchise (HoF legends) */
  retiredNumbers?: number[];
  /** Mid-level exception consumed this season (one over-cap signing) */
  usedMidLevelException?: boolean;
  /** Traded player exception: salary room earned by taking back less than sent (one signing) */
  tradeExceptionAmount?: number;
  /** Waived contracts still paid against the cap (dropped when they expire or a claim is made) */
  deadMoney?: DeadMoneyEntry[];
  /** In-season training focus chosen by the team (absent = 'none', no focus) */
  trainingFocus?: TrainingFocus;
  /** In-season training intensity (absent = 'medium') */
  trainingIntensity?: TrainingIntensity;
  /** Player ids this team has placed on its trade block (CPU teams pay attention) */
  tradeBlockIds?: string[];
  /** Ordered prospects used for automatic live draft picks. */
  draftWatchlistIds?: string[];
  /** Recent CPU offers sent to this team, used to avoid repeated targets. */
  cpuOfferMemory?: {
    seasonYear: number;
    gameDay: number;
    playerIds: string[];
  };
  /** Roles promised by the team this season; kept promises lift morale, broken ones hurt it. */
  rolePromises?: {
    playerId: string;
    role: 'starter' | 'sixthMan';
  }[];
}

export interface PlayerRatings {
  overall: number;
  potential: number;

  // Offense
  finishing: number; // Dunks & layups at the rim
  closeRange: number; // Paint shots, floaters, hooks & low-post moves
  midRange: number; // Stand-still, pull-up, & high post scoring
  threePoint: number;
  freeThrow: number;
  passing: number;
  ballHandling: number;
  offensiveRebounding: number;
  offenseIQ: number; // Offensive decision-making & consistency

  // Defense
  perimeterDefense: number;
  interiorDefense: number;
  steals: number;
  blocks: number;
  defensiveRebounding: number;
  defenseIQ: number; // Defensive positioning & consistency

  // Athleticism
  speed: number;
  strength: number;
  vertical: number;
  hustle: number;
  stamina: number;
  durability: number;
}

export interface Over36Terms {
  /** Cap hit charged in each season up to and including the age-36 season */
  capHit: number;
  /** Trailing contract years after age 36 (no cap hit in those seasons) */
  zeroYears: number;
}

export interface PlayerContract {
  /** Salary for the current season (same as `salaryByYear[0]` when a schedule is set). */
  annualSalary: number;
  yearsRemaining: number;
  playerOption: boolean;
  /**
   * Optional per-year salary schedule (index 0 = current season, length =
   * yearsRemaining). Use this for extensions: the current deal keeps its
   * price and the extension salary starts after it. When present, the 3%
   * yearly escalator does not change these exact amounts.
   */
  salaryByYear?: number[];
  /** Final season is a team option (the team decides whether to exercise it) */
  teamOption?: boolean;
  /**
   * Two-way contract: a low-cost development deal for a young player. The
   * player does not count toward the roster limit and cannot play in the
   * playoffs while on a two-way deal.
   */
  twoWay?: boolean;
  /**
   * Set on deals signed after the previous season ended (offseason re-signs,
   * free-agent signings, draft picks, CPU signings). Skips the next
   * start-of-season salary escalator once, so new deals play at the agreed salary.
   */
  signedThisOffseason?: boolean;
  /**
   * Over-36 rule terms (absent for normal contracts): when a 4+ year deal
   * includes seasons at age 37+, the salary for those late seasons is charged
   * against the cap in the earlier seasons instead (NBA deferred-compensation rule).
   */
  over36?: Over36Terms;
  /**
   * No-trade clause: the player must approve any trade destination. He
   * evaluates the receiving team's quality (record + roster strength) and
   * vetoes deals to situations worse than his current one.
   */
  noTrade?: boolean;
}

export interface SeasonStats {
  gamesPlayed: number;
  minutes: number;
  points: number;
  rebounds: number;
  assists: number;
  steals: number;
  blocks: number;
  turnovers: number;
  fgMade: number;
  fgAttempted: number;
  threePtMade: number;
  threePtAttempted: number;
  ftMade: number;
  ftAttempted: number;
}

export interface PlayerInjury {
  description: string;
  daysRemaining: number;
  /** True for injuries that end the player's season (e.g. a torn ACL) */
  seasonEnding?: boolean;
}

export interface InjuryHistoryEntry {
  description: string;
  daysOut: number;
  seasonYear: number;
}

export interface PlayerAwards {
  mvps: number;
  finalsMvps: number;
  championships: number;
  /** Optional so saves from before expanded awards still typecheck */
  roy?: number;
  dpoy?: number;
  allStar?: number;
  allNba?: number;
}

export type PlayerMotivation = 'money' | 'winning' | 'stats' | 'loyalty' | 'security';

export interface Player {
  /** CPU trade cooldown after a recent acquisition. */
  cpuTradeCooldown?: { seasonYear: number; throughDay: number };
  id: string;
  /** Null when the player is an unsigned free agent */
  teamId: string | null;
  firstName: string;
  lastName: string;
  position: Position;
  /** Optional second position the player can slide to (e.g. PG/SG). null = none. */
  secondaryPosition?: Position | null;
  /** Career-high overall rating, updated each offseason (absent on old saves). */
  peakOverall?: number;
  age: number;
  /** Completed seasons in the league (rookies are 0). Absent on old saves. */
  yearsPro?: number;
  heightInches: number;
  jerseyNumber: number;
  fatigue: number;
  rotationMinutes: number;
  ratings: PlayerRatings;
  /** Ratings at the start of the current season (offseason growth/decline is decided from these; absent on old saves). */
  seasonStartRatings?: PlayerRatings;
  contract: PlayerContract;
  seasonStats: SeasonStats;
  careerStats?: SeasonStats;
  awards?: PlayerAwards;
  injury?: PlayerInjury | null;
  /** Most recent injuries, newest last (capped) */
  injuryHistory?: InjuryHistoryEntry[];
  /** Games missed this season due to injury (reset each offseason) */
  gamesMissed?: number;
  /** Games left on a return-from-injury minutes ramp (2 when he first comes back) */
  injuryReturnGames?: number;
  /** True while the player is on the waiver wire (cannot be signed) */
  onWaivers?: boolean;
  /** Morale 0-100 (absent = 70). Updated each game day from role, wins and playing time. */
  morale?: number;
  /** Off-court priority that shapes morale, contract asks and free agency (absent = neutral). */
  motivation?: PlayerMotivation;
  /** Last club for free-agent continuity preferences. */
  lastTeamId?: string;
  /** Set when the team bought out this contract; he cannot re-sign with them that season */
  buyoutBlock?: { teamId: string; seasonYear: number };
}
