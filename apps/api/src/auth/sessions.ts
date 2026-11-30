import type { AccessToken, MemberId, RefreshToken } from '@comandes/domain';

import { type DeviceRecord, insertSession, rerotateSession, rotateSession, type SessionRecord } from '../db/devices.ts';
import { hashToken, token } from './crypto.ts';

/**
 * comandes' own sessions (ADR 0005): an opaque access token (`mat_`, 1 h) and a refresh token (`rtk_`, 30 days,
 * renewed on every refresh), both stored as hashes. Every request looks the access token up, so ending a session
 * (logout, a member disabled, a device revoked, a refresh token reused) works at once.
 *
 * Transport: native apps and shared devices get the tokens in the body (`bearer`). The member web build (its Origin
 * is a member web origin) gets them as httpOnly, Secure, SameSite=Strict cookies on the API host instead (`cookie`),
 * and must send `Comandes-CSRF: 1` with every cookie-authenticated request.
 */

export const ACCESS_TTL_MS = 60 * 60 * 1000;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** A refresh token rotated away less than this ago is a lost response (two tabs, a retry), not a stolen copy. */
export const REFRESH_REUSE_GRACE_MS = 60 * 1000;
/** `last_used_at` is written at most this often, to keep D1 writes low. */
export const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export const SESSION_COOKIE = '__Secure-comandes-session';
export const REFRESH_COOKIE = '__Secure-comandes-refresh';
export const CSRF_HEADER = 'comandes-csrf';

export type Transport = 'bearer' | 'cookie';

export interface IssuedTokens {
  readonly session: SessionRecord;
  readonly accessToken: AccessToken;
  readonly refreshToken: RefreshToken;
  readonly accessExpiresAt: string;
  readonly refreshExpiresAt: string;
}

function expiries(now: Date, deviceExpiresAt?: string): { access: string; refresh: string } {
  const access = new Date(now.getTime() + ACCESS_TTL_MS);
  let refresh = new Date(now.getTime() + REFRESH_TTL_MS);
  if (deviceExpiresAt !== undefined) {
    const limit = new Date(deviceExpiresAt);
    if (limit < refresh) refresh = limit;
  }
  return { access: (access < refresh ? access : refresh).toISOString(), refresh: refresh.toISOString() };
}

export async function issueSession(
  db: D1Database,
  pepper: string,
  input: {
    readonly device: Pick<DeviceRecord, 'id' | 'expiresAt'>;
    readonly memberId?: MemberId;
    readonly transport: Transport;
  },
  now: Date,
): Promise<IssuedTokens> {
  const accessToken = token('access');
  const refreshToken = token('refresh');
  const { access, refresh } = expiries(now, input.device.expiresAt);
  const session = await insertSession(
    db,
    {
      deviceId: input.device.id,
      ...(input.memberId === undefined ? {} : { memberId: input.memberId }),
      transport: input.transport,
      accessHash: await hashToken(pepper, accessToken),
      accessExpiresAt: access,
      refreshHash: await hashToken(pepper, refreshToken),
      refreshExpiresAt: refresh,
    },
    now.toISOString(),
  );
  return { session, accessToken, refreshToken, accessExpiresAt: access, refreshExpiresAt: refresh };
}

/** Rotates a session's tokens. `undefined` if another refresh won the race. */
export async function rotateTokens(
  db: D1Database,
  pepper: string,
  input: { readonly session: SessionRecord; readonly oldRefreshHash: string; readonly deviceExpiresAt?: string },
  now: Date,
): Promise<Omit<IssuedTokens, 'session'> | undefined> {
  const accessToken = token('access');
  const refreshToken = token('refresh');
  const { access, refresh } = expiries(now, input.deviceExpiresAt);
  const rotated = await rotateSession(
    db,
    {
      id: input.session.id,
      oldRefreshHash: input.oldRefreshHash,
      accessHash: await hashToken(pepper, accessToken),
      accessExpiresAt: access,
      refreshHash: await hashToken(pepper, refreshToken),
      refreshExpiresAt: refresh,
    },
    now.toISOString(),
  );
  return rotated ? { accessToken, refreshToken, accessExpiresAt: access, refreshExpiresAt: refresh } : undefined;
}

/** Rotates again from a refresh token that rotated away within the grace period (its response was lost). */
export async function rerotateTokens(
  db: D1Database,
  pepper: string,
  input: { readonly session: SessionRecord; readonly previousRefreshHash: string; readonly deviceExpiresAt?: string },
  now: Date,
): Promise<Omit<IssuedTokens, 'session'> | undefined> {
  const accessToken = token('access');
  const refreshToken = token('refresh');
  const { access, refresh } = expiries(now, input.deviceExpiresAt);
  const rotated = await rerotateSession(
    db,
    {
      id: input.session.id,
      previousRefreshHash: input.previousRefreshHash,
      accessHash: await hashToken(pepper, accessToken),
      accessExpiresAt: access,
      refreshHash: await hashToken(pepper, refreshToken),
      refreshExpiresAt: refresh,
    },
    now.toISOString(),
  );
  return rotated ? { accessToken, refreshToken, accessExpiresAt: access, refreshExpiresAt: refresh } : undefined;
}

// Cookies ---------------------------------------------------------------------------------------------------------

function cookie(name: string, value: string, path: string, expires: string | undefined): string {
  const parts = [`${name}=${value}`, `Path=${path}`, 'HttpOnly', 'Secure', 'SameSite=Strict'];
  if (expires === undefined) parts.push('Max-Age=0');
  else parts.push(`Expires=${new Date(expires).toUTCString()}`);
  return parts.join('; ');
}

export function sessionCookies(
  tokens: Pick<IssuedTokens, 'accessToken' | 'refreshToken' | 'refreshExpiresAt'>,
): string[] {
  // The access cookie lives as long as the refresh one: the server decides when the token inside has expired.
  return [
    cookie(SESSION_COOKIE, tokens.accessToken, '/v1', tokens.refreshExpiresAt),
    cookie(REFRESH_COOKIE, tokens.refreshToken, '/v1/auth', tokens.refreshExpiresAt),
  ];
}

export function clearedCookies(): string[] {
  return [cookie(SESSION_COOKIE, '', '/v1', undefined), cookie(REFRESH_COOKIE, '', '/v1/auth', undefined)];
}

export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get('cookie');
  if (header === null) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}
