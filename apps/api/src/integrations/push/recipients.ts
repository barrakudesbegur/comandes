import { z } from 'zod';

import type { EventId, StationId } from '@comandes/domain';

import { all, batch, placeholders, statement } from '../../db/sql.ts';
import type { MemberTarget } from './planner.ts';

/**
 * Who a member push goes to, from D1: the Expo tokens of devices (`expo_push_tokens`, one per device, from
 * `PUT /me/push-token`). Revoked devices and disabled members get nothing.
 */

export interface Recipient {
  readonly token: string;
  readonly deviceId: string;
  readonly memberId?: string;
}

const RecipientRow = z
  .object({ token: z.string(), device_id: z.string(), member_id: z.string().nullable() })
  .transform((row): Recipient => ({
    token: row.token,
    deviceId: row.device_id,
    ...(row.member_id === null ? {} : { memberId: row.member_id }),
  }));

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
        `SELECT t.token, t.device_id, t.member_id FROM expo_push_tokens t
         JOIN devices d ON d.id = t.device_id JOIN members m ON m.id = t.member_id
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

function stationDevices(db: D1Database, eventId: EventId, stationIds: readonly StationId[]): Promise<Recipient[]> {
  if (stationIds.length === 0) return Promise.resolve([]);
  return all(
    db,
    RecipientRow,
    `SELECT t.token, t.device_id, t.member_id FROM expo_push_tokens t JOIN devices d ON d.id = t.device_id
     WHERE d.kind = 'shared' AND d.revoked_at IS NULL AND d.event_id = ? AND d.station_id IN (${placeholders(stationIds.length)})`,
    [eventId, ...stationIds],
  );
}

function memberDevices(db: D1Database, memberIds: readonly string[]): Promise<Recipient[]> {
  if (memberIds.length === 0) return Promise.resolve([]);
  return all(
    db,
    RecipientRow,
    `SELECT t.token, t.device_id, t.member_id FROM expo_push_tokens t
     JOIN devices d ON d.id = t.device_id JOIN members m ON m.id = t.member_id
     WHERE d.kind = 'personal' AND d.revoked_at IS NULL AND m.status = 'active'
       AND t.member_id IN (${placeholders(memberIds.length)})`,
    [...memberIds],
  );
}

/** Deletes tokens Expo says are gone. */
export async function deleteTokens(db: D1Database, tokens: readonly string[]): Promise<void> {
  const unique = [...new Set(tokens)];
  if (unique.length === 0) return;
  try {
    await batch(
      db,
      unique.map((token) => statement(db, 'DELETE FROM expo_push_tokens WHERE token = ?', [token])),
    );
  } catch (error) {
    console.error('Could not delete Expo push tokens', error);
  }
}
