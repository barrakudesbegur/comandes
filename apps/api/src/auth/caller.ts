import { z } from 'zod';

import { DeviceId, EventId, MemberId, SessionId, StationId } from '@comandes/contract';
import {
  DEVICE_KINDS,
  DEVICE_PLATFORMS,
  type CustomerToken,
  isToken,
  MEMBER_KINDS,
  MEMBER_STATUSES,
  parseId,
  type PayToken,
  type RequestId,
} from '@comandes/domain';

import {
  type ApiClientRecord,
  apiClientByPublishableKey,
  apiClientBySecretHash,
  CUSTOMER_WEB_CLIENT_ID,
  getApiClient,
} from '../db/api-clients.ts';
import { type DeviceRecord, type SessionRecord, touchSession } from '../db/devices.ts';
import { avatarColumn, type MemberRecord } from '../db/members.ts';
import { bool, first, nullableText } from '../db/sql.ts';
import type { Config } from '../env.ts';
import { ApiProblem } from '../http/problem.ts';
import { hashToken } from './crypto.ts';
import { CSRF_HEADER, readCookie, SESSION_COOKIE, TOUCH_INTERVAL_MS, type Transport } from './sessions.ts';

/**
 * Who is calling: the app (a publishable key, or comandes' own customer app on the same origin) and the credential.
 *
 * - `Authorization: Bearer mat_…` (or the web build's session cookie): a member session, on a personal or shared
 *   device. Looked up in D1 on every request, so revocation is instant.
 * - `Authorization: Bearer csk_…`: a server's secret key.
 * - `Authorization: Bearer ct_…` / `ptk_…`: a customer token or a pay token. They live in the event's EventRoom,
 *   which checks them; the Worker only hashes them.
 * - `Comandes-Client: cpk_…`: which customer-facing app. Same-origin requests (the customer app) need none.
 */

export type Credential =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'session';
      readonly session: SessionRecord;
      readonly device: DeviceRecord;
      /** The session's member: the device's owner, or for a shared device the manager who enrolled it. */
      readonly account: MemberRecord;
      readonly transport: Transport;
    }
  | { readonly kind: 'customer'; readonly token: CustomerToken; readonly tokenHash: string }
  | { readonly kind: 'pay'; readonly token: PayToken; readonly tokenHash: string }
  | { readonly kind: 'secret'; readonly client: ApiClientRecord };

