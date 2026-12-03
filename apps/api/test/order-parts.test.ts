import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import type { EventRoom } from '../src/room/event-room.ts';
import { roomFor } from '../src/room/stub.ts';
import { eventIdOf, lastLogEntries, person } from './event-fixtures.ts';
import { call, expectStatus, field, text } from './helpers.ts';
import {
  customerHeaders,
  customerOrder,
  expectProblem,
  getOrder,
  line,
  memberOrder,
  type Night,
  openNight,
  orderAction,
  pay,
  PICKUP,
  TO_TABLE,
  version,
} from './order-fixtures.ts';

/**
 * Handing an order over in parts (ADR 0010, domain.md › Order states):
 * - the tray: lines handed over as the order is placed never reach a station's queue; the rest is prepared and
 *   brought later, and the order keeps its number until every line is handed over;
 * - drinks first: a station marks part of its ticket ready, a member brings that part, the rest comes later;
 * - pickups collected in parts, on the ready board while a part waits;
 * - a payment at a partial handover hands nothing else over; a handed-over line can't be removed, and only a manager
 *   can cancel what's left;
 * - orders stored before lines carried their own marks read the same.
 */

interface Entry {
  readonly type: string;
  readonly public?: { readonly change?: { readonly kind: string; readonly number: number } };
  readonly webhook?: { readonly type: string };
  readonly customer?: { readonly message?: { readonly type?: string } };
}

function entries(value: readonly unknown[]): Entry[] {
  return value.map((entry) => entry as Entry); // Log entries as the room stores them (LogEntrySchema).
}

async function lastTypes(eventId: string): Promise<string[]> {
  return entries(await lastLogEntries(eventId)).map((entry) => entry.type);
}

function lineIds(order: unknown): string[] {
  const lines = field(order, 'lines');
  if (!Array.isArray(lines)) throw new Error('No lines');
  return lines.map((_line, index) => text(order, 'lines', index, 'id'));
}

function ready(night: Night, orderId: string, body?: { readonly lineIds: readonly string[] }) {
  return orderAction(night.owner, night.eventId, orderId, `tickets/${night.stationId}/ready`, {
    ...(body === undefined ? {} : { json: body }),
  });
}

function handOver(night: Night, orderId: string, body?: { readonly lineIds: readonly string[] }) {
  return orderAction(night.owner, night.eventId, orderId, 'hand-over', {
    ...(body === undefined ? {} : { json: body }),
  });
}

