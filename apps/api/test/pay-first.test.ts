import { afterEach, describe, expect, it, vi } from 'vitest';

import { setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { CUSTOMER_APP, lastLogEntries, person } from './event-fixtures.ts';
import { call, expectStatus, field, text } from './helpers.ts';
import {
  customerHeaders,
  customerOrder,
  entryOfType,
  expectProblem,
  getOrder,
  line,
  memberOrder,
  type Night,
  ON_THE_SPOT,
  openNight,
  orderAction,
  pay,
  PICKUP,
  runAlarm,
  TO_TABLE,
  version,
} from './order-fixtures.ts';
import { quietRedsys, redirectOf, redsysNight, redsysPaid } from './redsys-fixtures.ts';

/**
 * Collecting before preparing (ADR 0018): no unpaid limits, orders on hold by the event's rule or by a member, who goes
 * to collect, and the payment that lets one through. And paying later an order that was to be paid now, with the bank's
 * money arriving late.
 */

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  setPaymentsGatewayForTests(null);
  quietRedsys();
});

/** Waters at 1,50 €, paid at handover, to the table. */
function waters(night: Night, quantity: number, token?: string, extra: Record<string, unknown> = {}) {
  return customerOrder(
    night.eventId,
    {
      lines: [line(night.aigua, quantity)],
      handover: TO_TABLE,
      paymentChoice: 'atHandover',
      expectedTotalCents: 150 * quantity,
      ...extra,
    },
    token,
  );
}

function payFirst(night: Night, json: Record<string, unknown>) {
  return call(`/events/${night.eventId}`, { method: 'PATCH', headers: night.owner.auth, json: { payFirst: json } });
}

function ownCommand(night: Night, orderId: string, token: string, method: string, path: string, json?: unknown) {
  return call(`/events/${night.eventId}/orders/${orderId}/${path}`, {
    method,
    headers: customerHeaders(token),
    ...(json === undefined ? {} : { json }),
  });
}

async function later(eventId: string, ms: number): Promise<void> {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + ms);
  await runAlarm(eventId);
}

