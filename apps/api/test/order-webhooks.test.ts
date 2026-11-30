import { afterEach, describe, expect, it, vi } from 'vitest';

import { setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { lastLogEntries, person, secretKey } from './event-fixtures.ts';
import { call, expectStatus, field, idempotencyKey, text } from './helpers.ts';
import {
  customerHeaders,
  customerOrder,
  expectProblem,
  fakeStripe,
  getOrder,
  line,
  memberOrder,
  openNight,
  orderAction,
  pay,
  PICKUP,
  runAlarm,
  stripeSucceeded,
  TO_TABLE,
  version,
} from './order-fixtures.ts';

afterEach(() => {
  setPaymentsGatewayForTests(null);
  vi.useRealTimers();
});

/** The webhook types of the entries a call just made, in order. */
async function webhooks(eventId: string): Promise<unknown[]> {
  const entries = await lastLogEntries(eventId);
  return entries.flatMap((entry) => {
    const webhook = field(entry, 'webhook');
    return webhook === undefined ? [] : [field(webhook, 'type')];
  });
}

describe('what orders announce', () => {
  it('fires the order webhooks quina subscribes to, exactly once each, as the contract documents', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const runner = await person();
    const placed = await customerOrder(eventId, {
      lines: [line(night.aigua), line(night.cervesa)],
      handover: TO_TABLE,
      paymentChoice: 'atHandover',
      expectedTotalCents: 450,
    });
    expect(await webhooks(eventId)).toEqual(['order.placed']);
    const orderId = text(placed.body, 'order', 'id');
    const token = text(placed.body, 'customer', 'token');

    await orderAction(owner, eventId, orderId, `tickets/${night.stationId}/ready`);
    expect(await webhooks(eventId)).toEqual(['order.ready']);
    await orderAction(owner, eventId, orderId, `tickets/${night.stationId}/unready`);
    expect(await webhooks(eventId)).toEqual(['order.updated']);
    await orderAction(owner, eventId, orderId, `tickets/${night.stationId}/ready`);

    await call(`/events/${eventId}/orders/take`, {
      method: 'POST',
      headers: runner.auth,
      json: { orderIds: [orderId] },
    });
    expect(await webhooks(eventId)).toEqual(['order.taken']);
    const [taken] = await lastLogEntries(eventId);
    expect(field(taken, 'webhook', 'data', 'order')).toMatchObject({ status: 'ready' });
    expect(typeof field(taken, 'webhook', 'data', 'order', 'takenAt')).toBe('string');
    expect(field(taken, 'webhook', 'data', 'order')).not.toHaveProperty('customerName');
    expect(field(taken, 'customer')).toMatchObject({ message: { type: 'order.taken' } });

    // The ID check fails for the beer: the line goes, the order is updated.
    const current = await getOrder(owner, eventId, orderId);
    const beer = text(current, 'lines', 1, 'id');
    await orderAction(runner, eventId, orderId, `lines/${beer}/remove`, {
      version: version(current),
      json: { reason: 'idCheckFailed' },
    });
    expect(await webhooks(eventId)).toEqual(['order.updated']);

    // Paying at the table: the payment state, then the handover it causes.
    await pay(runner, eventId, orderId, { method: 'cash', amountCents: 150 });
    expect(await webhooks(eventId)).toEqual(['order.payment_updated', 'order.handed_over']);

    // The customer's stream got each change about their order, as the whole order.
    const stream = await call(`/events/${eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
    expect(stream.body).toMatchObject({ status: 'handedOver', paymentState: 'paid' });
  });

  it('announces a rejection with its reason, to the customer and to webhooks', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await customerOrder(eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      expectedTotalCents: 150,
    });
    const orderId = text(placed.body, 'order', 'id');
    const noReason = await orderAction(owner, eventId, orderId, 'reject', { version: 1, json: {} });
    expect(noReason.status).toBe(400);
    const rejected = await orderAction(owner, eventId, orderId, 'reject', {
      version: 1,
      json: { reason: 'S’ha acabat el gel' },
    });
    expectStatus(rejected, 200);
    expect(rejected.body).toMatchObject({
      status: 'cancelled',
      cancellation: { kind: 'rejected', by: 'member', memberId: owner.id, reason: 'S’ha acabat el gel' },
    });
    const entries = await lastLogEntries(eventId);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      type: 'order.cancelled',
      webhook: { type: 'order.cancelled', data: { order: { reason: 'S’ha acabat el gel' } } },
      public: { change: { kind: 'gone', number: 1 } },
      customer: { message: { type: 'order.cancelled' } },
    });
  });

  it('fires order.expired, and nothing members see, for an order paid now that nobody paid', async () => {
    fakeStripe();
    const night = await openNight();
    await customerOrder(night.eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      expectedTotalCents: 150,
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 16 * 60 * 1000);
    await runAlarm(night.eventId);
    vi.useRealTimers();
    const entries = await lastLogEntries(night.eventId);
    expect(entries.map((entry) => field(entry, 'type'))).toEqual(['payment.updated', 'order.expired']);
    expect(entries.every((entry) => field(entry, 'members') === undefined)).toBe(true);
    expect(field(entries[1], 'webhook', 'type')).toBe('order.expired');
  });

  it('lets a secret key with the orders scope catch up with updatedSince, oldest change first', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const reader = await secretKey(owner, [{ kind: 'orders' }]);
    const noScope = await secretKey(owner, []);
    const first = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    const since = new Date().toISOString();
    const second = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    const firstId = text(first.body, 'order', 'id');
    await orderAction(owner, eventId, firstId, `tickets/${night.stationId}/ready`);

    const changed = await call(`/events/${eventId}/orders?updatedSince=${encodeURIComponent(since)}`, {
      headers: reader.auth,
    });
    expectStatus(changed, 200);
    const items = field(changed.body, 'items');
    expect(Array.isArray(items) ? items.map((item) => field(item, 'id')) : []).toEqual([
      text(second.body, 'order', 'id'),
      firstId,
    ]);
    expect(field(items, 0)).not.toHaveProperty('history');
    const one = await call(`/events/${eventId}/orders/${firstId}`, { headers: reader.auth });
    expectStatus(one, 200);
    const refused = await call(`/events/${eventId}/orders/${firstId}`, { headers: noScope.auth });
    expectProblem(refused, 403, 'forbidden');
  });

  it('retries a Stripe refund that failed to reach Stripe, then records it', async () => {
    const stripe = fakeStripe();
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await customerOrder(eventId, {
      lines: [line(night.aigua, 2)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      expectedTotalCents: 300,
    });
    const orderId = text(placed.body, 'order', 'id');
    await stripeSucceeded(eventId, 'pi_test_1', 300);
    stripe.failRefunds = true;
    const refunded = await call(`/events/${eventId}/orders/${orderId}/refunds`, {
      method: 'POST',
      headers: { ...owner.auth, 'if-match': '"2"', 'idempotency-key': idempotencyKey() },
      json: { kind: 'amount', amountCents: 150, reason: 'complaint' },
    });
    expectStatus(refunded, 201);
    await runAlarm(eventId);
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({ refunds: [{ status: 'pending' }] });
    stripe.failRefunds = false;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 10_000);
    await runAlarm(eventId);
    vi.useRealTimers();
    expect(stripe.refunds).toHaveLength(1);
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({
      refunds: [{ status: 'succeeded' }],
      money: { dueCents: 150, paidCents: 150 },
    });
  });
});
