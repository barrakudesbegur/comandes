import { z } from 'zod';

import {
  DeviceId as DeviceIdSchema,
  EventId as EventIdSchema,
  MemberId as MemberIdSchema,
  SessionId as SessionIdSchema,
  StationId as StationIdSchema,
} from '@comandes/contract';
import {
  DEVICE_KINDS,
  DEVICE_PLATFORMS,
  type DeviceId,
  type DevicePlatform,
  type EventId,
  type MemberId,
  type StationId,
} from '@comandes/domain';

import { newId } from '../auth/crypto.ts';
import { all, first, nullableText, orNull, run } from './sql.ts';

/** Devices, sessions, stream tickets, approvals and push tokens (D1). Tokens are only ever stored as hashes. */

const optional = <T extends z.ZodType>(schema: T) => schema.nullable().transform((value) => value ?? undefined);

const DeviceRow = z
  .object({
    id: DeviceIdSchema,
    kind: z.enum(DEVICE_KINDS),
    platform: z.enum(DEVICE_PLATFORMS),
    name: nullableText,
    app_version: nullableText,
    member_id: optional(MemberIdSchema),
    event_id: optional(EventIdSchema),
    station_id: optional(StationIdSchema),
    enrolled_by: optional(MemberIdSchema),
    created_at: z.string(),
    last_seen_at: nullableText,
    expires_at: nullableText,
    revoked_at: nullableText,
  })
  .transform((row) => ({
    id: row.id,
    kind: row.kind,
    platform: row.platform,
    name: row.name,
    appVersion: row.app_version,
    memberId: row.member_id,
    eventId: row.event_id,
    stationId: row.station_id,
    enrolledBy: row.enrolled_by,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
  }));
export type DeviceRecord = z.output<typeof DeviceRow>;

const DEVICE_COLUMNS =
  'id, kind, platform, name, app_version, member_id, event_id, station_id, enrolled_by, created_at, last_seen_at, expires_at, revoked_at';

export function getDevice(db: D1Database, id: DeviceId): Promise<DeviceRecord | undefined> {
  return first(db, DeviceRow, `SELECT ${DEVICE_COLUMNS} FROM devices WHERE id = ?`, [id]);
}

export function listDevices(
  db: D1Database,
  filter: { readonly eventId?: EventId; readonly memberId?: MemberId },
): Promise<DeviceRecord[]> {
  if (filter.eventId !== undefined) {
    return all(db, DeviceRow, `SELECT ${DEVICE_COLUMNS} FROM devices WHERE event_id = ? ORDER BY id`, [filter.eventId]);
  }
  if (filter.memberId !== undefined) {
    return all(db, DeviceRow, `SELECT ${DEVICE_COLUMNS} FROM devices WHERE member_id = ? ORDER BY id`, [
      filter.memberId,
    ]);
  }
  return all(db, DeviceRow, `SELECT ${DEVICE_COLUMNS} FROM devices ORDER BY id DESC LIMIT 500`);
}

export interface NewDevice {
  readonly kind: 'personal' | 'shared';
  readonly platform: DevicePlatform;
  readonly name?: string;
  readonly appVersion?: string;
  readonly memberId?: MemberId;
  readonly eventId?: EventId;
  readonly stationId?: StationId;
  readonly enrolledBy?: MemberId;
  readonly expiresAt?: string;
}

