import { Platform } from 'react-native';
import Constants from 'expo-constants';

export async function getDraftPushToken(): Promise<string> {
  if (Platform.OS === 'web') throw new Error('Push notifications require a native development or production build.');
  const Notifications = await import('expo-notifications');
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('draft', { name: 'Live draft', importance: Notifications.AndroidImportance.HIGH });
    await Notifications.setNotificationChannelAsync('league', { name: 'League alerts', importance: Notifications.AndroidImportance.HIGH });
  }
  const permission = await Notifications.requestPermissionsAsync();
  if (permission.status !== 'granted') throw new Error('Notification permission was not granted.');
  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID ??
    Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) throw new Error('This build needs an Expo project ID for push delivery.');
  return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
}

/** Sends a test push through Expo's API to verify token + delivery end to end. */
export async function sendTestDraftPush(token: string): Promise<void> {
  if (Platform.OS === 'web') throw new Error('Push notifications require a native build.');
  const response = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      to: token,
      title: 'Dynasty Hoops GM',
      body: 'League alerts test — if you see this, notifications are working.',
      channelId: 'league',
      data: { kind: 'league-test' },
    }),
  });
  if (!response.ok) throw new Error('Push test request failed.');
  const result = (await response.json()) as { data?: { status?: string } };
  if (result.data?.status !== 'ok') throw new Error('Expo did not accept the test push.');
}