describe('handing an order over in parts', () => {
  it('the tray: what the member carries is handed over at placing, and only the rest goes to the bar', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const placed = await memberOrder(owner, eventId, {
      lines: [
        line(night.cervesa, 1, { handOverNow: true }),
        line(night.aigua, 1, { handOverNow: true }),
        line(night.pizza),
      ],
      handover: TO_TABLE,
    });
    expectStatus(placed, 201);
    const order = field(placed.body, 'order');
    const [beer, water, slice] = lineIds(order);
    expect(order).toMatchObject({
      status: 'placed',
      number: 1,
      lines: [{ handedOver: { memberId: owner.id } }, { handedOver: { memberId: owner.id } }, { kind: 'menuEntry' }],
      // The bar's ticket holds only the pizza: the tray's lines never reach its queue.
      tickets: [{ stationId: night.stationId, status: 'preparing', lineIds: [slice] }],
    });
    expect(field(order, 'lines', 0, 'readyAt')).toBeTypeOf('string');
    expect(field(order, 'lines', 2)).not.toHaveProperty('handedOver');
    expect(beer).toBeDefined();
    expect(water).toBeDefined();

    // Charging everything now hands nothing else over.
    const paid = await pay(owner, eventId, text(order, 'id'), { method: 'cash', amountCents: 800 });
    expectStatus(paid, 201);
    const afterPaying = await getOrder(owner, eventId, text(order, 'id'));
    expect(afterPaying).toMatchObject({ status: 'placed', paymentState: 'paid' });

    // The bar's queue has it; then it's ready, taken, and brought: the order closes with the last part.
    const queue = await call(`/events/${eventId}/orders?stationId=${night.stationId}`, { headers: owner.auth });
    expectStatus(queue, 200);
    expect(JSON.stringify(queue.body)).toContain(text(order, 'id'));
    expectStatus(await ready(night, text(order, 'id')), 200);
    const taken = await call(`/events/${eventId}/orders/take`, {
      method: 'POST',
      headers: { ...owner.auth, 'idempotency-key': crypto.randomUUID() },
      json: { orderIds: [text(order, 'id')] },
    });
    expectStatus(taken, 200);
    const done = await handOver(night, text(order, 'id'));
    expectStatus(done, 200);
    expect(done.body).toMatchObject({ status: 'handedOver', tickets: [] });
    expect(text(done.body, 'handedOverAt')).toBe(text(done.body, 'lines', 2, 'handedOver', 'at'));
    expect(await lastTypes(eventId)).toEqual(['order.handed_over']);
  });

  it('drinks first: part of the bar’s ticket is ready and brought, the rest comes later', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const placed = await memberOrder(owner, eventId, {
      lines: [line(night.cervesa, 2), line(night.pizza)],
      handover: TO_TABLE,
    });
    expectStatus(placed, 201);
    const order = field(placed.body, 'order');
    const orderId = text(order, 'id');
    const [beer, slice] = lineIds(order);
    if (beer === undefined || slice === undefined) throw new Error('lines');

    // From any device: the owner's phone marks the beers ready.
    const partReady = await ready(night, orderId, { lineIds: [beer] });
    expectStatus(partReady, 200);
    expect(partReady.body).toMatchObject({
      status: 'placed',
      tickets: [{ status: 'preparing', lineIds: [beer, slice] }],
    });
    expect(field(partReady.body, 'lines', 0, 'readyAt')).toBeTypeOf('string');
    expect(field(partReady.body, 'lines', 1)).not.toHaveProperty('readyAt');
    const readyEntries = entries(await lastLogEntries(eventId));
    expect(readyEntries.map((entry) => entry.type)).toEqual(['order.ticket_ready']);
    // A part ready, the whole order not: an `order.updated` for receivers.
    expect(readyEntries[0]?.webhook?.type).toBe('order.updated');

    // «M'ho emporto» works on the ready part; handing over takes what's ready.
    const taken = await call(`/events/${eventId}/orders/take`, {
      method: 'POST',
      headers: { ...owner.auth, 'idempotency-key': crypto.randomUUID() },
      json: { orderIds: [orderId] },
    });
    expectStatus(taken, 200);
    const part = await handOver(night, orderId);
    expectStatus(part, 200);
    expect(part.body).toMatchObject({
      status: 'placed',
      number: 1,
      lines: [{ handedOver: { memberId: owner.id } }, { kind: 'menuEntry' }],
      tickets: [{ status: 'preparing', lineIds: [slice] }],
    });
    // Brought: the taken mark goes until the rest is ready.
    expect(part.body).not.toHaveProperty('taken');
    expect(part.body).not.toHaveProperty('handedOverAt');
    const partEntries = entries(await lastLogEntries(eventId));
    expect(partEntries.map((entry) => entry.type)).toEqual(['order.lines_handed_over']);
    expect(partEntries[0]?.webhook?.type).toBe('order.updated');

    // The number stays held while the rest is prepared.
    const next = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    expect(field(next.body, 'order', 'number')).toBe(2);

    // The rest: ready (the whole order now), then brought.
    const rest = await ready(night, orderId);
    expect(rest.body).toMatchObject({ status: 'ready' });
    expect(await lastTypes(eventId)).toEqual(['order.ticket_ready', 'order.ready']);
    const last = entries(await lastLogEntries(eventId));
    // The part's entry tells only members when the whole order moved with it.
    expect(last[0]?.webhook).toBeUndefined();
    const done = await handOver(night, orderId);
    expect(done.body).toMatchObject({ status: 'handedOver' });
    expect(text(done.body, 'handedOverAt')).toBe(text(done.body, 'lines', 1, 'handedOver', 'at'));

    // Handing over again, or a line already handed over, is refused.
    expectProblem(await handOver(night, orderId), 409, 'invalidTransition');
  });

  it('a member hands over exactly the lines they carry, ready or not', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const placed = await memberOrder(owner, eventId, {
      lines: [line(night.cervesa), line(night.aigua)],
      handover: TO_TABLE,
    });
    const orderId = text(placed.body, 'order', 'id');
    const [beer, water] = lineIds(field(placed.body, 'order'));
    if (beer === undefined || water === undefined) throw new Error('lines');
    // Nothing ready: handing over «what's ready» has nothing to hand over.
    expectProblem(await handOver(night, orderId), 409, 'invalidTransition');
    // The bar gave the water straight to the member: it's ready and handed over at once.
    const water1 = await handOver(night, orderId, { lineIds: [water] });
    expectStatus(water1, 200);
    expect(water1.body).toMatchObject({
      status: 'placed',
    });
    expect(field(water1.body, 'lines', 1, 'readyAt')).toBeTypeOf('string');
    expect(field(water1.body, 'lines', 1, 'handedOver', 'at')).toBeTypeOf('string');
    // A line of another order, or one handed over already, is refused.
    expectProblem(await handOver(night, orderId, { lineIds: [water] }), 409, 'invalidTransition');
    expectProblem(
      await handOver(night, orderId, { lineIds: ['lin_01aaaaaaaaaaaaaaaaaaaaaaaa'] }),
      409,
      'invalidTransition',
    );
  });

  it('a pickup is collected in parts, on the ready board while a part waits', async () => {
    const night = await openNight();
    const { eventId } = night;
    const placed = await customerOrder(eventId, {
      lines: [line(night.cervesa), line(night.pizza)],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      expectedTotalCents: 650,
    });
    expectStatus(placed, 201);
    const order = field(placed.body, 'order');
    const orderId = text(order, 'id');
    const number = Number(field(order, 'number'));
    const token = text(placed.body, 'customer', 'token');
    const [beer] = lineIds(order);
    if (beer === undefined) throw new Error('lines');

    expectStatus(await ready(night, orderId, { lineIds: [beer] }), 200);
    const readyEntry = entries(await lastLogEntries(eventId))[0];
    expect(readyEntry?.public?.change).toEqual({ kind: 'ready', number });
    expect(readyEntry?.customer?.message?.type).toBe('order.updated');

    expectStatus(await handOver(night, orderId), 200);
    const collected = entries(await lastLogEntries(eventId))[0];
    // Collected: back to «preparing» on the board until the pizza is ready.
    expect(collected?.public?.change).toEqual({ kind: 'preparing', number });

    // The customer has a part: they can't cancel the rest themselves.
    const current = version(await getOrder(night.owner, eventId, orderId));
    const cancel = await call(`/events/${eventId}/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: {
        ...customerHeaders(token),
        'idempotency-key': crypto.randomUUID(),
        'if-match': `"${String(current)}"`,
      },
    });
    expectProblem(cancel, 403, 'forbidden');
  });

  it('a payment at a partial handover hands nothing else over', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const placed = await memberOrder(owner, eventId, {
      lines: [line(night.cervesa), line(night.pizza)],
      handover: TO_TABLE,
    });
    const orderId = text(placed.body, 'order', 'id');
    const [beer] = lineIds(field(placed.body, 'order'));
    if (beer === undefined) throw new Error('lines');
    expectStatus(await ready(night, orderId), 200);
    const taken = await call(`/events/${eventId}/orders/take`, {
      method: 'POST',
      headers: { ...owner.auth, 'idempotency-key': crypto.randomUUID() },
      json: { orderIds: [orderId] },
    });
    expectStatus(taken, 200);
    // The member carries only the beer: they hand it over, then charge everything.
    const part = await handOver(night, orderId, { lineIds: [beer] });
    expect(part.body).toMatchObject({ status: 'ready' });
    expect(part.body).not.toHaveProperty('taken');
    const paid = await pay(owner, eventId, orderId, { method: 'cash', amountCents: 650 });
    expectStatus(paid, 201);
    const after = await getOrder(owner, eventId, orderId);
    expect(after).toMatchObject({ status: 'ready', paymentState: 'paid' });
    expect(field(after, 'lines', 1)).not.toHaveProperty('handedOver');
  });

  it('a handed-over line can’t be removed, and only a manager cancels the rest', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const jo = await person();
    const placed = await memberOrder(owner, eventId, {
      lines: [line(night.cervesa, 1, { handOverNow: true }), line(night.pizza)],
      handover: TO_TABLE,
    });
    const order = field(placed.body, 'order');
    const orderId = text(order, 'id');
    const [beer] = lineIds(order);
    if (beer === undefined) throw new Error('lines');

    const remove = await orderAction(owner, eventId, orderId, `lines/${beer}/remove`, {
      json: { reason: 'idCheckFailed' },
      version: version(order),
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    expectProblem(remove, 409, 'invalidTransition');

    const byMember = await orderAction(jo, eventId, orderId, 'cancel', {
      version: version(order),
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    expectProblem(byMember, 403, 'approvalRequired');

    // The manager cancels: only the pizza goes back to stock (the beer was drunk).
    const byManager = await orderAction(owner, eventId, orderId, 'cancel', {
      version: version(order),
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    expectStatus(byManager, 200);
    expect(byManager.body).toMatchObject({ status: 'cancelled' });
    const menu = await call(`/events/${eventId}/menu/entries`, { headers: owner.auth });
    expect(JSON.stringify(menu.body)).toContain('"remaining":2');
  });

  it('reads an order stored before lines carried their own marks', async () => {
    const night = await openNight();
    const { eventId, owner } = night;
    const placed = await memberOrder(owner, eventId, {
      lines: [line(night.cervesa), line(night.aigua)],
      handover: TO_TABLE,
    });
    const orderId = text(placed.body, 'order', 'id');
    const room = roomFor(env, eventIdOf(eventId));
    // Rewrite its row as the room stored it before: tickets with their status, lines without marks.
    await runInDurableObject(room, (_room: EventRoom, state) => {
      const row = state.storage.sql.exec('SELECT doc FROM orders WHERE id = ?', orderId).one();
      const raw = row['doc'];
      if (typeof raw !== 'string') throw new Error('doc');
      const doc: unknown = JSON.parse(raw);
      if (typeof doc !== 'object' || doc === null) throw new Error('doc');
      // The room's own row, just checked to be an object: its stored order document.
      const stored = doc as { lines: Record<string, unknown>[]; tickets: unknown[]; status: string; readyAt?: string };
      const readyAt = '2026-12-27T20:00:00.000Z';
      const legacy = {
        ...stored,
        status: 'ready',
        readyAt,
        lines: stored.lines.map(({ readyAt: _readyAt, handedOver: _handedOver, ...rest }) => rest),
        tickets: [{ stationId: night.stationId, status: 'ready', readyAt }],
      };
      state.storage.sql.exec(
        'UPDATE orders SET status = ?, doc = ? WHERE id = ?',
        'ready',
        JSON.stringify(legacy),
        orderId,
      );
    });
    // A refused command rolls back, so the room reads its rows again.
    expectProblem(
      await handOver(night, orderId, { lineIds: ['lin_01aaaaaaaaaaaaaaaaaaaaaaaa'] }),
      409,
      'invalidTransition',
    );

    const read = await getOrder(owner, eventId, orderId);
    expect(read).toMatchObject({
      status: 'ready',
      lines: [{ readyAt: '2026-12-27T20:00:00.000Z' }, { readyAt: '2026-12-27T20:00:00.000Z' }],
      tickets: [{ stationId: night.stationId, status: 'ready' }],
    });
    // And it moves on as any other: one part, then the rest.
    const [beer] = lineIds(read);
    if (beer === undefined) throw new Error('lines');
    const part = await handOver(night, orderId, { lineIds: [beer] });
    expect(part.body).toMatchObject({ status: 'ready', lines: [{ handedOver: { memberId: owner.id } }, {}] });
    expect((await handOver(night, orderId)).body).toMatchObject({ status: 'handedOver' });
  });
});
