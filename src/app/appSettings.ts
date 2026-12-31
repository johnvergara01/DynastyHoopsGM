/**
 * Local app preferences stored outside the league snapshot: haptics, high
 * contrast and large text. Theme mode keeps its own existing storage key.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { normalizeStarterDone } from './checklistState';

export interface AppSettings {
  haptics: boolean;
  highContrast: boolean;
  largeText: boolean;
  /** Tighter spacing on cards, buttons, chips, and tabs. */
  compact: boolean;
  /** Uses the user franchise colors for highlights instead of brand gold. */
  teamAccent: boolean;
  /** Stops multi-day sims early on trade offers, deadline, playoffs or injuries. */
  stopSimOnEvents: boolean;
  /** Simulates missed game days after 8 hours when away (local mode only; cloud/multiplayer is always on). */
  autoSimWhileAway: boolean;
  /** Local phone alerts for trade offers, injuries, sim results and next game. */
  smartNotifications: boolean;
  /** True once the first-run Hub tour has been finished or skipped. */
  hubTourSeen: boolean;
  /** True once the user has ever created or joined a league; hides the fresh-install How to Play button for good. */
  hasCreatedLeague: boolean;
  /** Adds text labels and borders so win/loss and goal results do not rely on color. */
  colorBlind: boolean;
  /** Debug: shows player and pick valuation numbers in the UI. */
  showValuations: boolean;
  /** Debug: shows numeric attribute ratings instead of letter grades. */
  showExactRatings: boolean;
  /** Debug: reveals true prospect ratings and potential. */
  revealHiddenInfo: boolean;
  /** Debug: shows trade acceptance reasons and value gap. */
  showTradeDetails: boolean;
  /** Debug: shows internal player and team ids. */
  showIds: boolean;
  /** Debug: shows simulation state details on the Hub. */
  showSimDetails: boolean;
  /** Debug: shows raw morale, rotation and injury numbers. */
  showPlayerNumbers: boolean;
  /** Debug: shows storage and sync details in Settings. */
  showStorageInfo: boolean;
  /** Debug: records recent actions to a log shown in Settings. */
  debugActionLog: boolean;
  /** Last trade partner picked per user team id (Trade screen remembers context). */
  tradePartners?: Record<string, string>;
  /** Local Hub checklist progress and dismissals keyed by league id. */
  onboardingChecklists?: Record<string, ChecklistState>;
}

export interface ChecklistState {
  starterDone?: string[];
  starterDismissed?: boolean;
  multiplayerDismissed?: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  haptics: true,
  highContrast: false,
  largeText: false,
  compact: false,
  teamAccent: true,
  stopSimOnEvents: true,
  autoSimWhileAway: false,
  smartNotifications: false,
  hubTourSeen: false,
  hasCreatedLeague: false,
  colorBlind: false,
  showValuations: false,
  showExactRatings: false,
  revealHiddenInfo: false,
  showTradeDetails: false,
  showIds: false,
  showSimDetails: false,
  showPlayerNumbers: false,
  showStorageInfo: false,
  debugActionLog: false,
  tradePartners: {},
  onboardingChecklists: {},
};

export const SETTINGS_STORAGE_KEY = 'dynastyhoopsgm-settings';

/** Keeps only string values from a stored team-id -> partner-id map. */
function parseTradePartners(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [teamId, partnerId] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof partnerId === 'string' && partnerId) out[teamId] = partnerId;
  }
  return out;
}

/** Keeps valid per-league Hub checklist state; bad entries are dropped. */
function parseOnboardingChecklists(raw: unknown): Record<string, ChecklistState> {
  const out: Record<string, ChecklistState> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [leagueId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!leagueId || !value || typeof value !== 'object') continue;
    const source = value as Record<string, unknown>;
    const entry: ChecklistState = {};
    if (Array.isArray(source.starterDone)) {
      const done = normalizeStarterDone(source.starterDone);
      if (done.length > 0) entry.starterDone = done;
    }
    if (typeof source.starterDismissed === 'boolean') {
      entry.starterDismissed = source.starterDismissed;
    }
    if (typeof source.multiplayerDismissed === 'boolean') {
      entry.multiplayerDismissed = source.multiplayerDismissed;
    }
    if (Object.keys(entry).length > 0) out[leagueId] = entry;
  }
  return out;
}