export async function insertDevice(db: D1Database, input: NewDevice, now: string): Promise<DeviceRecord> {
  const id = newId('device');
  await run(
    db,
    `INSERT INTO devices (id, kind, platform, name, app_version, member_id, event_id, station_id, enrolled_by, created_at,
       last_seen_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.kind,
      input.platform,
      orNull(input.name),
      orNull(input.appVersion),
      orNull(input.memberId),
      orNull(input.eventId),
      orNull(input.stationId),
      orNull(input.enrolledBy),
      now,
      now,
      orNull(input.expiresAt),
    ],
  );
  const device = await getDevice(db, id);
  if (device === undefined) throw new Error('The device just created is missing');
  return device;
}

export async function revokeDevice(db: D1Database, id: DeviceId, by: MemberId | undefined, now: string): Promise<void> {
  await run(db, 'UPDATE devices SET revoked_at = ?, revoked_by = ? WHERE id = ? AND revoked_at IS NULL', [
    now,
    orNull(by),
    id,
  ]);
  await run(
    db,
    `UPDATE sessions SET revoked_at = ?, revoked_reason = 'deviceRevoked' WHERE device_id = ? AND revoked_at IS NULL`,
    [now, id],
  );
}

/** A closed event's shared devices expire: their sessions end. Returns their ids. */
export async function expireSharedDevices(db: D1Database, eventId: EventId, now: string): Promise<string[]> {
  const rows = await all(
    db,
    z.object({ id: z.string() }),
    `SELECT id FROM devices WHERE event_id = ? AND kind = 'shared' AND revoked_at IS NULL`,
    [eventId],
  );
  if (rows.length === 0) return [];
  await db.batch([
    db
      .prepare(`UPDATE devices SET expires_at = ? WHERE event_id = ? AND kind = 'shared' AND revoked_at IS NULL`)
      .bind(now, eventId),
    db
      .prepare(
        `UPDATE sessions SET revoked_at = ?, revoked_reason = 'eventClosed'
         WHERE revoked_at IS NULL AND device_id IN (SELECT id FROM devices WHERE event_id = ? AND kind = 'shared')`,
      )
      .bind(now, eventId),
  ]);
  return rows.map((row) => row.id);
}

// Sessions ---------------------------------------------------------------------------------------------------------

const SessionRow = z
  .object({
    id: SessionIdSchema,
    device_id: DeviceIdSchema,
    member_id: optional(MemberIdSchema),
    transport: z.enum(['bearer', 'cookie']),
    access_expires_at: z.string(),
    refresh_expires_at: z.string(),
    previous_refresh_hash: nullableText,
    rotated_at: nullableText,
    created_at: z.string(),
    last_used_at: z.string(),
    revoked_at: nullableText,
  })
  .transform((row) => ({
    id: row.id,
    deviceId: row.device_id,
    memberId: row.member_id,
    transport: row.transport,
    accessExpiresAt: row.access_expires_at,
    refreshExpiresAt: row.refresh_expires_at,
    rotatedAt: row.rotated_at,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  }));
export type SessionRecord = z.output<typeof SessionRow>;

const SESSION_COLUMNS =
  'id, device_id, member_id, transport, access_expires_at, refresh_expires_at, previous_refresh_hash, rotated_at, created_at, last_used_at, revoked_at';

export function sessionByAccessHash(db: D1Database, hash: string): Promise<SessionRecord | undefined> {
  return first(db, SessionRow, `SELECT ${SESSION_COLUMNS} FROM sessions WHERE access_hash = ?`, [hash]);
}

export function sessionByRefreshHash(db: D1Database, hash: string): Promise<SessionRecord | undefined> {
  return first(db, SessionRow, `SELECT ${SESSION_COLUMNS} FROM sessions WHERE refresh_hash = ?`, [hash]);
}

export function sessionByPreviousRefreshHash(db: D1Database, hash: string): Promise<SessionRecord | undefined> {
  return first(db, SessionRow, `SELECT ${SESSION_COLUMNS} FROM sessions WHERE previous_refresh_hash = ?`, [hash]);
}

export interface NewSession {
  readonly deviceId: DeviceId;
  readonly memberId?: MemberId;
  readonly transport: 'bearer' | 'cookie';
  readonly accessHash: string;
  readonly accessExpiresAt: string;
  readonly refreshHash: string;
  readonly refreshExpiresAt: string;
}

export async function insertSession(db: D1Database, input: NewSession, now: string): Promise<SessionRecord> {
  const id = newId('session');
  await run(
    db,
    `INSERT INTO sessions (id, device_id, member_id, transport, access_hash, access_expires_at, refresh_hash,
       refresh_expires_at, created_at, last_used_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.deviceId,
      orNull(input.memberId),
      input.transport,
      input.accessHash,
      input.accessExpiresAt,
      input.refreshHash,
      input.refreshExpiresAt,
      now,
      now,
    ],
  );
  const session = await sessionByAccessHash(db, input.accessHash);
  if (session === undefined) throw new Error('The session just created is missing');
  return session;
}

/** Rotates both tokens, if the refresh token is still the current one (so two refreshes can't both win). */
export async function rotateSession(
  db: D1Database,
  input: {
    readonly id: string;
    readonly oldRefreshHash: string;
    readonly accessHash: string;
    readonly accessExpiresAt: string;
    readonly refreshHash: string;
    readonly refreshExpiresAt: string;
  },
  now: string,
): Promise<boolean> {
  const changes = await run(
    db,
    `UPDATE sessions SET access_hash = ?, access_expires_at = ?, refresh_hash = ?, refresh_expires_at = ?,
       previous_refresh_hash = refresh_hash, rotated_at = ?, last_used_at = ?
     WHERE id = ? AND refresh_hash = ? AND revoked_at IS NULL`,
    [
      input.accessHash,
      input.accessExpiresAt,
      input.refreshHash,
      input.refreshExpiresAt,
      now,
      now,
      input.id,
      input.oldRefreshHash,
    ],
  );
  return changes === 1;
}

