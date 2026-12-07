import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

import { api, clearCache, meQuery, signOutLocally, type Me } from '@/api';
import { storage, storageKeys } from '@/platform/storage';

import { useAuthStatus, type AuthStatus } from './auth-store.ts';

export { getAuthStatus, useAuthStatus, type AuthStatus } from './auth-store.ts';

/**
 * Signing out: tell the API (it ends this device's session and clears the cookies), then forget everything here,
 * whether or not the API answered. The cache goes too, paused mutations included, so the next member who signs in on
 * this device sees nothing of the last one's.
 */
export async function signOut(): Promise<void> {
  try {
    await api.auth.logout();
  } catch {
    // Offline or already gone: signing out locally is what matters.
  }
  await forgetSession();
}

/**
 * Forgets this device's session and everything cached, as signing out does, without telling the API: it already ended
 * the session (a shared device that took itself out of tablet mode). The sign-in screen follows by itself.
 */
export async function forgetSession(): Promise<void> {
  await signOutLocally();
  await clearCache();
}

/**
 * The signed-in member (`GET /me`): from the persisted cache at once, then refreshed. Undefined until it's known.
 * A 401 the session can't recover from signs out by itself (src/api/client.ts).
 */
export function useMe(): {
  readonly status: AuthStatus;
  readonly me: Me | undefined;
  readonly loading: boolean;
  readonly error: boolean;
} {
  const status = useAuthStatus();
  const query = useQuery({ ...meQuery(), enabled: status === 'signedIn' });

  useEffect(() => {
    // Something else signed out (a refused refresh): drop what this member left in the cache.
    if (status === 'signedOut') void clearCache();
  }, [status]);

  return { status, me: query.data, loading: query.isPending && status === 'signedIn', error: query.isError };
}

/** Whether this member said «Ara no» to setting a PIN on this device. */
export function pinSkipped(memberId: string): boolean {
  return storage.getBoolean(storageKeys.pinSkipped(memberId)) === true;
}

export function skipPin(memberId: string): void {
  storage.set(storageKeys.pinSkipped(memberId), true);
}
