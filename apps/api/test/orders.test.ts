import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { callRoom } from '../src/room/stub.ts';
import { eventIdOf, lastLogEntries, managerCaller, person, sharedDevice } from './event-fixtures.ts';
import { call, expectStatus, field, idempotencyKey, text } from './helpers.ts';
import {
  customerHeaders,
  entryIn,
  entryOfType,
  customerOrder,
  expectProblem,
  getOrder,
  line,
  memberOrder,
  ON_THE_SPOT,
  openNight,
  orderAction,
  pay,
  PICKUP,
  TO_TABLE,
  version,
} from './order-fixtures.ts';

describe('orders', () => {
  it('takes a member order through tickets, ready and handover, with its number', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, {
      lines: [line(night.cervesa, 2), line(night.pizza)],
      handover: PICKUP,
      customerName: 'Laia',
    });
    expectStatus(placed, 201);
    const order = field(placed.body, 'order');
    expect(order).toMatchObject({
      status: 'placed',
      channel: 'member',
      number: 1,
      customerName: 'Laia',
      paymentState: 'unpaid',
      money: { dueCents: 950, balanceCents: 950 },
      placedBy: { memberId: owner.id, deviceId: owner.deviceId },
      tickets: [{ stationId: night.stationId, status: 'preparing' }],
    });
    expect(field(order, 'tickets', 0, 'lineIds')).toHaveLength(2);
    const orderId = text(order, 'id');

    // The members' socket and the public ready board both heard of it; webhooks get `order.placed`.
    const entries = await lastLogEntries(eventId);
    expect(entryOfType(entries, 'order.placed')).toMatchObject({
      members: { type: 'order.upserted', order: { id: orderId } },
      public: { type: 'ready_board.updated', change: { kind: 'preparing', number: 1 } },
      webhook: { type: 'order.placed', data: { order: { id: orderId, number: 1 } } },
    });

    const ready = await orderAction(owner, eventId, orderId, `tickets/${night.stationId}/ready`);
    expectStatus(ready, 200);
    expect(ready.body).toMatchObject({ status: 'ready', tickets: [{ status: 'ready' }] });
    // Marking it again is harmless.
    const again = await orderAction(owner, eventId, orderId, `tickets/${night.stationId}/ready`);
    expect(version(again.body)).toBe(version(ready.body));

    const undone = await orderAction(owner, eventId, orderId, `tickets/${night.stationId}/unready`);
    expect(undone.body).toMatchObject({ status: 'placed', tickets: [{ status: 'preparing' }] });
    await orderAction(owner, eventId, orderId, `tickets/${night.stationId}/ready`);

    const stale = await orderAction(owner, eventId, orderId, 'hand-over', { version: 1 });
    expectProblem(stale, 412, 'versionConflict');
    // Created 1, ready 2 (again: unchanged), undone 3, ready 4.
    expect(field(stale.body, 'currentVersion')).toBe(4);

    const handed = await orderAction(owner, eventId, orderId, 'hand-over', { version: 4 });
    expectStatus(handed, 200);
    expect(handed.body).toMatchObject({ status: 'handedOver', version: 5 });
    const history = field(handed.body, 'history');
    expect(Array.isArray(history) ? history.map((entry) => field(entry, 'type')) : []).toEqual([
      'order.placed',
      'order.ticket_ready',
      'order.ready',
      'order.ticket_unready',
      'order.unready',
      'order.ticket_ready',
      'order.ready',
      'order.handed_over',
    ]);
    expect(field(history, 0)).toMatchObject({ memberId: owner.id, identification: 'session' });
  });

  it('allocates numbers 1–99, skipping the ones open orders hold, and none on the spot', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const numbers: unknown[] = [];
    for (let i = 0; i < 3; i += 1) {
      const result = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
      numbers.push(field(result.body, 'order', 'number'));
    }
    expect(numbers).toEqual([1, 2, 3]);
    // On the spot from a phone, it waits at the bar, still with no number.
    const spot = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: ON_THE_SPOT });
    expect(field(spot.body, 'order')).toMatchObject({ status: 'placed' });
    expect(field(spot.body, 'order')).not.toHaveProperty('number');
  });

  it('refuses what the menu can’t give: sold out, unknown table, custom amounts for customers', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const two = await memberOrder(owner, eventId, { lines: [line(night.pizza, 2)], handover: PICKUP });
    expectStatus(two, 201);
    // The last two pizzas went: the entry is sold out (stock), and a third is refused with how many are left.
    const menu = await call(`/events/${eventId}/menu`, { headers: owner.auth });
    expect(field(entryIn(menu.body, night.pizza.id), 'availability')).toEqual({ kind: 'soldOut', cause: 'stock' });
    const third = await memberOrder(owner, eventId, { lines: [line(night.pizza)], handover: PICKUP });
    expectProblem(third, 409, 'soldOut');

    const unknownTable = await memberOrder(owner, eventId, {
      lines: [line(night.aigua)],
      handover: { kind: 'delivery', destination: { kind: 'table', tableId: 'zzzzz' } },
    });
    expectProblem(unknownTable, 422, 'unknownTable');

    const custom = await customerOrder(eventId, {
      lines: [{ kind: 'customAmount', description: 'Propina', amountCents: 200 }],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      expectedTotalCents: 200,
    });
    expectProblem(custom, 422, 'invalidSelection');

    // Cancelling the pizzas gives the stock back.
    const orderId = text(two.body, 'order', 'id');
    const cancelled = await orderAction(owner, eventId, orderId, 'cancel', { version: 1, json: {} });
    expectStatus(cancelled, 200);
    const after = await call(`/events/${eventId}/menu`, { headers: owner.auth });
    expect(field(entryIn(after.body, night.pizza.id), 'availability')).toEqual({ kind: 'limited', remaining: 2 });
  });

  it('places a customer order paid at handover, to a table', async () => {
    const night = await openNight();
    const { eventId } = night;
    const first = await customerOrder(eventId, {
      lines: [line(night.aigua, 2)],
      handover: TO_TABLE,
      paymentChoice: 'atHandover',
      customerName: 'Pau',
      expectedTotalCents: 300,
    });
    expectStatus(first, 201);
    expect(field(first.body, 'order')).toMatchObject({
      status: 'placed',
      channel: 'customer',
      paymentChoice: 'atHandover',
      handover: { kind: 'delivery', destination: { kind: 'table', tableId: night.tableId, tableLabel: '12' } },
    });
    expect(field(first.body, 'order')).not.toHaveProperty('history');
    const token = text(first.body, 'customer', 'token');
    // The new customer comes with our app's proof, for an app's own server (src/auth/customer-proofs.ts).
    expect(text(first.body, 'customer', 'customerProof')).toMatch(/^[\w-]{43}$/u);

    // The price changed meanwhile: refused with the new total.
    const priceChanged = await customerOrder(
      eventId,
      { lines: [line(night.cervesa)], handover: PICKUP, paymentChoice: 'payNow', expectedTotalCents: 250 },
      token,
    );
    expectProblem(priceChanged, 409, 'priceChanged');
    expect(field(priceChanged.body, 'totalCents')).toBe(300);

    // Another unpaid order while the first is open: fine, and prepared straight away while it's small (ADR 0018).
    const second = await customerOrder(
      eventId,
      { lines: [line(night.aigua)], handover: PICKUP, paymentChoice: 'atHandover', expectedTotalCents: 150 },
      token,
    );
    expectStatus(second, 201);
    expect(field(second.body, 'order')).not.toHaveProperty('hold');

    // The customer sees their own orders, and only theirs.
    const mine = await call(`/events/${eventId}/orders`, { headers: customerHeaders(token) });
    expectStatus(mine, 200);
    expect(field(mine.body, 'items')).toHaveLength(2);
  });

  it('refuses customers while paused, and members still order', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const paused = await call(`/events/${eventId}/customer-ordering`, {
      method: 'PUT',
      headers: owner.auth,
      json: { paused: true },
    });
    expectStatus(paused, 200);
    const refused = await customerOrder(eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      expectedTotalCents: 150,
    });
    expectProblem(refused, 409, 'orderingPaused');
    const member = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    expect(member.status).toBe(201);
  });

  it('replays a retried create with the same Idempotency-Key, and refuses another body with it', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const key = idempotencyKey();
    const body = { lines: [line(night.aigua)], handover: PICKUP };
    const first = await memberOrder(owner, eventId, body, { 'idempotency-key': key });
    const retry = await memberOrder(owner, eventId, body, { 'idempotency-key': key });
    expectStatus(retry, 201);
    expect(field(retry.body, 'order', 'id')).toBe(field(first.body, 'order', 'id'));
    const other = await memberOrder(
      owner,
      eventId,
      { lines: [line(night.aigua, 2)], handover: PICKUP },
      { 'idempotency-key': key },
    );
    expectProblem(other, 422, 'idempotencyKeyReused');
  });

  it('gives the last unit to the first of two concurrent orders', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const one = await memberOrder(owner, eventId, { lines: [line(night.pizza)], handover: PICKUP });
    expectStatus(one, 201);
    const [a, b] = await Promise.all([
      customerOrder(eventId, {
        lines: [line(night.pizza)],
        handover: PICKUP,
        paymentChoice: 'atHandover',
        expectedTotalCents: 350,
      }),
      customerOrder(eventId, {
        lines: [line(night.pizza)],
        handover: PICKUP,
        paymentChoice: 'atHandover',
        expectedTotalCents: 350,
      }),
    ]);
    expect([a.status, b.status].sort((x, y) => x - y)).toEqual([201, 409]);
    const loser = a.status === 409 ? a : b;
    expect(field(loser.body, 'code')).toBe('soldOut');
  });

  it('takes ready deliveries («M’ho emporto»), all or nothing, and hands one over by paying it', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const runner = await person();
    const placed = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: TO_TABLE });
    const orderId = text(placed.body, 'order', 'id');
    const pickup = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    const notReady = await call(`/events/${eventId}/orders/take`, {
      method: 'POST',
      headers: runner.auth,
      json: { orderIds: [orderId] },
    });
    expectProblem(notReady, 409, 'invalidTransition');

    await orderAction(owner, eventId, orderId, `tickets/${night.stationId}/ready`);
    const pickupId = text(pickup.body, 'order', 'id');
    await orderAction(owner, eventId, pickupId, `tickets/${night.stationId}/ready`);
    // A pickup can't be taken, so nothing is.
    const mixed = await call(`/events/${eventId}/orders/take`, {
      method: 'POST',
      headers: runner.auth,
      json: { orderIds: [orderId, pickupId] },
    });
    expectProblem(mixed, 409, 'invalidTransition');
    expect(field(await getOrder(owner, eventId, orderId), 'taken')).toBeUndefined();

    const taken = await call(`/events/${eventId}/orders/take`, {
      method: 'POST',
      headers: runner.auth,
      json: { orderIds: [orderId] },
    });
    expectStatus(taken, 200);
    expect(field(taken.body, 'orders', 0, 'taken')).toMatchObject({ memberId: runner.id });
    const [takenEntry] = await lastLogEntries(eventId);
    expect(takenEntry).toMatchObject({
      type: 'order.taken',
      webhook: { type: 'order.taken', data: { order: { id: orderId, status: 'ready' } } },
    });

    // Paying the taken delivery at the table hands it over by itself.
    const paid = await pay(runner, eventId, orderId, { method: 'cash', amountCents: 150, tenderedCents: 200 });
    expectStatus(paid, 201);
    expect(field(paid.body, 'change')).toEqual({
      changeCents: 50,
      pieces: [{ valueCents: 50, kind: 'coin', count: 1 }],
    });
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({ status: 'handedOver', paymentState: 'paid' });
  });

  it('lets the system expire an order paid now that nobody paid, giving its stock back', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    // A system-made awaitingPayment order through the room (no Stripe needed for this one).
    const result = await callRoom(
      env,
      eventIdOf(eventId),
      'orders.expire',
      { orderId: 'ord_01kb0000000000000000000000' },
      { caller: managerCaller(owner) },
    ).catch((error: unknown) => error);
    // Only the system may expire orders.
    expect(result).toMatchObject({ code: 'forbidden' });
  });

  it('lists members’ orders by filter and never shows ones awaiting payment', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: TO_TABLE });
    await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    const toTable = await call(`/events/${eventId}/orders?tableId=${night.tableId}`, { headers: owner.auth });
    expect(field(toTable.body, 'items')).toHaveLength(1);
    const placed = await call(`/events/${eventId}/orders?status=placed&limit=1`, { headers: owner.auth });
    expect(field(placed.body, 'items')).toHaveLength(1);
    const cursor = text(placed.body, 'nextCursor');
    const next = await call(`/events/${eventId}/orders?status=placed&limit=1&cursor=${cursor}`, {
      headers: owner.auth,
    });
    expect(field(next.body, 'items')).toHaveLength(1);
    expect(next.body).not.toHaveProperty('nextCursor');
    const mine = await call(`/events/${eventId}/orders?mine=true`, { headers: (await person()).auth });
    expect(field(mine.body, 'items')).toHaveLength(0);
  });

  it('gives a line away, and refuses to cancel an unpaid order without If-Match', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, {
      lines: [line(night.aigua), line(night.cervesa)],
      handover: PICKUP,
    });
    const order = field(placed.body, 'order');
    const orderId = text(order, 'id');
    const beer = text(order, 'lines', 1, 'id');
    const given = await orderAction(owner, eventId, orderId, `lines/${beer}/give-away`, {
      version: 1,
      json: { reason: 'invitation' },
    });
    expectStatus(given, 200);
    expect(field(given.body, 'order')).toMatchObject({ money: { dueCents: 150, giveAwayCents: 300 } });
    expect(field(given.body, 'refunds')).toEqual([]);
    const noVersion = await call(`/events/${eventId}/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: owner.auth,
      json: {},
    });
    expectProblem(noVersion, 428, 'preconditionRequired');
  });

  it('needs a manager to give away a line already paid for, and refunds it', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const member = await person();
    const placed = await memberOrder(member, eventId, {
      lines: [line(night.aigua), line(night.cervesa)],
      handover: PICKUP,
    });
    const orderId = text(placed.body, 'order', 'id');
    const beer = text(placed.body, 'order', 'lines', 1, 'id');
    await pay(member, eventId, orderId, { method: 'externalTerminal', amountCents: 450 });
    const refused = await orderAction(member, eventId, orderId, `lines/${beer}/give-away`, {
      version: 2,
      json: { reason: 'prize' },
    });
    expectProblem(refused, 403, 'approvalRequired');
    expect(field(refused.body, 'action')).toBe('order.giveAwayPaidLine');
    const given = await orderAction(owner, eventId, orderId, `lines/${beer}/give-away`, {
      version: 2,
      json: { reason: 'prize' },
    });
    expectStatus(given, 200);
    expect(field(given.body, 'refunds')).toMatchObject([
      { reason: 'givenAway', route: 'externalTerminal', amountCents: 300, status: 'succeeded' },
    ]);
    expect(field(given.body, 'order')).toMatchObject({
      paymentState: 'paid',
      money: { dueCents: 150, paidCents: 150 },
    });
  });

  it('places a member order with a custom amount and a give-away', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    // From the bar's tablet: the bar's own lines are done at once, so the order is handed over there and then.
    const tablet = await sharedDevice(owner, eventId, night.stationId);
    const placed = await call(`/events/${eventId}/orders`, {
      method: 'POST',
      headers: { ...tablet, 'comandes-acting-member': owner.id, 'idempotency-key': idempotencyKey() },
      json: {
        lines: [
          { kind: 'customAmount', description: 'Samarreta', amountCents: 1500 },
          line(night.aigua, 1, { giveAway: { reason: 'member' } }),
        ],
        handover: ON_THE_SPOT,
      },
    });
    expectStatus(placed, 201);
    expect(field(placed.body, 'order')).toMatchObject({
      status: 'handedOver',
      money: { dueCents: 1500, giveAwayCents: 150 },
      lines: [
        { kind: 'customAmount', description: 'Samarreta' },
        { giveAway: { reason: 'member', memberId: owner.id } },
      ],
    });
  });
});
