/**
 * React Native Alert bridge for the plain AlertFn used by the persist
 * controller and startup helpers. Keeps react-native out of testable modules.
 */
import { Alert } from 'react-native';
import { alertSaveFailed as alertSaveFailedWith, type AlertFn } from './alerts';

export const appAlert: AlertFn = (title, message, buttons, options) => {
  Alert.alert(
    title,
    message,
    buttons?.map((button) => ({
      text: button.text,
      ...(button.style ? { style: button.style } : {}),
      onPress: button.onPress
        ? () => {
            void button.onPress?.();
          }
        : undefined,
    })),
    options
  );
};

/** One shared Save Failed alert (kept as a one-argument helper for call sites). */
export function alertSaveFailed(error?: string): void {
  alertSaveFailedWith(appAlert, error);
}
