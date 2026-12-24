/**
 * Small haptics facade. All calls are no-ops when the user turns haptics off
 * in Settings, and errors are swallowed (simulators and web may not support
 * haptics).
 */
import * as Haptics from 'expo-haptics';

let enabled = true;

export function setHapticsEnabled(value: boolean): void {
  enabled = value;
}

export function hapticSelection(): void {
  if (!enabled) return;
  void Haptics.selectionAsync().catch(() => {});
}

export function hapticSuccess(): void {
  if (!enabled) return;
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
}
