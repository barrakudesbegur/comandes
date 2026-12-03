import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import type { EventRoom } from '../src/room/event-room.ts';
import { roomFor } from '../src/room/stub.ts';
import { eventIdOf, lastLogEntries, person } from './event-fixtures.ts';
import { call, expectStatus, field, text } from './helpers.ts';
import { getOrder, line, memberOrder, type Night, openNight, orderAction, TO_TABLE } from './order-fixtures.ts';

/**
 * Members take lines, not orders (ADR 0012): «De camí» is on the lines a member actually carries. A line that got
 * ready after they left, or stayed at the bar, isn't on its way. Webhooks and the member socket say which lines a
 * change touched (`change.lineIds`).
 */

interface Member {
  readonly id: string;
  readonly auth: Record<string, string>;
}

function lineIds(order: unknown): string[] {
  const lines = field(order, 'lines');
  if (!Array.isArray(lines)) throw new Error('No lines');
  return lines.map((_line, index) => text(order, 'lines', index, 'id'));
}

/** Who carries each line, `undefined` for nobody. */
function carriers(order: unknown): (string | undefined)[] {
  const lines = field(order, 'lines');
  if (!Array.isArray(lines)) throw new Error('No lines');
  return lines.map((_line, index) => {
    const taken = field(order, 'lines', index, 'taken');
    return taken === undefined ? undefined : text(taken, 'memberId');
  });
}

function ready(night: Night, member: Member, orderId: string, ids?: readonly string[]) {
  return orderAction(member, night.eventId, orderId, `tickets/${night.stationId}/ready`, {
    ...(ids === undefined ? {} : { json: { lineIds: ids } }),
  });
}

function unready(night: Night, orderId: string, ids: readonly string[]) {
  return orderAction(night.owner, night.eventId, orderId, `tickets/${night.stationId}/unready`, {
    json: { lineIds: ids },
  });
}

function handOver(night: Night, member: Member, orderId: string, ids?: readonly string[]) {
  return orderAction(member, night.eventId, orderId, 'hand-over', {
    ...(ids === undefined ? {} : { json: { lineIds: ids } }),
  });
}

async function take(eventId: string, member: Member, orderId: string) {
  const result = await call(`/events/${eventId}/orders/take`, {
    method: 'POST',
    headers: { ...member.auth, 'idempotency-key': crypto.randomUUID() },
    json: { orderIds: [orderId] },
  });
  expectStatus(result, 200);
  return field(result.body, 'orders', 0);
}

/** The last command's entries: type, the webhook's type and `change`, and the members' `change.lineIds`. */
async function lastChanges(eventId: string) {
  return (await lastLogEntries(eventId)).map((entry) => {
    const webhook = field(entry, 'webhook');
    const members = field(entry, 'members');
    return {
      type: text(entry, 'type'),
      ...(webhook === undefined ? {} : { webhook: text(webhook, 'type'), change: field(webhook, 'data', 'change') }),
      ...(members === undefined ? {} : { memberLineIds: field(members, 'change', 'lineIds') }),
    };
  });
}

/** A delivery of three lines at the bar: two beers and a water. */
async function placed(night: Night) {
  const result = await memberOrder(night.owner, night.eventId, {
    lines: [line(night.cervesa), line(night.cervesa), line(night.aigua)],
    handover: TO_TABLE,
  });
  expectStatus(result, 201);
  const order = field(result.body, 'order');
  const [first, second, third] = lineIds(order);
  if (first === undefined || second === undefined || third === undefined) throw new Error('lines');
  return { orderId: text(order, 'id'), first, second, third };
}

