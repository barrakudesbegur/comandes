import { describe, expect, it } from 'vitest';

import {
  addEntry,
  createCategory,
  createProduct,
  creating,
  lastLogEntries,
  type Person,
  sharedDevice,
} from './event-fixtures.ts';
import { call, expectStatus, field, text } from './helpers.ts';
import {
  expectProblem,
  line,
  type MenuItem,
  memberOrder,
  type Night,
  ON_THE_SPOT,
  openNight,
  orderAction,
  PICKUP,
} from './order-fixtures.ts';

/**
 * Orders on the spot that wait (domain.md › Handover per kind), and stations that prepare nothing (`prepares: false`):
 * - lines at the placing tablet's own station are done at once; from a phone, every station's lines wait;
 * - an order with nothing left to prepare is handed over at once; otherwise it's placed with no number, its other
 *   stations' tickets queue, and it's handed over by itself when the last one is ready;
 * - a station that prepares nothing starts its tickets ready, for every kind of handover.
 */

interface Entry {
  readonly type: string;
  readonly public?: unknown;
  readonly webhook?: { readonly type: string };
  readonly members?: { readonly order?: { readonly status?: string } };
}

function entries(value: readonly unknown[]): Entry[] {
  return value.map((entry) => entry as Entry); // Log entries as the room stores them (LogEntrySchema).
}

/** A second station and an entry it prepares. */
async function stationWithEntry(
  night: Night,
  station: { readonly name: string; readonly prepares?: boolean },
  product: { readonly name: string; readonly priceCents: number },
): Promise<{ readonly stationId: string; readonly item: MenuItem }> {
  const { owner, eventId } = night;
  const created = await call(`/events/${eventId}/stations`, {
    method: 'POST',
    headers: creating(owner),
    json: station,
  });
  expectStatus(created, 201);
  expect(field(created.body, 'prepares')).toBe(station.prepares ?? true);
  const stationId = text(created.body, 'id');
  const categoryId = await createCategory(owner, product.name);
  const catalog = await createProduct(owner, {
    name: product.name,
    categoryId,
    variants: [{ name: product.name, defaultPriceCents: product.priceCents }],
  });
  const entry = await addEntry(owner, eventId, { productId: catalog.id, stationId });
  return { stationId, item: { id: entry.id, variantIds: catalog.variantIds, optionIds: catalog.optionIds } };
}

/** The bar's tablet, with the owner as the acting member. */
async function barTablet(night: Night): Promise<{ readonly auth: Record<string, string> }> {
  const tablet = await sharedDevice(night.owner, night.eventId, night.stationId);
  return { auth: { ...tablet, 'comandes-acting-member': night.owner.id } };
}

function ready(member: Person | { readonly auth: Record<string, string> }, night: Night, orderId: string, at: string) {
  return orderAction(member, night.eventId, orderId, `tickets/${at}/ready`);
}