describe('an order on hold', () => {
  it('starts above 50 €, counting what the customer already owes, and is let through once paid', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    expect(field((await call(`/events/${eventId}/settings`, { headers: owner.auth })).body, 'payFirst')).toEqual({
      mode: 'above',
      aboveCents: 5000,
    });

    const first = await waters(night, 14); // 21 €
    expectStatus(first, 201);
    expect(field(first.body, 'order')).not.toHaveProperty('hold');
    const token = text(first.body, 'customer', 'token');

    const second = await waters(night, 20, token); // 30 €: 51 € in all
    expectStatus(second, 201);
    const held = field(second.body, 'order');
    expect(held).toMatchObject({ status: 'placed', number: 2, paymentState: 'unpaid' });
    expect(field(held, 'hold')).not.toHaveProperty('memberId');
    const orderId = text(held, 'id');
    expect(entryOfType(await lastLogEntries(eventId), 'order.placed')).toMatchObject({
      webhook: { type: 'order.placed', data: { order: { held: true } } },
    });

    // Half of it paid: it still waits. All of it: its stations get it.
    expectStatus(await pay(owner, eventId, orderId, { method: 'cash', amountCents: 1500, tenderedCents: 1500 }), 201);
    expect(await getOrder(owner, eventId, orderId)).toHaveProperty('hold');
    expectStatus(await pay(owner, eventId, orderId, { method: 'externalTerminal', amountCents: 1500 }), 201);
    const released = await getOrder(owner, eventId, orderId);
    expect(released).not.toHaveProperty('hold');
    expect(released).toMatchObject({ status: 'placed', paymentState: 'paid' });
    // Its stations get it now; the customer's «Pagada» step reads it.
    expect(released).toHaveProperty('releasedAt');
    expect(entryOfType(await lastLogEntries(eventId), 'order.released')).toMatchObject({
      webhook: { type: 'order.updated', data: { change: { type: 'order.released' } } },
    });
  });

  it('is off the ready board until it’s let through', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await customerOrder(eventId, {
      lines: [line(night.aigua, 34)],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      expectedTotalCents: 5100,
    });
    const orderId = text(placed.body, 'order', 'id');
    // Placed on hold, its number isn't put on the board.
    expect(entryOfType(await lastLogEntries(eventId), 'order.placed')).not.toHaveProperty('public');
    expectStatus(await orderAction(owner, eventId, orderId, 'release'), 200);
    expect(entryOfType(await lastLogEntries(eventId), 'order.released')).toMatchObject({
      public: { readyBoard: { ready: [], preparing: [1] } },
    });
  });

  it('follows the event’s setting: never, or every one', async () => {
    const night = await openNight();
    expectStatus(await payFirst(night, { mode: 'never', aboveCents: 3000 }), 200);
    expect(field((await waters(night, 40)).body, 'order')).not.toHaveProperty('hold');
    expectStatus(await payFirst(night, { mode: 'always', aboveCents: 3000 }), 200);
    expect(field((await waters(night, 1)).body, 'order')).toHaveProperty('hold');
    // A member's own order is theirs to judge.
    const member = await memberOrder(night.owner, night.eventId, {
      lines: [line(night.aigua, 30)],
      handover: TO_TABLE,
    });
    expect(field(member.body, 'order')).not.toHaveProperty('hold');
  });

  it('is any member’s to hold, go for, and let through', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const anna = await person();
    const orderId = text((await waters(night, 2)).body, 'order', 'id');
    const held = await orderAction(anna, eventId, orderId, 'hold');
    expectStatus(held, 200);
    expect(field(held.body, 'hold', 'memberId')).toBe(anna.id);
    // Again, the same order.
    expect(version((await orderAction(owner, eventId, orderId, 'hold')).body)).toBe(version(held.body));

    const going = await orderAction(owner, eventId, orderId, 'go-collect');
    expectStatus(going, 200);
    expect(field(going.body, 'hold', 'collector', 'memberId')).toBe(owner.id);

    const released = await orderAction(anna, eventId, orderId, 'release');
    expectStatus(released, 200);
    expect(released.body).not.toHaveProperty('hold');
    expect(released.body).toMatchObject({ paymentState: 'unpaid' });
    expectProblem(await orderAction(owner, eventId, orderId, 'go-collect'), 409, 'invalidTransition');
  });

  it('can’t be a paid order, nor one on the spot', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const orderId = text((await waters(night, 2)).body, 'order', 'id');
    expectStatus(await pay(owner, eventId, orderId, { method: 'cash', amountCents: 300 }), 201);
    expectProblem(await orderAction(owner, eventId, orderId, 'hold'), 409, 'invalidTransition');
    expect(await getOrder(owner, eventId, orderId)).not.toHaveProperty('hold');
    const here = await memberOrder(owner, eventId, { lines: [line(night.pizza)], handover: ON_THE_SPOT });
    expectProblem(await orderAction(owner, eventId, text(here.body, 'order', 'id'), 'hold'), 409, 'invalidTransition');
  });

  it('is remembered: with nobody going in four minutes, the floor is told again, once', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const orderId = text((await waters(night, 34)).body, 'order', 'id');
    await later(eventId, 3 * 60_000);
    expect(field(await getOrder(owner, eventId, orderId), 'hold')).not.toHaveProperty('remindedAt');
    await later(eventId, 61_000);
    expect(field(await getOrder(owner, eventId, orderId), 'hold')).toHaveProperty('remindedAt');
    const at = version(await getOrder(owner, eventId, orderId));
    await later(eventId, 10 * 60_000);
    expect(version(await getOrder(owner, eventId, orderId))).toBe(at);
  });
});

