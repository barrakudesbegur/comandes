import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';

import { storage, storageKeys } from '@/platform/storage';

/**
 * Apple's review guide, 5.12: when a Tap to Pay payment doesn't go through after the member left the app (Apple's
 * screen closes when the app goes to the background, and a bank's answer can come while it's away), a local
 * notification says so, since the member never saw the result. Local only: nothing leaves the phone. The permission
 * is asked when Tap to Pay is set up (the announcement, the settings), never in the middle of a sale.
 */
export function appInForeground(): boolean {
  return AppState.currentState === 'active';
}

/** Shows the notice now, if the member allowed notifications. Never throws: it's a courtesy. */
export async function notifyNotCharged(title: string, body: string): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return;
    await Notifications.scheduleNotificationAsync({ content: { title, body, sound: 'default' }, trigger: null });
  } catch {
    // No notifications on this phone: the charge sheet still shows the result when the member comes back.
  }
}

/** Whether iOS or Android would still ask about notifications (never answered). False when it can't tell. */
export async function notificationsUndecided(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const current = await Notifications.getPermissionsAsync();
    return !current.granted && current.canAskAgain && current.status === Notifications.PermissionStatus.UNDETERMINED;
  } catch {
    return false;
  }
}

/** Asks for permission once, if it was never asked, so the notice above can show later. */
export async function askNotificationPermission(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted || !current.canAskAgain) return;
    await Notifications.requestPermissionsAsync();
  } catch {
    // The member can still turn them on in the phone's settings.
  }
}

/** How long after an iPhone first can take Tap to Pay its launch notification comes. */
const LAUNCH_NOTICE_DELAY_S = 15 * 60;

/**
 * Apple's review guide, 3.3 and 6.3: a one-time notification to every eligible member, with Apple's push copy
 * (strings.ts › intro.notice*). Local and once per device, some minutes after the phone first could take Tap to Pay
 * on iPhone, so it doesn't land on top of the announcement itself. Nothing when notifications aren't allowed yet: it
 * tries again after the announcement asks for them.
 */
export async function scheduleLaunchNotice(title: string, body: string): Promise<void> {
  if (Platform.OS !== 'ios' || storage.getBoolean(storageKeys.tapToPayNotice) === true) return;
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return;
    storage.set(storageKeys.tapToPayNotice, true);
    await Notifications.scheduleNotificationAsync({
      content: { title, body },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: LAUNCH_NOTICE_DELAY_S },
    });
  } catch {
    // A courtesy: the announcement already told them.
  }
}
