import { z } from 'zod';

import type { EventId, StationId } from '@comandes/domain';

import { all, batch, first, placeholders, statement } from '../../db/sql.ts';
import type { ApnsEnvironment, NativeToken } from './direct.ts';
import type { MemberTarget } from './planner.ts';

/**
 * Who a member push goes to, from D1: devices with their own APNs or FCM token (`device_push_tokens`, ADR 0016, from
 * `PUT /me/push-token`), one per device. A device that never sent one, a revoked device and a disabled member get
 * nothing.
 */

export interface Recipient {
  readonly deviceId: string;
  readonly memberId?: string;
  readonly native: NativeToken;
}

const RecipientRow = z
  .object({
    device_id: z.string(),
    member_id: z.string().nullable(),
    provider: z.enum(['apns', 'fcm']),
    token: z.string(),
    app_id: z.string(),
    apns_environment: z.enum(['production', 'development']).nullable(),
    updated_at: z.string(),
  })
  .transform((row): Recipient => ({
    deviceId: row.device_id,
    ...(row.member_id === null ? {} : { memberId: row.member_id }),
    native: {
      deviceId: row.device_id,
      provider: row.provider,
      token: row.token,
      appId: row.app_id,
      ...(row.provider === 'apns' && row.apns_environment !== null ? { apnsEnvironment: row.apns_environment } : {}),
      updatedAt: row.updated_at,
    },
  }));

/** A device's token; the member is the one who registered it (none on a shared device). */
const TOKENS = `SELECT d.id AS device_id, n.member_id, n.provider, n.token, n.app_id, n.apns_environment, n.updated_at
  FROM devices d
  JOIN device_push_tokens n ON n.device_id = d.id`;

/** «Everyone on the floor»: personal devices used in the last 12 hours by members who can work at the event. */
export const FLOOR_WINDOW_MS = 12 * 60 * 60 * 1000;

const CAN_WORK = `(m.kind = 'barrakudes' OR m.admin = 1 OR m.permanent_access = 1 OR EXISTS (
  SELECT 1 FROM invitations i JOIN invitation_events ie ON ie.invitation_id = i.id
  WHERE i.member_id = m.id AND i.status = 'accepted' AND ie.event_id = ?))`;

export async function recipientsFor(
  db: D1Database,
  eventId: EventId,
  target: MemberTarget,
  nowMs: number,
): Promise<readonly Recipient[]> {
  switch (target.kind) {
    case 'stations': {
      const rows = await stationDevices(db, eventId, target.stationIds);
      return rows.filter((row) => row.deviceId !== target.exceptDeviceId);
    }
    case 'members': {
      const ids = target.memberIds.filter((id) => id !== target.exceptMemberId);
      return memberDevices(db, ids);
    }
    case 'floor': {
      const since = new Date(nowMs - FLOOR_WINDOW_MS).toISOString();
      const rows = await all(
        db,
        RecipientRow,
        `${TOKENS} JOIN members m ON m.id = n.member_id
         WHERE d.kind = 'personal' AND d.revoked_at IS NULL AND m.status = 'active'
           AND coalesce(d.last_seen_at, d.created_at) >= ? AND ${CAN_WORK}`,
        [since, eventId],
      );
      return rows.filter((row) => row.memberId !== target.exceptMemberId);
    }
    case 'managers': {
      const managers = await all(
        db,
        z.object({ member_id: z.string() }),
        'SELECT member_id FROM event_managers WHERE event_id = ?',
        [eventId],
      );
      return memberDevices(
        db,
        managers.map((row) => row.member_id),
      );
    }
  }
}

/** One device's own token, for its test push (./test-push.ts). A revoked device has none. */
export async function deviceToken(db: D1Database, deviceId: string): Promise<NativeToken | undefined> {
  const row = await first(db, RecipientRow, `${TOKENS} WHERE d.id = ? AND d.revoked_at IS NULL`, [deviceId]);
  return row?.native;
}

function stationDevices(db: D1Database, eventId: EventId, stationIds: readonly StationId[]): Promise<Recipient[]> {
  if (stationIds.length === 0) return Promise.resolve([]);
  return all(
    db,
    RecipientRow,
    `${TOKENS}
     WHERE d.kind = 'shared' AND d.revoked_at IS NULL AND d.event_id = ?
       AND d.station_id IN (${placeholders(stationIds.length)})`,
    [eventId, ...stationIds],
  );
}

function memberDevices(db: D1Database, memberIds: readonly string[]): Promise<Recipient[]> {
  if (memberIds.length === 0) return Promise.resolve([]);
  return all(
    db,
    RecipientRow,
    `${TOKENS} JOIN members m ON m.id = n.member_id
     WHERE d.kind = 'personal' AND d.revoked_at IS NULL AND m.status = 'active'
       AND n.member_id IN (${placeholders(memberIds.length)})`,
    [...memberIds],
  );
}

/**
 * Deletes devices' own tokens that APNs or FCM say are gone. With APNs's time of death (its 410's `timestamp`), only a
 * row registered before it: the app may have sent the same token again since.
 */
export async function deleteNativeTokens(
  db: D1Database,
  gone: readonly { readonly token: string; readonly at?: number }[],
): Promise<void> {
  if (gone.length === 0) return;
  try {
    await batch(
      db,
      gone.map(({ token, at }) =>
        at === undefined
          ? statement(db, 'DELETE FROM device_push_tokens WHERE token = ?', [token])
          : statement(db, 'DELETE FROM device_push_tokens WHERE token = ? AND updated_at < ?', [
              token,
              new Date(at).toISOString(),
            ]),
      ),
    );
  } catch (error) {
    console.error('Could not delete device push tokens', error);
  }
}

/** Records the APNs host that took a token after the registered one called it a `BadDeviceToken`. */
export async function moveApnsEnvironment(
  db: D1Database,
  moved: readonly { readonly token: string; readonly environment: ApnsEnvironment }[],
): Promise<void> {
  if (moved.length === 0) return;
  try {
    await batch(
      db,
      moved.map(({ token, environment }) =>
        statement(db, `UPDATE device_push_tokens SET apns_environment = ? WHERE token = ? AND provider = 'apns'`, [
          environment,
          token,
        ]),
      ),
    );
  } catch (error) {
    console.error('Could not record a token’s APNs environment', error);
  }
}
