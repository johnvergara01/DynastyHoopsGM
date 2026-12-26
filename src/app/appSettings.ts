/**
 * Local app preferences stored outside the league snapshot: haptics, high
 * contrast and large text. Theme mode keeps its own existing storage key.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface AppSettings {
  haptics: boolean;
  highContrast: boolean;
  largeText: boolean;
  /** Stops multi-day sims early on trade offers, deadline, playoffs or injuries. */
  stopSimOnEvents: boolean;
  /** True once the first-run Hub tour has been finished or skipped. */
  hubTourSeen: boolean;
  /** Adds text labels and borders so win/loss and goal results do not rely on color. */
  colorBlind: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  haptics: true,
  highContrast: false,
  largeText: false,
  stopSimOnEvents: true,
  hubTourSeen: false,
  colorBlind: false,
};

export const SETTINGS_STORAGE_KEY = 'dynastyhoopsgm-settings';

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
      stopSimOnEvents:
        typeof parsed.stopSimOnEvents === 'boolean'
          ? parsed.stopSimOnEvents
          : DEFAULT_APP_SETTINGS.stopSimOnEvents,
      hubTourSeen:
        typeof parsed.hubTourSeen === 'boolean'
          ? parsed.hubTourSeen
          : DEFAULT_APP_SETTINGS.hubTourSeen,
      colorBlind:
        typeof parsed.colorBlind === 'boolean'
          ? parsed.colorBlind
          : DEFAULT_APP_SETTINGS.colorBlind,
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
