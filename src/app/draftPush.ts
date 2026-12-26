import { Platform } from 'react-native';
import Constants from 'expo-constants';

export async function getDraftPushToken(): Promise<string> {
  if (Platform.OS === 'web') throw new Error('Push notifications require a native development or production build.');
  const Notifications = await import('expo-notifications');
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('draft', { name: 'Live draft', importance: Notifications.AndroidImportance.HIGH });
  }
  const permission = await Notifications.requestPermissionsAsync();
  if (permission.status !== 'granted') throw new Error('Notification permission was not granted.');
  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID ??
    Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) throw new Error('This build needs an Expo project ID for push delivery.');
  return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
}
