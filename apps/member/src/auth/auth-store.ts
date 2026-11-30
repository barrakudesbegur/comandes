import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { storage } from '@/platform/storage';

import { readTokens } from './tokens.ts';

/**
 * Whether this device has a session, known synchronously at launch so the first frame is already the right screen:
 * native builds look for their tokens in the secure store; the web, whose session is an httpOnly cookie it can't read,
 * keeps a hint that it signed in. Either way `GET /me` confirms it, and any 401 that a refresh can't fix signs out.
 */
export type AuthStatus = 'signedIn' | 'signedOut';

const WEB_HINT = 'auth.signedIn';

function initialStatus(): AuthStatus {
  if (Platform.OS === 'web') return storage.getBoolean(WEB_HINT) === true ? 'signedIn' : 'signedOut';
  return readTokens() === null ? 'signedOut' : 'signedIn';
}

let status: AuthStatus = initialStatus();
const listeners = new Set<() => void>();

export function getAuthStatus(): AuthStatus {
  return status;
}

export function setAuthStatus(next: AuthStatus): void {
  if (Platform.OS === 'web') storage.set(WEB_HINT, next === 'signedIn');
  if (next === status) return;
  status = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAuthStatus(): AuthStatus {
  return useSyncExternalStore(subscribe, getAuthStatus, getAuthStatus);
}
