import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { z } from 'zod';

import { AccessToken, RefreshToken } from '@comandes/contract';

import type { Session } from '@/api/types';

/**
 * The session's bearer tokens, on native builds only, in the platform's secure store (Keychain, Android Keystore).
 * The web build keeps nothing: its session is the API's httpOnly cookie. Tokens are cached in memory after the first
 * read, so building a request's headers costs nothing.
 */
const KEY = 'comandes.session';

const StoredTokens = z.object({
  accessToken: AccessToken,
  refreshToken: RefreshToken,
});
export type StoredTokens = z.output<typeof StoredTokens>;

const usesSecureStore = Platform.OS !== 'web';
let cache: StoredTokens | null | undefined;

export function readTokens(): StoredTokens | null {
  if (!usesSecureStore) return null;
  if (cache !== undefined) return cache;
  let raw: string | null = null;
  try {
    raw = SecureStore.getItem(KEY);
  } catch {
    // The keychain can be unavailable right after a restore from backup: treat it as signed out.
  }
  if (raw === null) {
    cache = null;
    return cache;
  }
  try {
    const parsed = StoredTokens.safeParse(JSON.parse(raw));
    cache = parsed.success ? parsed.data : null;
  } catch {
    cache = null;
  }
  return cache;
}

/** Keeps a pair of tokens, as the client hands them back after a refresh. */
export async function saveTokens(tokens: {
  readonly accessToken: string;
  readonly refreshToken: string;
}): Promise<void> {
  if (!usesSecureStore) return;
  const parsed = StoredTokens.safeParse(tokens);
  if (!parsed.success) throw new Error('The API sent tokens of an unknown shape');
  cache = parsed.data;
  await SecureStore.setItemAsync(KEY, JSON.stringify(parsed.data), {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
}

/** Keeps a new session's tokens (bearer transport only; the cookie transport has none). */
export async function saveSessionTokens(session: Session): Promise<void> {
  if (session.transport !== 'bearer') return;
  await saveTokens({ accessToken: session.accessToken, refreshToken: session.refreshToken });
}

export async function clearTokens(): Promise<void> {
  cache = null;
  if (!usesSecureStore) return;
  await SecureStore.deleteItemAsync(KEY);
}
