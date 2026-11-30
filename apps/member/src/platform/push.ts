import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router, type Href } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { MemberPushData } from '@comandes/contract';

import { api, type MemberPushData as PushData } from '@/api';
import { t } from '@/strings';

/**
 * Push for members (domain.md › Notifications): «La comanda 12 de la taula 🌵 està llesta» to the members of its
 * tables, low stock to managers, new orders to a station's tablet.
 *
 * - Registering asks for permission, gets this device's Expo push token and sends it to `PUT /me/push-token`. It needs
 *   an EAS project id (app.config.ts › extra.eas.projectId); until the project exists it does nothing.
 * - Tapping a notification opens the screen it's about.
 * - The web has no member push: it does nothing there.
 */
const ORDERS_CHANNEL = 'orders';

function projectId(): string | undefined {
  const fromConfig: unknown = Constants.expoConfig?.extra?.['eas'];
  if (
    typeof fromConfig === 'object' &&
    fromConfig !== null &&
    'projectId' in fromConfig &&
    typeof fromConfig.projectId === 'string'
  ) {
    return fromConfig.projectId;
  }
  return Constants.easConfig?.projectId;
}

export function pushAvailable(): boolean {
  return Platform.OS !== 'web' && Device.isDevice && projectId() !== undefined;
}

/** Shows pushes that arrive while the app is open as a banner, with sound: a ready order shouldn't wait. */
export function configureNotifications(): void {
  if (Platform.OS === 'web') return;
  Notifications.setNotificationHandler({
    handleNotification: () =>
      Promise.resolve({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

/** Asks for permission and registers the token. Resolves to whether pushes will arrive. */
export async function registerForPush(): Promise<boolean> {
  const id = projectId();
  if (Platform.OS === 'web' || !Device.isDevice || id === undefined) return false;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(ORDERS_CHANNEL, {
      name: t.push.channelOrders,
      description: t.push.channelOrdersDetail,
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
      vibrationPattern: [0, 180, 80, 180],
    });
  }
  const current = await Notifications.getPermissionsAsync();
  const granted = current.granted || (await Notifications.requestPermissionsAsync()).granted;
  if (!granted) return false;
  const token = await Notifications.getExpoPushTokenAsync({ projectId: id });
  await api.me.setPushToken({
    body: { token: token.data, platform: Platform.OS === 'ios' ? 'ios' : 'android' },
  });
  return true;
}

/** Where a push takes you. W7 and W8 can point these at more precise screens as they build them. */
export function pushDestination(data: PushData): Href {
  switch (data.kind) {
    case 'order.ready':
    case 'order.taken':
      return { pathname: '/[eventId]/per-portar', params: { eventId: data.eventId } };
    case 'order.placed':
      return { pathname: '/[eventId]/bar', params: { eventId: data.eventId } };
    case 'stock.low':
    case 'stock.soldOut':
      return { pathname: '/[eventId]/manage', params: { eventId: data.eventId } };
  }
}

function route(response: Notifications.NotificationResponse | null | undefined): void {
  if (response === null || response === undefined) return;
  const parsed = MemberPushData.safeParse(response.notification.request.content.data);
  if (!parsed.success) return;
  router.push(pushDestination(parsed.data));
}

/**
 * Registers once signed in, and routes notification taps, including the one that launched the app. Mount it in the
 * signed-in layout.
 */
export function usePushNotifications(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || !pushAvailable()) return undefined;
    void registerForPush().catch(() => {
      // No permission or no network: pushes are a bonus; the live socket still updates the app while it's open.
    });
    route(Notifications.getLastNotificationResponse());
    const subscription = Notifications.addNotificationResponseReceivedListener(route);
    return () => {
      subscription.remove();
    };
  }, [enabled]);
}