describe('where cash payers are asked what they’ll hand over', () => {
  it('is in the cart too by default, and the managers’ to change; customer apps read it', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const publicEvent = async () => (await call(`/events/${eventId}`, { headers: CUSTOMER_APP })).body;
    expect(field((await call(`/events/${eventId}/settings`, { headers: owner.auth })).body, 'askCashAmount')).toBe(
      'always',
    );
    expect(field(await publicEvent(), 'askCashAmount')).toBe('always');

    const patch = (askCashAmount: string) =>
      call(`/events/${eventId}`, { method: 'PATCH', headers: owner.auth, json: { askCashAmount } });
    expectStatus(await patch('afterOrdering'), 200);
    expect(field(await publicEvent(), 'askCashAmount')).toBe('afterOrdering');
    expectStatus(await patch('never'), 200);
    expect(field(await publicEvent(), 'askCashAmount')).toBe('never');
    expectProblem(await patch('sometimes'), 400, 'validation');

    // A hint for the apps: what a customer says is still taken.
    const placed = await waters(night, 2, undefined, { handoverPayment: { method: 'cash', cashCents: 500 } });
    expectStatus(placed, 201);
    expect(field(placed.body, 'order', 'handoverPayment')).toEqual({ method: 'cash', cashCents: 500 });
  });
});

describe('paying at handover an order that was to be paid now', () => {
  async function waiting() {
    const { night } = await redsysNight();
    const placed = await customerOrder(night.eventId, {
      lines: [line(night.cervesa, 2)],
      handover: TO_TABLE,
      paymentChoice: 'payNow',
      paymentProvider: 'redsys',
      expectedTotalCents: 600,
    });
    expectStatus(placed, 201);
    return {
      night,
      orderId: text(placed.body, 'order', 'id'),
      token: text(placed.body, 'customer', 'token'),
      ...(await redirectOf(placed.body, 'redirect')),
    };
  }

  it('places it with its number, gives up the open try, and answers the same when asked twice', async () => {
    const { night, orderId, token } = await waiting();
    const later = await ownCommand(night, orderId, token, 'POST', 'pay-at-handover', {
      handoverPayment: { method: 'cash', cashCents: 1000 },
    });
    expectStatus(later, 200);
    expect(later.body).toMatchObject({
      id: orderId,
      status: 'placed',
      number: 1,
      paymentChoice: 'atHandover',
      paymentState: 'unpaid',
      handoverPayment: { method: 'cash', cashCents: 1000 },
      payments: [{ status: 'cancelled' }],
    });
    expect(later.body).not.toHaveProperty('expiresAt');
    const again = await ownCommand(night, orderId, token, 'POST', 'pay-at-handover');
    expectStatus(again, 200);
    expect(version(again.body)).toBe(version(later.body));
    // It never expires now.
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({ status: 'placed' });
  });

  it('counts the bank’s money that arrives late', async () => {
    const { night, orderId, token, order } = await waiting();
    expectStatus(await ownCommand(night, orderId, token, 'POST', 'pay-at-handover'), 200);
    await redsysPaid(order, 600);
    const paid = await getOrder(night.owner, night.eventId, orderId);
    expect(paid).toMatchObject({ status: 'placed', number: 1, paymentState: 'paid', refunds: [] });
  });

  it('lets a late bank success settle a dispatch without assuming cash and refunding the actual payment', async () => {
    const { night, orderId, token, order } = await waiting();
    expectStatus(
      await ownCommand(night, orderId, token, 'POST', 'pay-at-handover', { handoverPayment: { method: 'cash' } }),
      200,
    );
    const prepared = await orderAction(night.owner, night.eventId, orderId, `tickets/${night.stationId}/ready`);
    expectStatus(
      await orderAction(night.owner, night.eventId, orderId, 'dispatch', {
        version: version(prepared.body),
        headers: { 'idempotency-key': crypto.randomUUID() },
      }),
      200,
    );
    await later(night.eventId, 123_000);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({
      status: 'handedOver',
      paymentState: 'unpaid',
    });
    await redsysPaid(order, 600);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({
      paymentState: 'paid',
      payments: [{ method: 'customerPhone', status: 'succeeded' }],
      refunds: [],
    });
  });

  it('gives it back when a member had charged already', async () => {
    const { night, orderId, token, order } = await waiting();
    expectStatus(await ownCommand(night, orderId, token, 'POST', 'pay-at-handover'), 200);
    expectStatus(await pay(night.owner, night.eventId, orderId, { method: 'cash', amountCents: 600 }), 201);
    await redsysPaid(order, 600);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({
      paymentState: 'paid',
      refunds: [{ amountCents: 600, reason: 'overpaid', route: 'redsys' }],
    });
  });

  it('changes nothing once it was paid, and works while ordering is paused', async () => {
    const first = await waiting();
    await redsysPaid(first.order, 600);
    const paid = await ownCommand(first.night, first.orderId, first.token, 'POST', 'pay-at-handover');
    expectStatus(paid, 200);
    expect(paid.body).toMatchObject({ paymentChoice: 'payNow', paymentState: 'paid' });

    const second = await waiting();
    const paused = await call(`/events/${second.night.eventId}/customer-ordering`, {
      method: 'PUT',
      headers: second.night.owner.auth,
      json: { paused: true },
    });
    expectStatus(paused, 200);
    expectStatus(await ownCommand(second.night, second.orderId, second.token, 'POST', 'pay-at-handover'), 200);
  });

  it('is refused once it expired, to somebody else, and may wait on hold like any other', async () => {
    const { night, orderId, token } = await waiting();
    const other = text((await waters(night, 1)).body, 'customer', 'token');
    expectProblem(await ownCommand(night, orderId, other, 'POST', 'pay-at-handover'), 404, 'notFound');
    expectStatus(await payFirst(night, { mode: 'always', aboveCents: 3000 }), 200);
    const held = await ownCommand(night, orderId, token, 'POST', 'pay-at-handover');
    expect(held.body).toHaveProperty('hold');

    const { night: late, orderId: lateId, token: lateToken } = await waiting();
    await later(late.eventId, 16 * 60_000);
    const expired = await ownCommand(late, lateId, lateToken, 'POST', 'pay-at-handover');
    expectProblem(expired, 409, 'invalidTransition');
    expect(field(expired.body, 'orderStatus')).toBe('expired');
  });
});