/** Parses stored settings; missing or malformed fields use their defaults. */
export function parseAppSettings(raw: string | null): AppSettings {
  if (!raw) return DEFAULT_APP_SETTINGS;
  try {
    const parsed = JSON.parse(raw) as Partial<AppSettings> | null;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_APP_SETTINGS;
    return {
      haptics: typeof parsed.haptics === 'boolean' ? parsed.haptics : DEFAULT_APP_SETTINGS.haptics,
      highContrast:
        typeof parsed.highContrast === 'boolean'
          ? parsed.highContrast
          : DEFAULT_APP_SETTINGS.highContrast,
      largeText:
        typeof parsed.largeText === 'boolean' ? parsed.largeText : DEFAULT_APP_SETTINGS.largeText,
      compact:
        typeof parsed.compact === 'boolean' ? parsed.compact : DEFAULT_APP_SETTINGS.compact,
      teamAccent:
        typeof parsed.teamAccent === 'boolean'
          ? parsed.teamAccent
          : DEFAULT_APP_SETTINGS.teamAccent,
      stopSimOnEvents:
        typeof parsed.stopSimOnEvents === 'boolean'
          ? parsed.stopSimOnEvents
          : DEFAULT_APP_SETTINGS.stopSimOnEvents,
      autoSimWhileAway:
        typeof parsed.autoSimWhileAway === 'boolean'
          ? parsed.autoSimWhileAway
          : DEFAULT_APP_SETTINGS.autoSimWhileAway,
      smartNotifications:
        typeof parsed.smartNotifications === 'boolean'
          ? parsed.smartNotifications
          : DEFAULT_APP_SETTINGS.smartNotifications,
      hubTourSeen:
        typeof parsed.hubTourSeen === 'boolean'
          ? parsed.hubTourSeen
          : DEFAULT_APP_SETTINGS.hubTourSeen,
      hasCreatedLeague:
        typeof parsed.hasCreatedLeague === 'boolean'
          ? parsed.hasCreatedLeague
          : DEFAULT_APP_SETTINGS.hasCreatedLeague,
      colorBlind:
        typeof parsed.colorBlind === 'boolean'
          ? parsed.colorBlind
          : DEFAULT_APP_SETTINGS.colorBlind,
      showValuations:
        typeof parsed.showValuations === 'boolean'
          ? parsed.showValuations
          : DEFAULT_APP_SETTINGS.showValuations,
      showExactRatings:
        typeof parsed.showExactRatings === 'boolean'
          ? parsed.showExactRatings
          : DEFAULT_APP_SETTINGS.showExactRatings,
      revealHiddenInfo:
        typeof parsed.revealHiddenInfo === 'boolean'
          ? parsed.revealHiddenInfo
          : DEFAULT_APP_SETTINGS.revealHiddenInfo,
      showTradeDetails:
        typeof parsed.showTradeDetails === 'boolean'
          ? parsed.showTradeDetails
          : DEFAULT_APP_SETTINGS.showTradeDetails,
      showIds:
        typeof parsed.showIds === 'boolean' ? parsed.showIds : DEFAULT_APP_SETTINGS.showIds,
      showSimDetails:
        typeof parsed.showSimDetails === 'boolean'
          ? parsed.showSimDetails
          : DEFAULT_APP_SETTINGS.showSimDetails,
      showPlayerNumbers:
        typeof parsed.showPlayerNumbers === 'boolean'
          ? parsed.showPlayerNumbers
          : DEFAULT_APP_SETTINGS.showPlayerNumbers,
      showStorageInfo:
        typeof parsed.showStorageInfo === 'boolean'
          ? parsed.showStorageInfo
          : DEFAULT_APP_SETTINGS.showStorageInfo,
      debugActionLog:
        typeof parsed.debugActionLog === 'boolean'
          ? parsed.debugActionLog
          : DEFAULT_APP_SETTINGS.debugActionLog,
      tradePartners: parseTradePartners(parsed.tradePartners),
      onboardingChecklists: parseOnboardingChecklists(parsed.onboardingChecklists),
    };
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

export async function loadAppSettings(): Promise<AppSettings> {
  try {
    return parseAppSettings(await AsyncStorage.getItem(SETTINGS_STORAGE_KEY));
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

export async function saveAppSettings(settings: AppSettings): Promise<void> {
  try {
    await AsyncStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // A failed preference write must never block the app.
  }
}