/**
 * Issues new tokens to a session whose refresh token just rotated away (a retry after a lost response), within the
 * grace period: `previous_refresh_hash` and `rotated_at` stay, so the grace doesn't stretch.
 */
export async function rerotateSession(
  db: D1Database,
  input: {
    readonly id: string;
    readonly previousRefreshHash: string;
    readonly accessHash: string;
    readonly accessExpiresAt: string;
    readonly refreshHash: string;
    readonly refreshExpiresAt: string;
  },
  now: string,
): Promise<boolean> {
  const changes = await run(
    db,
    `UPDATE sessions SET access_hash = ?, access_expires_at = ?, refresh_hash = ?, refresh_expires_at = ?, last_used_at = ?
     WHERE id = ? AND previous_refresh_hash = ? AND revoked_at IS NULL`,
    [
      input.accessHash,
      input.accessExpiresAt,
      input.refreshHash,
      input.refreshExpiresAt,
      now,
      input.id,
      input.previousRefreshHash,
    ],
  );
  return changes === 1;
}

export async function touchSession(db: D1Database, id: string, now: string): Promise<void> {
  await run(db, 'UPDATE sessions SET last_used_at = ? WHERE id = ?', [now, id]);
}

export async function revokeSession(db: D1Database, id: string, reason: string, now: string): Promise<void> {
  await run(db, 'UPDATE sessions SET revoked_at = ?, revoked_reason = ? WHERE id = ? AND revoked_at IS NULL', [
    now,
    reason,
    id,
  ]);
}

/** Ends every session of a member, at once (a member disabled, or a refresh token reused). */
export async function revokeMemberSessions(
  db: D1Database,
  memberId: MemberId,
  reason: string,
  now: string,
): Promise<string[]> {
  const rows = await all(
    db,
    z.object({ id: z.string() }),
    'SELECT id FROM sessions WHERE member_id = ? AND revoked_at IS NULL',
    [memberId],
  );
  await run(db, 'UPDATE sessions SET revoked_at = ?, revoked_reason = ? WHERE member_id = ? AND revoked_at IS NULL', [
    now,
    reason,
    memberId,
  ]);
  return rows.map((row) => row.id);
}

// Stream tickets ---------------------------------------------------------------------------------------------------

export const STREAMS = ['event', 'customerOrders', 'live'] as const;
export type StreamKind = (typeof STREAMS)[number];

const TicketRow = z.object({
  hash: z.string(),
  event_id: EventIdSchema,
  stream: z.enum(STREAMS),
  subject: z.string(),
  expires_at: z.string(),
});

export async function insertStreamTicket(
  db: D1Database,
  input: {
    readonly hash: string;
    readonly eventId: EventId;
    readonly stream: StreamKind;
    readonly subject: unknown;
    readonly expiresAt: string;
  },
  now: string,
): Promise<void> {
  // Expired tickets are cleared as new ones are issued: no cron needed.
  await db.batch([
    db.prepare('DELETE FROM stream_tickets WHERE expires_at < ?').bind(now),
    db
      .prepare('INSERT INTO stream_tickets (hash, event_id, stream, subject, expires_at) VALUES (?, ?, ?, ?, ?)')
      .bind(input.hash, input.eventId, input.stream, JSON.stringify(input.subject), input.expiresAt),
  ]);
}

/** A ticket is reusable until it expires, so EventSource can reconnect by itself with the same URL. */
export async function streamTicket(
  db: D1Database,
  hash: string,
  now: string,
): Promise<{ readonly eventId: EventId; readonly stream: StreamKind; readonly subject: unknown } | undefined> {
  const row = await first(db, TicketRow, 'SELECT * FROM stream_tickets WHERE hash = ? AND expires_at > ?', [hash, now]);
  if (row === undefined) return undefined;
  const subject: unknown = JSON.parse(row.subject);
  return { eventId: row.event_id, stream: row.stream, subject };
}

// Approvals ---------------------------------------------------------------------------------------------------------

const ApprovalRow = z
  .object({
    hash: z.string(),
    approver_id: MemberIdSchema,
    action: z.string(),
    event_id: optional(EventIdSchema),
    target_id: nullableText,
    device_id: optional(DeviceIdSchema),
    created_at: z.string(),
    expires_at: z.string(),
    used_at: nullableText,
  })
  .transform((row) => ({
    approverId: row.approver_id,
    action: row.action,
    eventId: row.event_id,
    targetId: row.target_id,
    deviceId: row.device_id,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
  }));
