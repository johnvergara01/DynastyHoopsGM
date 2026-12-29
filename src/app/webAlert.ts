/**
 * React Native Web's Alert.alert is a no-op, so errors and confirm prompts
 * (join failures, remove-member notices, replace-league confirms) became
 * silent on web. Map message-only alerts to window.alert and action alerts to
 * window.confirm: OK runs the primary action, Cancel keeps the cancel/no-op
 * path. Native platforms keep React Native's Alert unchanged.
 */
import { Alert, Platform } from 'react-native';

interface WebAlertButton {
  text?: string;
  style?: 'default' | 'cancel' | 'destructive' | string;
  onPress?: () => void | Promise<void>;
}

let installed = false;

export function installWebAlertFallback(): void {
  if (installed || Platform.OS !== 'web' || typeof window === 'undefined') return;
  installed = true;
  const target = Alert as unknown as {
    alert: (
      title: string,
      message?: string,
      buttons?: WebAlertButton[],
      options?: { cancelable?: boolean }
    ) => void;
  };
  target.alert = (title, message, buttons) => {
    const body = [title, message].filter(Boolean).join('\n\n');
    const list = Array.isArray(buttons) ? buttons : [];
    const cancel = list.find((b) => b.style === 'cancel');
    const actions = list.filter((b) => b !== cancel);
    if (actions.length === 0) {
      window.alert(body);
      if (cancel?.onPress) void cancel.onPress();
      return;
    }
    // One action (with or without Cancel) maps cleanly to confirm. Multi-choice
    // prompts pick the first non-destructive action on OK; Cancel is always the
    // safe fallback.
    const primary =
      actions.find((b) => b.style !== 'destructive') ?? actions[0];
    if (window.confirm(body)) {
      if (primary?.onPress) void primary.onPress();
    } else if (cancel?.onPress) {
      void cancel.onPress();
    }
  };
}
