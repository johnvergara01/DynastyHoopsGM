/**
 * Alert text and button shapes shared by the app's persist/cloud flow.
 * Pure module (no React Native import) so the controller and its tests run
 * under Node; `alertAdapter.ts` supplies the React Native Alert bridge.
 */

export interface AlertButtonSpec {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void | Promise<void>;
}

export type AlertOptions = {
  cancelable?: boolean;
};

export type AlertFn = (
  title: string,
  message?: string,
  buttons?: AlertButtonSpec[],
  options?: AlertOptions
) => void;

/** One shared message for local-save failures after catch-up, pull or join. */
export function alertSaveFailed(alert: AlertFn, error?: string): void {
  alert(
    'Save Failed',
    `${error ?? 'Could not save the league on this device.'} The league is open, but progress may be lost if you close the app.`
  );
}

/** Save Failed / Storage Nearly Full alert for the persist queue (shown once). */
export function alertPersistSaveIssue(
  alert: AlertFn,
  result: { ok: boolean; warning?: string }
): void {
  if (!result.ok) {
    alert(
      'Save Failed',
      'This league could not be saved on this device — storage may be full. Your progress stays open, but it may be lost if you close the app.'
    );
  } else {
    alert(
      'Storage Nearly Full',
      `${result.warning} Free up device space or start a new league to keep saving.`
    );
  }
}
