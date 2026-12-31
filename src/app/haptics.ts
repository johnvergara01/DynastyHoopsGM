/**
 * Small haptics facade. All calls are no-ops when the user turns haptics off
 * in Settings, and errors are swallowed (simulators and web may not support
 * haptics).
 */
import * as Haptics from 'expo-haptics';

let enabled = true;
let lastSelectionAt = 0;

/**
 * Shared controls and screen call sites can both ask for a selection tick for
 * the same tap. Suppress ticks that arrive within 90ms so the user feels one.
 */
const SELECTION_DEDUPE_MS = 90;

export function setHapticsEnabled(value: boolean): void {
  enabled = value;
}

export function hapticSelection(): void {
  if (!enabled) return;
  const now = Date.now();
  if (now - lastSelectionAt < SELECTION_DEDUPE_MS) return;
  lastSelectionAt = now;
  void Haptics.selectionAsync().catch(() => {});
}

export function hapticSuccess(): void {
  if (!enabled) return;
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
}
