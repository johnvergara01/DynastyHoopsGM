/**
 * Single-player sim reminders: when "Sim while away" is enabled for a local
 * (non-cloud) league, one local notification is scheduled for the league's
 * next sim timestamp. Tapping it opens the app, where the normal foreground
 * catch-up advances the missed game days. The reminder is rescheduled after
 * every sim day because nextSimTimestamp moves forward each time.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { getSeasonPhase } from '../engine/playoffs';
import type { LeagueSnapshot } from '../engine/types';

const REMINDER_ID_KEY = 'dynastyhoopsgm:sim-reminder-id';
const CHANNEL_ID = 'sim-reminders';

let channelReady = false;

async function ensureChannel(): Promise<void> {
  if (channelReady || Platform.OS !== 'android') return;
  channelReady = true;
  try {
    const Notifications = await import('expo-notifications');
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Sim reminders',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  } catch {
    channelReady = false;
  }
}

function reminderBody(snapshot: LeagueSnapshot): string | null {
  switch (getSeasonPhase(snapshot)) {
    case 'regular':
      return 'Your next game day is here — tap to sim.';
    case 'playoffs':
      return 'Playoff basketball is here — tap to see the results.';
    case 'offseason':
      return 'The offseason is waiting — tap to continue.';
    default:
      return null;
  }
}

async function cancelScheduled(): Promise<void> {
  try {
    const Notifications = await import('expo-notifications');
    const raw = await AsyncStorage.getItem(REMINDER_ID_KEY);
    if (raw) {
      await Notifications.cancelScheduledNotificationAsync(raw);
      await AsyncStorage.removeItem(REMINDER_ID_KEY);
    }
  } catch {
    // Notification cleanup must never break the app.
  }
}

/** A sim reminder is only useful when a local league sims while the player is away. */
export function simReminderEnabled(isLocal: boolean, autoSimWhileAway: boolean): boolean {
  return isLocal && autoSimWhileAway;
}

/**
 * Reconciles the pending sim reminder with the current league state. Call
 * after the snapshot or the auto-sim setting changes; it is cheap when
 * nothing needs to change (still one storage read + possible cancel).
 */
export async function syncSimReminder(
  snapshot: LeagueSnapshot | null,
  enabled: boolean
): Promise<void> {
  if (!enabled || !snapshot || snapshot.players.length === 0) {
    await cancelScheduled();
    return;
  }
  const next = snapshot.league.nextSimTimestamp;
  const when = next ? new Date(next).getTime() : NaN;
  const body = reminderBody(snapshot);
  // No phase to announce, or the sim is already due (catch-up runs on open).
  if (!body || !Number.isFinite(when) || when <= Date.now() + 30_000) {
    await cancelScheduled();
    return;
  }

  try {
    const Notifications = await import('expo-notifications');
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      await cancelScheduled();
      return;
    }
    await ensureChannel();
    // Replace any stale reminder for a previous league/day first.
    await cancelScheduled();
    const team = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
    const label = team ? `${team.city} ${team.name}` : 'Your league';
    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Dynasty Hoops GM',
        body: `${label}: ${body}`,
        data: { type: 'sim-reminder' },
        ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(when),
      },
    });
    await AsyncStorage.setItem(REMINDER_ID_KEY, id);
  } catch {
    // Scheduling is best-effort; the sim itself never depends on it.
  }
}

/** Requests notification permission; call when the user enables sim reminders. */
export async function requestSimReminderPermission(): Promise<boolean> {
  try {
    const Notifications = await import('expo-notifications');
    await ensureChannel();
    const { status: existing } = await Notifications.getPermissionsAsync();
    if (existing === 'granted') return true;
    const { status } = await Notifications.requestPermissionsAsync();
    return status === 'granted';
  } catch {
    return false;
  }
}
