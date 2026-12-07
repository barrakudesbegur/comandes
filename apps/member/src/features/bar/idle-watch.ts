import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import type { EventId } from '@comandes/domain';

import { heldUpdates } from '@/platform/update-holds';
import { lastTouchAt } from '@/platform/updates';

import { IDLE_TICK_MS, idleTick, shouldPersistActive, startActiveAt } from './idle.ts';
import { clearActingMember, currentActingMember, markActingActive } from './stores.ts';

/**
 * Runs the idle rule (idle.ts) on a shared device while its bar view is mounted, which is always: it's the device's
 * home, and stays under whatever is pushed over it. It looks every few seconds, and at once when the app comes back to
 * the foreground, comparing timestamps rather than trusting a timer that slept.
 *
 * - A touch anywhere counts (the root layout notes every one, platform/updates.ts). On the web a mouse makes no touch
 *   event, so a pointer or a key down counts there too.
 * - Something open counts as activity and stops the clear: the holds that keep an update from reloading the app
 *   under a sheet, a dialog, a modal or a payment (platform/update-holds.ts) are exactly the flows not to break.
 * - The chip springs back to «Ningú» by itself (it's keyed by who acts). No toast: nobody is there to read it.
 */
export function useActingIdle(eventId: EventId, shared: boolean): void {
  useEffect(() => {
    if (!shared) return undefined;
    let lastActiveAt = startActiveAt(currentActingMember(eventId), Date.now());
    let persistedAt = lastActiveAt;
    let webTouchAt: number | undefined;

    const check = (): void => {
      const now = Date.now();
      const acting = currentActingMember(eventId);
      const picked = acting === undefined ? Number.NaN : Date.parse(acting.pickedAt);
      const touches = [lastTouchAt(), webTouchAt, Number.isNaN(picked) ? undefined : picked].filter(
        (at): at is number => at !== undefined,
      );
      const next = idleTick(lastActiveAt, {
        now,
        busy: heldUpdates() > 0,
        lastTouchAt: touches.length === 0 ? undefined : Math.max(...touches),
      });
      lastActiveAt = next.lastActiveAt;
      if (acting === undefined) return;
      if (next.clear) {
        clearActingMember(eventId);
        return;
      }
      if (shouldPersistActive(persistedAt, lastActiveAt)) {
        markActingActive(eventId, lastActiveAt);
        persistedAt = lastActiveAt;
      }
    };

    check();
    const timer = setInterval(check, IDLE_TICK_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    const noteWebTouch = (): void => {
      webTouchAt = Date.now();
    };
    const web = Platform.OS === 'web' && typeof window !== 'undefined';
    if (web) {
      window.addEventListener('pointerdown', noteWebTouch, { capture: true });
      window.addEventListener('keydown', noteWebTouch, { capture: true });
    }
    return () => {
      clearInterval(timer);
      subscription.remove();
      if (web) {
        window.removeEventListener('pointerdown', noteWebTouch, { capture: true });
        window.removeEventListener('keydown', noteWebTouch, { capture: true });
      }
    };
  }, [eventId, shared]);
}
