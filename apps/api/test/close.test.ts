import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { newId } from '../src/auth/crypto.ts';
import { purgeDueAt } from '../src/features/close/close.ts';
import type { EventRoom } from '../src/room/event-room.ts';
import { RoomSql } from '../src/room/sql.ts';
import { RoomState } from '../src/room/state.ts';
import { callRoom, queryRoom, roomFor } from '../src/room/stub.ts';
import { eventIdOf } from './event-fixtures.ts';
import { call, expectStatus, field, fillOrganization, type Member } from './helpers.ts';
import { seededNight } from './seed-night.ts';

/** «Tancar l'esdeveniment»: what the close leaves done, what's left (counting boxes), and the report going final. */

async function openAndClose(owner: Member, eventId: string) {
  await fillOrganization(owner);
  expectStatus(await call(`/events/${eventId}/open`, { method: 'POST', headers: owner.auth }), 200);
  const closed = await call(`/events/${eventId}/close`, { method: 'POST', headers: owner.auth });
  expectStatus(closed, 200);
  return closed;
}

async function callRoomLines(eventId: string) {
  return (await queryRoom(env, eventIdOf(eventId), 'reports.lines', {}, { kind: 'system' })).lines;
}

/** The room's state as stored, read fresh (for the alarm task's schedule). */
async function storedRoom(
  eventId: string,
): Promise<{ readonly dueAt: number | undefined; readonly closedAt: string | undefined }> {
  return runInDurableObject(roomFor(env, eventIdOf(eventId)), (_room: EventRoom, state) => {
    const room = new RoomState(new RoomSql(state.storage.sql));
    room.load();
    return { dueAt: purgeDueAt(room), closedAt: room.event.closedAt };
  });
}

describe('closing the event', () => {
  it('leaves no order open, and the report is final once every box that held cash is counted', async () => {
    const { owner, event, o2, o3, o6 } = await seededNight({ counted: false });
    const closed = await openAndClose(owner, event.id);
    expect(field(closed.body, 'status')).toBe('closed');

    // Leftover orders: the ready and the waiting one are handed over by the closing, the one awaiting payment expires.
    const report = await call(`/events/${event.id}/report`, { headers: owner.auth });
    expectStatus(report, 200);
    const lines = await callRoomLines(event.id);
    const statusOf = (orderId: string) => lines.find((row) => row.orderId === orderId)?.orderStatus;
    expect(statusOf(o2.id)).toBe('handedOver');
    expect(statusOf(o3.id)).toBe('handedOver');
    expect(lines.some((row) => row.orderId === o6.id)).toBe(false);
    // o3 still owed its 100 (and o7 its 250): listed as unpaid.
    expect(field(report.body, 'unpaidAutoClosed')).toEqual(
      expect.arrayContaining([expect.objectContaining({ orderId: o3.id, balanceCents: 100 })]),
    );

    // The bar's box held cash and isn't counted yet: not final.
    expect(field(report.body, 'final')).toBe(false);
    const boxes = await call(`/events/${event.id}/cash-boxes`, { headers: owner.auth });
    const box = String(field(boxes.body, 'items', 0, 'id'));
    const counted = await call(`/events/${event.id}/cash-boxes/${box}/count`, {
      method: 'POST',
      headers: owner.auth,
      json: { countedCents: 800 },
    });
    expectStatus(counted, 200);
    const final = await call(`/events/${event.id}/report`, { headers: owner.auth });
    expect(field(final.body, 'final')).toBe(true);
    expect(field(final.body, 'byCashBox', 0)).toMatchObject({
      expectedCents: 800,
      countedCents: 800,
      differenceCents: 0,
    });

    // Reopening to fix a mistake: not final any more.
    expectStatus(await call(`/events/${event.id}/reopen`, { method: 'POST', headers: owner.auth }), 200);
    const reopened = await call(`/events/${event.id}/report`, { headers: owner.auth });
    expect(field(reopened.body, 'final')).toBe(false);
  });

  it('deletes the customers’ push subscriptions 24 h after the close', async () => {
    const { owner, event } = await seededNight();
    const room = eventIdOf(event.id);
    const customerId = newId('customer');
    await runInDurableObject(roomFor(env, room), (_instance: EventRoom, state) => {
      for (let n = 0; n < 2; n += 1) {
        state.storage.sql.exec(
          'INSERT INTO push_subscriptions (id, customer_id, doc) VALUES (?, ?, ?)',
          newId('pushSubscription'),
          customerId,
          '{}',
        );
      }
    });
    // Nothing is due while the event is open.
    expect((await storedRoom(event.id)).dueAt).toBeUndefined();
    await openAndClose(owner, event.id);

    const { dueAt, closedAt } = await storedRoom(event.id);
    expect(dueAt).toBe(Date.parse(closedAt ?? '') + 24 * 60 * 60 * 1000);
    // Before then, the task deletes nothing.
    const early = await callRoom(env, room, 'close.purgePushSubscriptions', {}, { caller: { kind: 'system' } });
    expect(early.value).toEqual({ deleted: 0 });
    expect(early.rowsWritten).toBe(0);

    // A day later (the close moved back 25 h), they go: one row written each, and nothing is due any more.
    await runInDurableObject(roomFor(env, room), (_instance: EventRoom, state) => {
      const value = state.storage.sql.exec(`SELECT value FROM meta WHERE key = 'event'`).toArray()[0]?.['value'];
      if (typeof value !== 'string') throw new Error('No event doc');
      const doc: unknown = JSON.parse(value);
      if (typeof doc !== 'object' || doc === null) throw new Error('No event doc');
      const past = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
      state.storage.sql.exec(
        `UPDATE meta SET value = ? WHERE key = 'event'`,
        JSON.stringify({ ...doc, closedAt: past }),
      );
    });
    await expect(
      callRoom(env, room, 'menu.deleteEntry', { entryId: newId('menuEntry') }, { caller: { kind: 'system' } }),
    ).rejects.toMatchObject({ code: 'notFound' });
    const purged = await callRoom(env, room, 'close.purgePushSubscriptions', {}, { caller: { kind: 'system' } });
    expect(purged.value).toEqual({ deleted: 2 });
    expect(purged.rowsWritten).toBe(2);
    expect((await storedRoom(event.id)).dueAt).toBeUndefined();
  });
});
