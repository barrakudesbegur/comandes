import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { z } from 'zod';

/**
 * Where the API is, and how this build authenticates to it.
 *
 * - `EXPO_PUBLIC_API_ORIGIN` names the origin (`https://comandes-staging.barrakudesbegur.org`). Release builds must
 *   set it (eas.json profiles, the web deploy).
 * - Without it, a dev build talks to `wrangler dev` on port 8787: on the web at localhost, on a phone at the Metro
 *   host's address, so a device on the same Wi-Fi reaches the laptop.
 *
 * Transport: the web build gets the API's httpOnly session cookie (`credentials: 'include'`, plus `Comandes-CSRF`);
 * native builds keep bearer tokens in the secure store (src/auth/session.ts).
 */
const Origin = z.url({ protocol: /^https?$/u }).transform((url) => url.replace(/\/+$/u, ''));

function devOrigin(): string {
  if (Platform.OS === 'web') {
    return typeof window === 'undefined'
      ? 'http://localhost:8787'
      : `${window.location.protocol}//${window.location.hostname}:8787`;
  }
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return `http://${host ?? 'localhost'}:8787`;
}

function readOrigin(): string {
  const configured = process.env.EXPO_PUBLIC_API_ORIGIN;
  if (configured === undefined || configured === '') return devOrigin();
  const parsed = Origin.safeParse(configured);
  if (!parsed.success) throw new Error(`EXPO_PUBLIC_API_ORIGIN is not an http(s) URL: ${configured}`);
  return parsed.data;
}

export const apiOrigin = readOrigin();
export const apiBase = `${apiOrigin}/v1`;

export type Transport = 'bearer' | 'cookie';
export const transport: Transport = Platform.OS === 'web' ? 'cookie' : 'bearer';

/** The member WebSocket's URL (outside the contract's routes). */
export function liveUrl(eventId: string, ticket: string, lastEventId: number | undefined): string {
  const base = apiBase.replace(/^http/u, 'ws');
  const query = new URLSearchParams({ ticket });
  if (lastEventId !== undefined) query.set('lastEventId', String(lastEventId));
  return `${base}/events/${encodeURIComponent(eventId)}/live?${query.toString()}`;
}

/** Whether this build offers the local "Dev login" (`POST /v1/auth/dev-session`, which only `wrangler dev` serves). */
export const devLoginEnabled = __DEV__;
