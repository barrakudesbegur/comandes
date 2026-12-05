import * as Application from 'expo-application';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router, type Href } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { MemberPushData } from '@comandes/contract';

import { api, type MemberPushData as PushData } from '@/api';
import { t } from '@/strings';

import { EXPO_PROJECT_ID } from './expo-project.ts';
import { storage, storageKeys } from './storage.ts';

/**
 * Push for members (domain.md › Notifications): «La comanda 12 de la taula 🌵 està llesta» to the members of its
 * tables, low stock to managers, new orders to a station's tablet.
 *
 * - Registering asks for permission and sends this device's tokens to `PUT /me/push-token`: its own (APNs or FCM),
 *   which the API sends to directly (ADR 0016), and Expo's, the standby the API falls back to until the cut on 28 Dec
 *   (`PUSH_SENDER=expo`, docs/plan-expo-cloud.md). One call carries both; neither can stop the other.
 * - A token Apple or Google rolls while the app runs is sent again.
 * - Tapping a notification opens the screen it's about. Stale ones clear themselves (notices.ts).
 * - The web has no member push: it does nothing there.
 */
const ORDERS_CHANNEL = 'orders';

export function pushAvailable(): boolean {
  return Platform.OS !== 'web' && Device.isDevice;
}

/** Shows pushes that arrive while the app is open as a banner, with sound: a ready order shouldn't wait. */
export function configureNotifications(): void {
  if (Platform.OS === 'web') return;
  Notifications.setNotificationHandler({
    handleNotification: () =>
      Promise.resolve({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

type PushTokenBody = Parameters<typeof api.me.setPushToken>[0]['body'];
type DeviceToken = NonNullable<PushTokenBody['device']>;

/** The device's own token as the API takes it, or undefined (no FCM in development builds, no bundle id). */
async function deviceToken(): Promise<DeviceToken | undefined> {
  const token = await Notifications.getDevicePushTokenAsync();
  const appId = Application.applicationId;
  if (typeof token.data !== 'string' || appId === null) return undefined;
  if (Platform.OS === 'android') return { provider: 'fcm', token: token.data, appId };
  // Development-signed builds push through Apple's sandbox. TestFlight and the App Store have no embedded profile
  // (null), and push in production, as Expo's own client decides.
  const environment = await Application.getIosPushNotificationServiceEnvironmentAsync();
  return {
    provider: 'apns',
    token: token.data,
    appId,
    apnsEnvironment: environment === 'development' ? 'development' : 'production',
  };
}

/** The device token last sent, so the token listener only sends a new one. */
let sentDeviceToken: string | undefined;
/** A registration under way: asking for the token fires the token listener too (on iOS), which mustn't start another. */
let registering = false;

/**
 * Registers this device's tokens, asking for permission first unless `ask` is false (then it registers only when
 * permission is already granted). Resolves to whether pushes will arrive.
 */
export async function registerForPush(ask = true): Promise<boolean> {
  if (!pushAvailable()) return false;
  registering = true;
  try {
    return await register(ask);
  } finally {
    registering = false;
  }
}

async function register(ask: boolean): Promise<boolean> {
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
  const granted = current.granted || (ask && (await Notifications.requestPermissionsAsync()).granted);
  if (!granted) return false;
  const platform = Platform.OS === 'ios' ? 'ios' : 'android';

  // Expo's token, the standby, exactly as before the switch.
  let expo: string | undefined;
  let expoFailure: unknown;
  try {
    expo = (await Notifications.getExpoPushTokenAsync({ projectId: EXPO_PROJECT_ID })).data;
  } catch (error) {
    expoFailure = error;
  }

  // The device's own, on its own: nothing about it can stop Expo's from being sent.
  let device: DeviceToken | undefined;
  try {
    device = await deviceToken();
  } catch {
    // No native token (no Firebase in development builds, or Apple didn't answer): Expo's carries pushes meanwhile.
  }
  if (device !== undefined) {
    try {
      await api.me.setPushToken({ body: { ...(expo === undefined ? {} : { token: expo }), platform, device } });
      sentDeviceToken = device.token;
      return true;
    } catch (error) {
      // An API that doesn't take device tokens yet, or refuses this one: Expo's still goes on its own, below.
      if (expo === undefined) throw error;
    }
  }
  if (expo === undefined) throw expoFailure;
  await api.me.setPushToken({ body: { token: expo, platform } });
  return true;
}

/** Perfil › Avisos: on unless this device turned them off. */
export function pushEnabled(): boolean {
  return storage.getBoolean(storageKeys.pushEnabled) !== false;
}

/**
 * Turns this device's pushes on (asks for permission and registers the tokens) or off (unregisters it from Apple or
 * Google, so nothing reaches it, through Expo or not). Resolves to whether pushes are on now.
 */
export async function setPushEnabled(on: boolean): Promise<boolean> {
  storage.set(storageKeys.pushEnabled, on);
  if (!pushAvailable()) return false;
  if (!on) {
    await Notifications.unregisterForNotificationsAsync().catch(() => undefined);
    return false;
  }
  const granted = await registerForPush().catch(() => false);
  if (!granted) storage.set(storageKeys.pushEnabled, false);
  return granted;
}

/**
 * Where a push takes you. A ready delivery opens Per portar with that order picked (W7); a new order the bar view.
 */
export function pushDestination(data: PushData): Href {
  switch (data.kind) {
    case 'order.ready':
    case 'order.taken':
      return { pathname: '/[eventId]/per-portar', params: { eventId: data.eventId, orderId: data.orderId } };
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
 * signed-in layout. `ask` is `asksForPushAtSignIn`: false leaves the question to the Tap to Pay setup.
 */
export function usePushNotifications(enabled: boolean, ask: boolean): void {
  useEffect(() => {
    if (!enabled || !pushAvailable()) return undefined;
    if (pushEnabled()) {
      void registerForPush(ask).catch(() => {
        // No permission or no network: pushes are a bonus; the live socket still updates the app while it's open.
      });
    }
    route(Notifications.getLastNotificationResponse());
    const responses = Notifications.addNotificationResponseReceivedListener(route);
    // Apple or Google rolled this device's token: send the new one.
    const tokens = Notifications.addPushTokenListener((token) => {
      if (registering || !pushEnabled() || typeof token.data !== 'string' || token.data === sentDeviceToken) return;
      void registerForPush(false).catch(() => undefined);
    });
    return () => {
      responses.remove();
      tokens.remove();
    };
  }, [enabled, ask]);
}
