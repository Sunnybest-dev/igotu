import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';
import { Linking, Platform } from 'react-native';
import { api } from './api';
import { API_URL } from './config';

/*
 * Alerts from people who made this user an emergency contact. The texts still go out:
 * a push can be late, or silenced by the phone.
 */
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

/** Must match the server. Android does not show a push for a channel the phone has not created. */
const CHANNEL = 'sos';
const LIVE_PAGES = `${new URL(API_URL).origin}/t/`;

export type PushState = 'on' | 'denied' | 'unavailable';

export const push = {
  /** Registers this phone for alerts. Asks for permission only when `ask` is set. */
  async register(ask: boolean): Promise<PushState> {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL, {
        name: 'Emergency alerts', description: 'When someone who added you as a contact needs help',
        importance: AndroidImportance.MAX, sound: 'default', vibrationPattern: [0, 600, 300, 600],
        lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
      });
    }
    let permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && ask && permission.canAskAgain) permission = await Notifications.requestPermissionsAsync();
    if (!permission.granted) return 'denied';
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return 'unavailable'; // the app was built without an EAS project
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    await api.setPushToken(data);
    return 'on';
  },
};

/** Tapping an alert opens that person's live status page. Only IGOT-U's own pages, never another address. */
export function openAlert(response: Notifications.NotificationResponse | null | undefined) {
  const url = response?.notification.request.content.data?.url;
  if (typeof url === 'string' && url.startsWith(LIVE_PAGES)) void Linking.openURL(url);
}