describe('members take lines, not orders', () => {
  it('lets two members carry different parts; a line ready after the take isn’t taken', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const jo = await person();
    const { orderId, first, second, third } = await placed(night);

    expectStatus(await ready(night, owner, orderId, [first, second]), 200);
    const annas = await take(eventId, owner, orderId);
    expect(carriers(annas)).toEqual([owner.id, owner.id, undefined]);
    expect(text(annas, 'taken', 'memberId')).toBe(owner.id);
    expect(await lastChanges(eventId)).toEqual([
      {
        type: 'order.taken',
        webhook: 'order.taken',
        change: { type: 'order.taken', lineIds: [first, second] },
        memberLineIds: [first, second],
      },
    ]);

    // The water gets ready after the take: it's at the bar, not on its way.
    const water = await ready(night, owner, orderId, [third]);
    expect(water.body).toMatchObject({ status: 'ready' });
    expect(carriers(water.body)).toEqual([owner.id, owner.id, undefined]);

    // Jo takes it: only the water is theirs.
    const jos = await take(eventId, jo, orderId);
    expect(carriers(jos)).toEqual([owner.id, owner.id, jo.id]);
    expect(text(jos, 'taken', 'memberId')).toBe(jo.id);
    expect(await lastChanges(eventId)).toMatchObject([{ change: { type: 'order.taken', lineIds: [third] } }]);

    // Jo hands over the water only: the owner still carries the beers.
    const part = await handOver(night, jo, orderId, [third]);
    expectStatus(part, 200);
    expect(part.body).toMatchObject({ status: 'ready', taken: { memberId: owner.id } });
    expect(carriers(part.body)).toEqual([owner.id, owner.id, jo.id]);
    expect(await lastChanges(eventId)).toEqual([
      {
        type: 'order.lines_handed_over',
        webhook: 'order.updated',
        change: { type: 'order.lines_handed_over', lineIds: [third] },
        memberLineIds: [third],
      },
    ]);
  });

  it('clears only the handing member’s marks on the lines they didn’t hand over', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const jo = await person();
    const { orderId, first, second, third } = await placed(night);
    expectStatus(await ready(night, owner, orderId, [first, second]), 200);
    await take(eventId, owner, orderId);
    expectStatus(await ready(night, owner, orderId, [third]), 200);
    await take(eventId, jo, orderId);

    // The tray was full: the owner brings one beer, and the other is to bring again.
    const part = await handOver(night, owner, orderId, [first]);
    expectStatus(part, 200);
    expect(carriers(part.body)).toEqual([owner.id, undefined, jo.id]);
    expect(part.body).toMatchObject({ taken: { memberId: jo.id } });
    // The beer handed over, and the one whose mark went.
    expect(await lastChanges(eventId)).toMatchObject([{ change: { lineIds: [first, second] } }]);
  });

  it('moves a stuck order to whoever takes it, and taking again with nothing new changes nothing', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const jo = await person();
    const { orderId } = await placed(night);
    expectStatus(await ready(night, owner, orderId), 200);
    const annas = await take(eventId, owner, orderId);
    const again = await take(eventId, owner, orderId);
    expect(field(again, 'version')).toBe(field(annas, 'version'));

    const moved = await take(eventId, jo, orderId);
    expect(carriers(moved)).toEqual([jo.id, jo.id, jo.id]);
    expect(moved).toMatchObject({ taken: { memberId: jo.id } });
  });

  it('clears taken from lines no longer ready', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const { orderId, first, second, third } = await placed(night);
    expectStatus(await ready(night, owner, orderId), 200);
    await take(eventId, owner, orderId);
    const undone = await unready(night, orderId, [third]);
    expectStatus(undone, 200);
    expect(undone.body).toMatchObject({ status: 'placed', taken: { memberId: owner.id } });
    expect(carriers(undone.body)).toEqual([owner.id, owner.id, undefined]);
    expect(field(undone.body, 'lines', 2)).not.toHaveProperty('readyAt');
    const entries = await lastChanges(eventId);
    expect(entries.map((entry) => entry.type)).toEqual(['order.ticket_unready', 'order.unready']);
    // Every entry of the command carries the lines it touched.
    expect(entries).toMatchObject([
      { memberLineIds: [third] },
      { webhook: 'order.updated', change: { type: 'order.unready', lineIds: [third] }, memberLineIds: [third] },
    ]);
    expect([first, second]).not.toContain(third);
  });

  it('says what changed on webhooks: a part ready, the whole order ready', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const { orderId, first, second, third } = await placed(night);

    expectStatus(await ready(night, owner, orderId, [first]), 200);
    expect(await lastChanges(eventId)).toEqual([
      {
        type: 'order.ticket_ready',
        webhook: 'order.updated',
        change: { type: 'order.ticket_ready', lineIds: [first] },
        memberLineIds: [first],
      },
    ]);

    expectStatus(await ready(night, owner, orderId), 200);
    expect(await lastChanges(eventId)).toEqual([
      { type: 'order.ticket_ready', memberLineIds: [second, third] },
      {
        type: 'order.ready',
        webhook: 'order.ready',
        change: { type: 'order.ready', lineIds: [second, third] },
        memberLineIds: [second, third],
      },
    ]);
  });

  it('reads an order taken before lines carried it with the mark on the lines that were to bring', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const jo = await person();
    const { orderId, first, second, third } = await placed(night);
    expectStatus(await ready(night, owner, orderId, [first, second]), 200);
    const takenAt = '2026-12-27T20:00:00.000Z';
    // Rewrite its row as the room stored it before: the order taken, its lines without the mark.
    await runInDurableObject(roomFor(env, eventIdOf(eventId)), (_room: EventRoom, state) => {
      const row = state.storage.sql.exec('SELECT doc FROM orders WHERE id = ?', orderId).one();
      const raw = row['doc'];
      if (typeof raw !== 'string') throw new Error('doc');
      const doc: unknown = JSON.parse(raw);
      if (typeof doc !== 'object' || doc === null) throw new Error('doc');
      // The room's own row, just checked to be an object: its stored order document.
      const stored = doc as { lines: Record<string, unknown>[] };
      const legacy = {
        ...stored,
        taken: { memberId: jo.id, at: takenAt },
        lines: stored.lines.map(({ taken: _taken, ...rest }) => rest),
      };
      state.storage.sql.exec('UPDATE orders SET doc = ? WHERE id = ?', JSON.stringify(legacy), orderId);
    });
    // A refused command rolls back, so the room reads its rows again.
    const refused = await handOver(night, owner, orderId, ['lin_01aaaaaaaaaaaaaaaaaaaaaaaa']);
    expectStatus(refused, 409);

    const read = await getOrder(owner, eventId, orderId);
    expect(carriers(read)).toEqual([jo.id, jo.id, undefined]);
    expect(field(read, 'lines', 0, 'taken')).toEqual({ memberId: jo.id, at: takenAt });

    // And it moves on as any other: the water ready later is to take, and the next change touches only it.
    expectStatus(await ready(night, owner, orderId, [third]), 200);
    expect(await lastChanges(eventId)).toMatchObject([
      { memberLineIds: [third] },
      { change: { type: 'order.ready', lineIds: [third] } },
    ]);
  });
});
