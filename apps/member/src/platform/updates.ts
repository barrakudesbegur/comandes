import { usePathname } from 'expo-router';
import * as Updates from 'expo-updates';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { queryClient } from '@/api';
import { useTheme } from '@/theme';

import { canApplyNow, IDLE_ROUTES, shouldCheck } from './update-rules.ts';

/**
 * Over-the-air updates (EAS Update: app.config.ts › updates, docs/ops/mobile.md). A member is never interrupted:
 *
 * - Each cold start opens what's already on the phone and looks for a newer update in the background (expo-updates'
 *   own check, `checkAutomatically: 'ON_LOAD'`). A new one applies at the next cold start.
 * - Coming back to the foreground looks again, at most every `CHECK_EVERY_MS`, and downloads in the background.
 * - A downloaded update applies straight away only on the event picker, after `IDLE_MS` without a touch, with every
 *   change sent (update-rules.ts). Never mid-sale: during an event the picker skips to the open event, so a phone in
 *   use picks the update up when it next starts cold. And no update ships while an event is open (docs/ops/deploy.md).
 *
 * Off where expo-updates is: the web, development builds on Metro, and builds without an EAS project.
 */
const POLL_MS = 1_000;

// expo-updates has just looked at launch, so the first foreground check waits its turn.
let lastCheck = Date.now();
let lastTouch = Date.now();

/** Call on every touch (the root layout does): an update never applies under a finger. */
export function noteActivity(): void {
  lastTouch = Date.now();
}

async function checkAndFetch(): Promise<void> {
  if (!shouldCheck(Date.now(), lastCheck)) return;
  lastCheck = Date.now();
  try {
    const check = await Updates.checkForUpdateAsync();
    if (check.isAvailable) await Updates.fetchUpdateAsync();
  } catch {
    // Offline, or the update server is unreachable: the next foreground tries again. Nothing for the member to do.
  }
}

/** Mount once, in the root layout. */
export function useOverTheAirUpdates(): void {
  const { isUpdatePending } = Updates.useUpdates();
  const pathname = usePathname();
  const { colors } = useTheme();

  useEffect(() => {
    if (!Updates.isEnabled) return undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkAndFetch();
    });
    return () => {
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!Updates.isEnabled || !isUpdatePending || !IDLE_ROUTES.has(pathname)) return undefined;
    // Arriving on the picker counts as a touch: the idle time starts now.
    noteActivity();
    const timer = setInterval(() => {
      const ready = canApplyNow({
        pending: true,
        pathname,
        active: AppState.currentState === 'active',
        now: Date.now(),
        lastTouch,
        // TanStack Query 5 counts paused mutations as pending, so this includes changes waiting for the network.
        unsent: queryClient.isMutating(),
      });
      if (!ready) return;
      clearInterval(timer);
      // The reload screen is the theme's ground with a grape spinner, so the swap reads as a blink, not a crash.
      Updates.reloadAsync({
        reloadScreenOptions: {
          backgroundColor: colors.bg,
          fade: true,
          spinner: { enabled: true, color: colors.primary },
        },
      }).catch(() => {
        // It stays on the update it runs; the next cold start applies the new one.
      });
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [isUpdatePending, pathname, colors.bg, colors.primary]);
}