describe('how they’ll pay at handover', () => {
  it('is said when ordering or later, changed, and taken back', async () => {
    const night = await openNight();
    const placed = await waters(night, 2, undefined, { handoverPayment: { method: 'card' } });
    expectStatus(placed, 201);
    const orderId = text(placed.body, 'order', 'id');
    const token = text(placed.body, 'customer', 'token');
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({ handoverPayment: { method: 'card' } });

    const cash = { handoverPayment: { method: 'cash', cashCents: 2000 } };
    const changed = await ownCommand(night, orderId, token, 'PUT', 'handover-payment', cash);
    expectStatus(changed, 200);
    expect(changed.body).toMatchObject(cash);
    const cleared = await ownCommand(night, orderId, token, 'PUT', 'handover-payment', { handoverPayment: null });
    expectStatus(cleared, 200);
    expect(cleared.body).not.toHaveProperty('handoverPayment');
  });

  it('goes only with an order paid at handover', async () => {
    const { night } = await redsysNight();
    const refused = await customerOrder(night.eventId, {
      lines: [line(night.cervesa, 2)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      paymentProvider: 'redsys',
      expectedTotalCents: 600,
      handoverPayment: { method: 'card' },
    });
    expectProblem(refused, 400, 'validation');
    expect(field(refused.body, 'issues', 0, 'path')).toEqual(['handoverPayment']);
  });
});

describe('«Canviar destí»', () => {
  it('seats a pickup at a table, and a delivery can be collected', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, { lines: [line(night.pizza)], handover: PICKUP });
    const orderId = text(placed.body, 'order', 'id');
    const seated = await orderAction(owner, eventId, orderId, 'handover', { json: { handover: TO_TABLE } });
    expectStatus(seated, 200);
    expect(seated.body).toMatchObject({
      number: 1,
      handover: { kind: 'delivery', destination: { kind: 'table', tableId: night.tableId, tableLabel: '12' } },
    });
    const collected = await orderAction(owner, eventId, orderId, 'handover', { json: { handover: PICKUP } });
    expectStatus(collected, 200);
    expect(field(collected.body, 'handover')).toEqual({ kind: 'pickup' });
    const nowhere = { handover: { kind: 'delivery', destination: { kind: 'table', tableId: 'zzzzz' } } };
    expectProblem(await orderAction(owner, eventId, orderId, 'handover', { json: nowhere }), 422, 'unknownTable');
  });
});
