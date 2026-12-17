import * as Application from 'expo-application';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router, type Href } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { MemberPushData } from '@comandes/contract';

import { api, newIdempotencyKey, type MemberPushData as PushData } from '@/api';
import { t } from '@/strings';

import { storage, storageKeys } from './storage.ts';

/**
 * Push for members (domain.md › Notifications): «La comanda 12 de la taula 🌵 està llesta» to the members of its
 * tables, low stock to managers, new orders to a station's tablet.
 *
 * - Registering asks for permission and sends this device's own token (APNs or FCM) to `PUT /me/push-token`. The
 *   API sends to Apple and Google directly (ADR 0016); nothing goes through Expo.
 * - A token Apple or Google rolls while the app runs is sent again.
 * - Tapping a notification opens the screen it's about. Stale ones clear themselves (notices.ts).
 * - Perfil › Prova els avisos sends this device a test push, end to end (`sendTestPush`).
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
  // Builds that once asked Expo for a push token left expo-notifications posting each new device token to Expo's
  // server. Nothing goes through Expo now (ADR 0016), so turn that off; it also cancels a post under way.
  void Notifications.setAutoServerRegistrationEnabledAsync(false).catch(() => undefined);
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
 * Registers this device's token, asking for permission first unless `ask` is false (then it registers only when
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
  const device = await deviceToken();
  // No token of its own (a development build without Firebase): no pushes reach it.
  if (device === undefined) return false;
  await api.me.setPushToken({ body: { platform, device } });
  sentDeviceToken = device.token;
  return true;
}

/** Perfil › Avisos: on unless this device turned them off. */
export function pushEnabled(): boolean {
  return storage.getBoolean(storageKeys.pushEnabled) !== false;
}

/**
 * Turns this device's pushes on (asks for permission and registers the token) or off (unregisters it from Apple or
 * Google, so nothing reaches it). Resolves to whether pushes are on now.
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
 * A test push goes nowhere: the app just opens where it was (most likely the profile it was sent from).
 */
export function pushDestination(data: PushData): Href | undefined {
  switch (data.kind) {
    case 'order.ready':
    case 'order.collect':
    case 'order.taken':
      return { pathname: '/[eventId]/per-portar', params: { eventId: data.eventId, orderId: data.orderId } };
    case 'order.placed':
      return { pathname: '/[eventId]/bar', params: { eventId: data.eventId } };
    case 'stock.low':
    case 'stock.soldOut':
      return { pathname: '/[eventId]/manage', params: { eventId: data.eventId } };
    case 'test':
      return undefined;
  }
}

function route(response: Notifications.NotificationResponse | null | undefined): void {
  if (response === null || response === undefined) return;
  const parsed = MemberPushData.safeParse(response.notification.request.content.data);
  if (!parsed.success) return;
  const destination = pushDestination(parsed.data);
  if (destination !== undefined) router.push(destination);
}

/** What a test push came to: the API's answer, or `denied` when this phone doesn't allow the app's notifications. */
export type TestPushOutcome = Awaited<ReturnType<typeof api.me.sendTestPush>>['outcome'] | 'denied';

/**
 * Perfil › Prova els avisos: a test push to this device (`POST /me/push-test`), through Apple or Google like every
 * other one. It shows as a banner even with the app open (`configureNotifications`).
 * - Online only, never queued: a test that arrives minutes later would only confuse. So it's a direct call, not a
 *   `defineMutation`, and nothing is shown optimistically (nothing changes); the button spins while it waits.
 * - The API has no token for this device: register it again (if the phone allows notifications) and ask once more.
 * - The token was dead (the API deleted it): register a new one for the next tap. The API allows one test push every
 *   10 s per device, and the dead one used it.
 */
export async function sendTestPush(): Promise<TestPushOutcome> {
  if (!pushAvailable()) return 'noToken';
  if (!(await Notifications.getPermissionsAsync()).granted) return 'denied';
  const ask = async (): Promise<TestPushOutcome> =>
    (await api.me.sendTestPush(undefined, { idempotencyKey: newIdempotencyKey() })).outcome;
  const first = await ask();
  if (first !== 'noToken' && first !== 'tokenGone') return first;
  const registered = await registerForPush(false).catch(() => false);
  return registered && first === 'noToken' ? ask() : first;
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