export interface Caller {
  readonly requestId: RequestId;
  readonly ip: string;
  readonly origin?: string;
  /** The request comes from this Worker's own origin: comandes' customer app. */
  readonly sameOrigin: boolean;
  /** The app: a publishable key's client, or `customer-web` for same-origin requests. */
  readonly client?: ApiClientRecord;
  readonly credential: Credential;
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const SessionJoinRow = z
  .object({
    s_id: SessionId,
    s_device_id: DeviceId,
    s_member_id: MemberId.nullable(),
    s_transport: z.enum(['bearer', 'cookie']),
    s_access_expires_at: z.string(),
    s_refresh_expires_at: z.string(),
    s_rotated_at: nullableText,
    s_created_at: z.string(),
    s_last_used_at: z.string(),
    s_revoked_at: nullableText,
    d_kind: z.enum(DEVICE_KINDS),
    d_platform: z.enum(DEVICE_PLATFORMS),
    d_name: nullableText,
    d_app_version: nullableText,
    d_member_id: MemberId.nullable(),
    d_event_id: EventId.nullable(),
    d_station_id: StationId.nullable(),
    d_enrolled_by: MemberId.nullable(),
    d_created_at: z.string(),
    d_last_seen_at: nullableText,
    d_expires_at: nullableText,
    d_revoked_at: nullableText,
    m_id: MemberId,
    m_email: z.string(),
    m_name: z.string(),
    m_short_name: z.string(),
    m_kind: z.enum(MEMBER_KINDS),
    m_admin: bool,
    m_status: z.enum(MEMBER_STATUSES),
    m_permanent_access: bool,
    m_pin_hash: nullableText,
    m_pin_failures: z.int(),
    m_pin_locked: bool,
    m_pin_retry_at: nullableText,
    m_created_at: z.string(),
    m_updated_at: z.string(),
    m_last_sign_in_at: nullableText,
    m_avatar_url: avatarColumn,
  })
  .transform((row) => {
    const session: SessionRecord = {
      id: row.s_id,
      deviceId: row.s_device_id,
      memberId: row.s_member_id ?? undefined,
      transport: row.s_transport,
      accessExpiresAt: row.s_access_expires_at,
      refreshExpiresAt: row.s_refresh_expires_at,
      rotatedAt: row.s_rotated_at,
      createdAt: row.s_created_at,
      lastUsedAt: row.s_last_used_at,
      revokedAt: row.s_revoked_at,
    };
    const device: DeviceRecord = {
      id: row.s_device_id,
      kind: row.d_kind,
      platform: row.d_platform,
      name: row.d_name,
      appVersion: row.d_app_version,
      memberId: row.d_member_id ?? undefined,
      eventId: row.d_event_id ?? undefined,
      stationId: row.d_station_id ?? undefined,
      enrolledBy: row.d_enrolled_by ?? undefined,
      createdAt: row.d_created_at,
      lastSeenAt: row.d_last_seen_at,
      expiresAt: row.d_expires_at,
      revokedAt: row.d_revoked_at,
    };
    const account: MemberRecord = {
      id: row.m_id,
      email: row.m_email,
      name: row.m_name,
      shortName: row.m_short_name,
      kind: row.m_kind,
      admin: row.m_admin,
      status: row.m_status,
      permanentAccess: row.m_permanent_access,
      pinHash: row.m_pin_hash,
      pinFailures: row.m_pin_failures,
      pinLocked: row.m_pin_locked,
      pinRetryAt: row.m_pin_retry_at,
      createdAt: row.m_created_at,
      updatedAt: row.m_updated_at,
      lastSignInAt: row.m_last_sign_in_at,
      avatarUrl: row.m_avatar_url,
    };
    return { session, device, account };
  });

/** One round trip: the session, its device and its account (the member, or a shared device's enrolling manager). */
const SESSION_JOIN = `
  SELECT s.id AS s_id, s.device_id AS s_device_id, s.member_id AS s_member_id, s.transport AS s_transport,
    s.access_expires_at AS s_access_expires_at, s.refresh_expires_at AS s_refresh_expires_at, s.rotated_at AS s_rotated_at,
    s.created_at AS s_created_at, s.last_used_at AS s_last_used_at, s.revoked_at AS s_revoked_at,
    d.kind AS d_kind, d.platform AS d_platform, d.name AS d_name, d.app_version AS d_app_version, d.member_id AS d_member_id,
    d.event_id AS d_event_id, d.station_id AS d_station_id, d.enrolled_by AS d_enrolled_by, d.created_at AS d_created_at,
    d.last_seen_at AS d_last_seen_at, d.expires_at AS d_expires_at, d.revoked_at AS d_revoked_at,
    m.id AS m_id, m.email AS m_email, m.name AS m_name, m.short_name AS m_short_name, m.kind AS m_kind, m.admin AS m_admin,
    m.status AS m_status, m.permanent_access AS m_permanent_access, m.pin_hash AS m_pin_hash, m.pin_failures AS m_pin_failures,
    m.pin_locked AS m_pin_locked, m.pin_retry_at AS m_pin_retry_at, m.created_at AS m_created_at, m.updated_at AS m_updated_at,
    m.last_sign_in_at AS m_last_sign_in_at, m.avatar_url AS m_avatar_url
  FROM sessions s
  JOIN devices d ON d.id = s.device_id
  JOIN members m ON m.id = coalesce(s.member_id, d.enrolled_by)`;

export interface SessionLookup {
  readonly session: SessionRecord;
  readonly device: DeviceRecord;
  readonly account: MemberRecord;
}

export function sessionByHash(
  db: D1Database,
  column: 'access_hash' | 'refresh_hash' | 'id',
  hash: string,
): Promise<SessionLookup | undefined> {
  return first(db, SessionJoinRow, `${SESSION_JOIN} WHERE s.${column} = ?`, [hash]);
}

/** Whether a looked-up session can act now: not revoked or expired, its device and member still active. */
export function sessionUsable(lookup: SessionLookup, nowIso: string, which: 'access' | 'refresh'): boolean {
  const { session, device, account } = lookup;
  if (session.revokedAt !== undefined || device.revokedAt !== undefined) return false;
  if (device.expiresAt !== undefined && device.expiresAt <= nowIso) return false;
  if (account.status !== 'active') return false;
  return (which === 'access' ? session.accessExpiresAt : session.refreshExpiresAt) > nowIso;
}

function bearerOf(request: Request): string | undefined {
  const header = request.headers.get('authorization');
  if (header === null) return undefined;
  const match = /^Bearer\s+(\S+)$/iu.exec(header.trim());
  if (match === null) throw new ApiProblem('unauthorized', {}, 'Authorization must be `Bearer <token>`.');
  return match[1];
}

let firstPartyClient: { readonly client: ApiClientRecord; readonly at: number } | undefined;
const publishableCache = new Map<string, { readonly client: ApiClientRecord | undefined; readonly at: number }>();
const CLIENT_CACHE_MS = 60 * 1000;

async function customerWebClient(db: D1Database): Promise<ApiClientRecord | undefined> {
  if (firstPartyClient !== undefined && Date.now() - firstPartyClient.at < CLIENT_CACHE_MS) {
    return firstPartyClient.client;
  }
  const id = parseId('apiClient', CUSTOMER_WEB_CLIENT_ID);
  if (id === undefined) throw new Error('CUSTOMER_WEB_CLIENT_ID is not an api client id');
  const client = await getApiClient(db, id);
  if (client !== undefined) firstPartyClient = { client, at: Date.now() };
  return client;
}

async function publishableClient(db: D1Database, key: string): Promise<ApiClientRecord | undefined> {
  const cached = publishableCache.get(key);
  if (cached !== undefined && Date.now() - cached.at < CLIENT_CACHE_MS) return cached.client;
  const client = await apiClientByPublishableKey(db, key);
  publishableCache.set(key, { client, at: Date.now() });
  return client;
}

/** Forgets cached clients (after an admin changes keys or origins). */
export function forgetCachedClients(): void {
  publishableCache.clear();
  firstPartyClient = undefined;
}

export function requestOrigin(request: Request): string | undefined {
  const origin = request.headers.get('origin');
  return origin === null || origin === 'null' ? undefined : origin;
}

export function isSameOrigin(request: Request, config: Config): boolean {
  const origin = requestOrigin(request);
  if (origin !== undefined) return origin === config.publicOrigin || origin === new URL(request.url).origin;
  return request.headers.get('sec-fetch-site') === 'same-origin';
}

export interface ResolveOptions {
  /**
   * Leave the member's access token (bearer or cookie) out: the sign-in and refresh routes never read it. The apps
   * send it with every call, the refresh included, and it has usually expired by then (the access cookie even lives
   * as long as the refresh one), so checking it would refuse the very call that renews it.
   */
  readonly ignoreMemberSession?: boolean;
}

export async function resolveCaller(
  request: Request,
  env: Env,
  config: Config,
  requestId: RequestId,
  waitUntil: (promise: Promise<unknown>) => void,
  options: ResolveOptions = {},
): Promise<Caller> {
  const now = new Date();
  const nowIso = now.toISOString();
  const origin = requestOrigin(request);
  const sameOrigin = isSameOrigin(request, config);
  const ip = request.headers.get('cf-connecting-ip') ?? '0.0.0.0';

  // The app ----------------------------------------------------------------------------------------------------
  let client: ApiClientRecord | undefined;
  const clientKey = request.headers.get('comandes-client');
  if (clientKey !== null) {
    if (!isToken('publishableKey', clientKey)) {
      throw new ApiProblem('unauthorized', {}, '`Comandes-Client` is not a publishable key.');
    }
    client = await publishableClient(env.DB, clientKey);
    if (client?.status !== 'active') throw new ApiProblem('unauthorized', {}, 'Unknown `Comandes-Client`.');
    // A browser app's key works only from its own origins (a native app or a server sends no Origin).
    if (
      origin !== undefined &&
      !sameOrigin &&
      !client.allowedOrigins.includes(origin) &&
      !localDevOrigin(config, origin)
    ) {
      throw new ApiProblem('forbidden', {}, 'This origin isn’t allowed for that client key.');
    }
  } else if (sameOrigin) {
    client = await customerWebClient(env.DB);
  }

  // The credential ---------------------------------------------------------------------------------------------
  const bearer = bearerOf(request);
  const base = {
    requestId,
    ip,
    sameOrigin,
    ...(origin === undefined ? {} : { origin }),
    ...(client === undefined ? {} : { client }),
  };
  if (bearer !== undefined) {
    if (isToken('access', bearer)) {
      if (options.ignoreMemberSession === true) return { ...base, credential: { kind: 'none' } };
      return { ...base, credential: await sessionCredential(env.DB, config, bearer, 'bearer', nowIso, waitUntil) };
    }
    if (isToken('secretKey', bearer)) {
      const secretClient = await apiClientBySecretHash(env.DB, await hashToken(config.sessionPepper, bearer));
      if (secretClient?.status !== 'active') throw new ApiProblem('unauthorized', {}, 'Unknown secret key.');
      return { ...base, credential: { kind: 'secret', client: secretClient } };
    }
    if (isToken('customer', bearer)) {
      return {
        ...base,
        credential: { kind: 'customer', token: bearer, tokenHash: await hashToken(config.sessionPepper, bearer) },
      };
    }
    if (isToken('pay', bearer)) {
      return {
        ...base,
        credential: { kind: 'pay', token: bearer, tokenHash: await hashToken(config.sessionPepper, bearer) },
      };
    }
    throw new ApiProblem('unauthorized', {}, 'Unknown kind of token.');
  }

  // The web build's cookie: only from a member web origin, and with the CSRF header on anything that changes state.
  const cookieToken = options.ignoreMemberSession === true ? undefined : readCookie(request, SESSION_COOKIE);
  if (
    cookieToken !== undefined &&
    origin !== undefined &&
    config.memberWebOrigins.includes(origin) &&
    isToken('access', cookieToken)
  ) {
    if (UNSAFE_METHODS.has(request.method) && request.headers.get(CSRF_HEADER) !== '1') {
      throw new ApiProblem('forbidden', {}, 'Cookie-authenticated requests must send `Comandes-CSRF: 1`.');
    }
    return { ...base, credential: await sessionCredential(env.DB, config, cookieToken, 'cookie', nowIso, waitUntil) };
  }
  return { ...base, credential: { kind: 'none' } };
}

async function sessionCredential(
  db: D1Database,
  config: Config,
  accessToken: string,
  transport: Transport,
  nowIso: string,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<Credential> {
  const lookup = await sessionByHash(db, 'access_hash', await hashToken(config.sessionPepper, accessToken));
  if (lookup === undefined || !sessionUsable(lookup, nowIso, 'access')) {
    throw new ApiProblem('unauthorized', {}, 'The session has ended or expired. Refresh it or sign in again.');
  }
  if (Date.parse(nowIso) - Date.parse(lookup.session.lastUsedAt) > TOUCH_INTERVAL_MS) {
    waitUntil(touchSession(db, lookup.session.id, nowIso));
  }
  return { kind: 'session', ...lookup, transport };
}

/** Local development: any localhost origin may use any client key. */
export function localDevOrigin(config: Config, origin: string): boolean {
  return config.environment === 'local' && /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/u.test(origin);
}