describe('orders on the spot', () => {
  it('from a phone: waits at its station with no number, then is handed over by itself once ready', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, {
      lines: [line(night.cervesa, 2), { kind: 'customAmount', description: 'Gel', amountCents: 100 }],
      handover: ON_THE_SPOT,
    });
    expectStatus(placed, 201);
    const order = field(placed.body, 'order');
    expect(order).toMatchObject({
      status: 'placed',
      handover: { kind: 'onTheSpot' },
      placedBy: { memberId: owner.id },
      tickets: [{ stationId: night.stationId, status: 'preparing' }],
    });
    expect(order).not.toHaveProperty('number');
    const orderId = text(order, 'id');
    // Placed for the bar's queue, but never on the ready board.
    const onPlacing = entries(await lastLogEntries(eventId));
    expect(onPlacing.map((entry) => entry.type)).toEqual(['order.placed']);
    expect(onPlacing.filter((entry) => entry.public !== undefined)).toEqual([]);

    const done = await ready(owner, night, orderId, night.stationId);
    expectStatus(done, 200);
    expect(done.body).toMatchObject({ status: 'handedOver', paymentState: 'unpaid' });
    expect(field(done.body, 'readyAt')).toBe(field(done.body, 'handedOverAt'));
    expect(done.body).not.toHaveProperty('number');
    const onReady = entries(await lastLogEntries(eventId));
    expect(onReady.map((entry) => entry.type)).toEqual(['order.ticket_ready', 'order.ready', 'order.handed_over']);
    expect(onReady.flatMap((entry) => (entry.webhook === undefined ? [] : [entry.webhook.type]))).toEqual([
      'order.ready',
      'order.handed_over',
    ]);
    expect(onReady.filter((entry) => entry.public !== undefined)).toEqual([]);

    // «Desfer» comes too late: it's been handed over.
    const undo = await orderAction(owner, eventId, orderId, `tickets/${night.stationId}/unready`);
    expectProblem(undo, 409, 'invalidTransition');
    // It can still be paid afterwards.
    const paid = await orderAction(owner, eventId, orderId, 'payments', {
      json: { method: 'cash', amountCents: 700, tenderedCents: 1000 },
      headers: { 'idempotency-key': crypto.randomUUID() },
    });
    expectStatus(paid, 201);
  });

  it('from the bar’s tablet: the bar’s own lines are done at once, and another station’s wait', async () => {
    const night = await openNight();
    const { eventId } = night;
    const kitchen = await stationWithEntry(night, { name: 'Cuina' }, { name: 'Entrepà', priceCents: 500 });
    const tablet = await barTablet(night);

    const atOnce = await memberOrder(tablet, eventId, { lines: [line(night.aigua)], handover: ON_THE_SPOT });
    expectStatus(atOnce, 201);
    // Handed over line by line as it was placed (ADR 0010): no ticket is left to prepare.
    expect(field(atOnce.body, 'order')).toMatchObject({
      status: 'handedOver',
      tickets: [],
      lines: [{ handedOver: { memberId: night.owner.id } }],
    });
    expect(field(atOnce.body, 'order')).not.toHaveProperty('number');
    expect(entries(await lastLogEntries(eventId)).map((entry) => entry.type)).toEqual([
      'order.placed',
      'order.handed_over',
    ]);

    const waits = await memberOrder(tablet, eventId, {
      lines: [line(night.aigua), line(kitchen.item)],
      handover: ON_THE_SPOT,
    });
    expectStatus(waits, 201);
    const order = field(waits.body, 'order');
    // The water was handed over at once; only the kitchen's part is left to prepare.
    expect(order).toMatchObject({
      status: 'placed',
      tickets: [{ stationId: kitchen.stationId, status: 'preparing' }],
      lines: [{ kind: 'menuEntry' }, { kind: 'menuEntry' }],
    });
    expect(field(order, 'lines', 0, 'handedOver', 'at')).toBeTypeOf('string');
    expect(field(order, 'lines', 1)).not.toHaveProperty('handedOver');
    expect(order).not.toHaveProperty('number');
    // The kitchen, from any device, marks its ticket ready: that hands it over.
    const done = await ready(night.owner, night, text(order, 'id'), kitchen.stationId);
    expectStatus(done, 200);
    expect(done.body).toMatchObject({ status: 'handedOver' });
  });

  it('removing the last line it waits for hands it over too', async () => {
    const night = await openNight();
    const kitchen = await stationWithEntry(night, { name: 'Cuina' }, { name: 'Entrepà', priceCents: 500 });
    const tablet = await barTablet(night);
    const placed = await memberOrder(tablet, night.eventId, {
      lines: [line(night.aigua), line(kitchen.item)],
      handover: ON_THE_SPOT,
    });
    expectStatus(placed, 201);
    const order = field(placed.body, 'order');
    const kitchenLine = text(order, 'lines', 1, 'id');
    const removed = await orderAction(night.owner, night.eventId, text(order, 'id'), `lines/${kitchenLine}/remove`, {
      json: { reason: 'other', note: 'No en queden' },
      version: Number(field(order, 'version')),
    });
    expectStatus(removed, 200);
    expect(field(removed.body, 'order')).toMatchObject({ status: 'handedOver' });
  });
});

describe('stations that prepare nothing', () => {
  it('start their tickets ready: a pickup of cards alone is ready at once, with its number', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const cards = await stationWithEntry(
      night,
      { name: 'Cartrons', prepares: false },
      { name: 'Cartró', priceCents: 300 },
    );

    const alone = await memberOrder(owner, eventId, { lines: [line(cards.item, 2)], handover: PICKUP });
    expectStatus(alone, 201);
    expect(field(alone.body, 'order')).toMatchObject({
      status: 'ready',
      number: 1,
      tickets: [{ stationId: cards.stationId, status: 'ready' }],
    });
    expect(entries(await lastLogEntries(eventId)).map((entry) => entry.type)).toEqual(['order.placed', 'order.ready']);

    // With something the bar prepares, only the bar's ticket queues.
    const mixed = await memberOrder(owner, eventId, {
      lines: [line(cards.item), line(night.aigua)],
      handover: PICKUP,
    });
    expect(field(mixed.body, 'order')).toMatchObject({
      status: 'placed',
      number: 2,
      tickets: [
        { stationId: cards.stationId, status: 'ready' },
        { stationId: night.stationId, status: 'preparing' },
      ],
    });

    // On the spot from a phone, cards alone are handed over at once.
    const spot = await memberOrder(owner, eventId, { lines: [line(cards.item)], handover: ON_THE_SPOT });
    expect(field(spot.body, 'order')).toMatchObject({ status: 'handedOver' });

    // `prepares` is kept and can be changed; it applies to the orders placed after.
    const stations = await call(`/events/${eventId}/stations`, { headers: owner.auth });
    expect(field(stations.body, 'items')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: night.stationId, prepares: true }),
        expect.objectContaining({ id: cards.stationId, prepares: false }),
      ]),
    );
    const changed = await call(`/events/${eventId}/stations/${cards.stationId}`, {
      method: 'PATCH',
      headers: owner.auth,
      json: { prepares: true },
    });
    expectStatus(changed, 200);
    expect(field(changed.body, 'prepares')).toBe(true);
    const after = await memberOrder(owner, eventId, { lines: [line(cards.item)], handover: PICKUP });
    expect(field(after.body, 'order')).toMatchObject({
      status: 'placed',
      tickets: [{ stationId: cards.stationId, status: 'preparing' }],
    });
    // The first order is untouched.
    const first = await call(`/events/${eventId}/orders/${text(alone.body, 'order', 'id')}`, { headers: owner.auth });
    expect(field(first.body, 'status')).toBe('ready');
  });
});
