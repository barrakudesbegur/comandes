import { usePathname } from 'expo-router';
import * as Updates from 'expo-updates';
import { useEffect } from 'react';
import { AppState, TextInput } from 'react-native';

import { queryClient } from '@/api';
import { useTheme } from '@/theme';

import { storage, storageKeys } from './storage.ts';
import { heldUpdates } from './update-holds.ts';
import { canApplyAtColdStart, canApplyNow, manualApply, shouldCheck, type ManualApply } from './update-rules.ts';

/**
 * Over-the-air updates, from our own update servers (ADR 0016, app.config.ts › updates). The user's rule: a hotfix
 * reaches every phone as soon as possible, and nobody has to restart.
 *
 * - A cold start opens what's already on the phone at once, and expo-updates looks for a newer update in the
 *   background (`checkAutomatically: 'ON_LOAD'`). If it's downloaded within the first seconds, before anyone touched
 *   the app, it applies at once: one reopen is always enough.
 * - While the app is in the foreground it looks every minute, and at once when it comes back after a minute or more.
 *   One check at a time; a failed one is quiet (offline, or the server down: the app runs on what it has).
 * - A downloaded update applies at a safe moment (update-rules.ts): nothing unsent, no hold (a payment, a sheet,
 *   unsaved edits: update-holds.ts), no field being typed in, 20 s without a touch (8 s on the event picker), and at
 *   most once a minute, by the time the last reload left in storage.
 * - Meanwhile the «Hi ha una versió nova» banner offers «Actualitza» (shell/UpdateBanner.tsx).
 *
 * Off where expo-updates is: the web, and development builds on Metro.
 */
const TICK_MS = 1_000;

/** When this JavaScript started: a cold start, or the reload after an update. */
const launchedAt = Date.now();
// expo-updates looks by itself at launch, so the first check of ours waits its turn.
let lastCheck = launchedAt;
let lastTouch = launchedAt;
let touched = false;
let checking = false;

/** Call on every touch (the root layout does): an update never applies under a finger. */
export function noteActivity(): void {
  lastTouch = Date.now();
  touched = true;
}

/** When the screen was last touched, if it has been since the app started (a shared tablet's idle rule reads it). */
export function lastTouchAt(): number | undefined {
  return touched ? lastTouch : undefined;
}

function lastReload(): number | undefined {
  return storage.getNumber(storageKeys.updatesLastReload);
}

/** A text field has the focus: what's typed in it would go. */
function typing(): boolean {
  // Typed as possibly undefined, but it's null when nothing has the focus.
  return (TextInput.State.currentlyFocusedInput() ?? null) !== null;
}

async function checkAndFetch(): Promise<void> {
  checking = true;
  lastCheck = Date.now();
  try {
    const check = await Updates.checkForUpdateAsync();
    // A rollback (a signed `rollBackToEmbedded`) is fetched and applied the same way.
    if (check.isAvailable || check.isRollBackToEmbedded) await Updates.fetchUpdateAsync();
  } catch {
    // Offline, or the update server is unreachable: the next check tries again. Nothing for the member to do.
  } finally {
    checking = false;
  }
}

interface ReloadColors {
  readonly bg: string;
  readonly primary: string;
}

function reload(colors: ReloadColors): void {
  // Written first: if the new version crashes into another reload, the next one still waits a minute.
  storage.set(storageKeys.updatesLastReload, Date.now());
  // The reload screen is the theme's ground with a grape spinner, so the swap reads as a blink, not a crash.
  Updates.reloadAsync({
    reloadScreenOptions: {
      backgroundColor: colors.bg,
      fade: true,
      spinner: { enabled: true, color: colors.primary },
    },
  }).catch(() => {
    // It stays on the update it runs; the next safe moment, or the next cold start, applies the new one.
  });
}

/** «Actualitza»: applies the downloaded update now, or says why it can't yet. */
export function applyUpdateNow(colors: ReloadColors): ManualApply {
  // TanStack Query 5 counts paused mutations as pending, so this includes changes waiting for the network.
  const verdict = manualApply({ unsent: queryClient.isMutating(), holds: heldUpdates() });
  if (verdict === 'apply') reload(colors);
  return verdict;
}

/** Whether a downloaded update is waiting to apply. */
export function usePendingUpdate(): boolean {
  const { isUpdatePending } = Updates.useUpdates();
  return Updates.isEnabled && isUpdatePending;
}

/** Mount once, in the root layout. */
export function useOverTheAirUpdates(): void {
  const { isUpdatePending, isStartupProcedureRunning, isChecking, isDownloading } = Updates.useUpdates();
  const pathname = usePathname();
  const { colors } = useTheme();
  const busy = isStartupProcedureRunning || isChecking || isDownloading;

  useEffect(() => {
    if (!Updates.isEnabled) return undefined;
    const tick = (): void => {
      const now = Date.now();
      const active = AppState.currentState === 'active';
      if (shouldCheck({ now, lastCheck, active, busy: busy || checking })) void checkAndFetch();
      if (!isUpdatePending) return;
      const moment = {
        pending: true,
        active,
        now,
        // TanStack Query 5 counts paused mutations as pending, so this includes changes waiting for the network.
        unsent: queryClient.isMutating(),
        holds: heldUpdates(),
        typing: typing(),
        lastReload: lastReload(),
      };
      if (canApplyAtColdStart({ ...moment, launchedAt, touched }) || canApplyNow({ ...moment, pathname, lastTouch })) {
        reload({ bg: colors.bg, primary: colors.primary });
      }
    };
    // Coming back to the foreground: the idle time starts again (nobody is idle while switching apps back), and a
    // check is due at once if the last was a minute ago.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      lastTouch = Date.now();
      tick();
    });
    tick();
    const timer = setInterval(tick, TICK_MS);
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [isUpdatePending, busy, pathname, colors.bg, colors.primary]);
}