export type ApprovalRecord = z.output<typeof ApprovalRow>;

export async function insertApproval(
  db: D1Database,
  input: {
    readonly hash: string;
    readonly approverId: MemberId;
    readonly action: string;
    readonly eventId?: EventId;
    readonly targetId?: string;
    readonly deviceId?: DeviceId;
    readonly expiresAt: string;
  },
  now: string,
): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM approvals WHERE expires_at < ?').bind(now),
    db
      .prepare(
        'INSERT INTO approvals (hash, approver_id, action, event_id, target_id, device_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(
        input.hash,
        input.approverId,
        input.action,
        orNull(input.eventId),
        orNull(input.targetId),
        orNull(input.deviceId),
        now,
        input.expiresAt,
      ),
  ]);
}

export function getApproval(db: D1Database, hash: string): Promise<ApprovalRecord | undefined> {
  return first(db, ApprovalRow, 'SELECT * FROM approvals WHERE hash = ?', [hash]);
}

/** Marks an approval used, once: only one of two racing requests gets `true`. */
export async function useApproval(db: D1Database, hash: string, now: string): Promise<boolean> {
  return (
    (await run(db, 'UPDATE approvals SET used_at = ? WHERE hash = ? AND used_at IS NULL AND expires_at > ?', [
      now,
      hash,
      now,
    ])) === 1
  );
}

/** Gives back an approval this request claimed but didn't use (the room didn't need it, or the command failed). */
export async function releaseApproval(db: D1Database, hash: string, usedAt: string): Promise<void> {
  await run(db, 'UPDATE approvals SET used_at = NULL WHERE hash = ? AND used_at = ?', [hash, usedAt]);
}

// Expo push tokens ---------------------------------------------------------------------------------------------------

export async function upsertExpoPushToken(
  db: D1Database,
  input: { readonly token: string; readonly deviceId: DeviceId; readonly memberId?: MemberId },
  now: string,
): Promise<void> {
  await db.batch([
    // One token per device: a new one replaces the old.
    db.prepare('DELETE FROM expo_push_tokens WHERE device_id = ? AND token <> ?').bind(input.deviceId, input.token),
    db
      .prepare(
        `INSERT INTO expo_push_tokens (token, device_id, member_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (token) DO UPDATE SET device_id = excluded.device_id, member_id = excluded.member_id, updated_at = excluded.updated_at`,
      )
      .bind(input.token, input.deviceId, orNull(input.memberId), now, now),
  ]);
}

// Devices' own push tokens (ADR 0016) ----------------------------------------------------------------------------

export interface DevicePushTokenInput {
  readonly deviceId: DeviceId;
  readonly memberId?: MemberId;
  readonly provider: 'apns' | 'fcm';
  readonly token: string;
  /** The bundle id or package: the APNs topic. */
  readonly appId: string;
  /** APNs only. */
  readonly apnsEnvironment?: 'production' | 'development';
}

/**
 * One row per device: a new token replaces the device's old one. A token that was another device's (a restored
 * backup, another sign-in on the same phone) moves here: it's unique, and the last device to send it has it.
 */
export async function upsertDevicePushToken(db: D1Database, input: DevicePushTokenInput, now: string): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM device_push_tokens WHERE token = ? AND device_id <> ?').bind(input.token, input.deviceId),
    db
      .prepare(
        `INSERT INTO device_push_tokens (device_id, provider, token, app_id, apns_environment, member_id, created_at,
           updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (device_id) DO UPDATE SET provider = excluded.provider, token = excluded.token,
           app_id = excluded.app_id, apns_environment = excluded.apns_environment, member_id = excluded.member_id,
           updated_at = excluded.updated_at`,
      )
      .bind(
        input.deviceId,
        input.provider,
        input.token,
        input.appId,
        input.provider === 'apns' ? (input.apnsEnvironment ?? 'production') : null,
        orNull(input.memberId),
        now,
        now,
      ),
  ]);
}

export async function deleteExpoPushToken(db: D1Database, deviceId: DeviceId): Promise<void> {
  await run(db, 'DELETE FROM expo_push_tokens WHERE device_id = ?', [deviceId]);
}

export function expoPushTokensFor(
  db: D1Database,
  memberIds: readonly MemberId[],
): Promise<{ token: string; member_id: string | null }[]> {
  if (memberIds.length === 0) return Promise.resolve([]);
  return all(
    db,
    z.object({ token: z.string(), member_id: z.string().nullable() }),
    `SELECT token, member_id FROM expo_push_tokens WHERE member_id IN (${memberIds.map(() => '?').join(', ')})`,
    memberIds,
  );
}
