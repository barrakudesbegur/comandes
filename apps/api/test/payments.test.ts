import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { callRoom } from '../src/room/stub.ts';
import { approval, eventIdOf, lastLogEntries, person, setPin, sharedDevice } from './event-fixtures.ts';
import { call, expectStatus, field, idempotencyKey, text } from './helpers.ts';
import {
  customerHeaders,
  entryIn,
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

function types(entries: readonly unknown[]): unknown[] {
  return entries.map((entry) => field(entry, 'type'));
}

describe('payments', () => {
  it('pays a customer order now: awaiting payment, invisible to members, placed with its number once paid', async () => {
    const stripe = fakeStripe();
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await customerOrder(eventId, {
      lines: [line(night.cervesa, 2)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      expectedTotalCents: 600,
    });
    expectStatus(placed, 201);
    const order = field(placed.body, 'order');
    expect(order).toMatchObject({ status: 'awaitingPayment', paymentState: 'unpaid' });
    expect(order).not.toHaveProperty('number');
    expect(field(placed.body, 'payment')).toMatchObject({
      clientSecret: 'pi_test_1_secret_test',
      amountCents: 600,
      currency: 'eur',
    });
    expect(stripe.intents).toEqual([expect.objectContaining({ kind: 'online', amountCents: 600 })]);
    const orderId = text(order, 'id');
    const token = text(placed.body, 'customer', 'token');
    const created = await lastLogEntries(eventId);
    expect(created).toEqual([expect.objectContaining({ type: 'order.created' })]);
    expect(created[0]).not.toHaveProperty('members');
    expect(created[0]).not.toHaveProperty('webhook');

    const hidden = await call(`/events/${eventId}/orders/${orderId}`, { headers: owner.auth });
    expectProblem(hidden, 404, 'notFound');

    // Reusing: asking for the online payment again hands out the same PaymentIntent.
    const again = await call(`/events/${eventId}/orders/${orderId}/online-payment`, {
      method: 'POST',
      headers: { ...customerHeaders(token), 'idempotency-key': idempotencyKey() },
    });
    expectStatus(again, 200);
    expect(field(again.body, 'clientSecret')).toBe('pi_test_1_secret_test');
    expect(stripe.intents).toHaveLength(1);

    const paid = await stripeSucceeded(eventId, 'pi_test_1', 600);
    expect(paid.value).toEqual({ changed: true });
    const entries = await lastLogEntries(eventId);
    expect(types(entries)).toEqual(['payment.updated', 'order.payment_updated', 'order.placed']);
    expect(entries[2]).toMatchObject({
      webhook: { type: 'order.placed', data: { order: { id: orderId, number: 1, paymentState: 'paid' } } },
      customer: { message: { type: 'order.placed' } },
    });
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({
      status: 'placed',
      number: 1,
      paymentState: 'paid',
    });

    // Stripe sends it again: nothing changes.
    const replay = await stripeSucceeded(eventId, 'pi_test_1', 600);
    expect(replay).toMatchObject({ value: { changed: false }, rowsWritten: 0 });
  });

  it('lets a customer keep at most two orders waiting for their payment, refused before any stock is held', async () => {
    fakeStripe();
    const night = await openNight();
    const { eventId } = night;
    const payNow = (lines: unknown[], cents: number, token?: string) =>
      customerOrder(eventId, { lines, handover: PICKUP, paymentChoice: 'payNow', expectedTotalCents: cents }, token);
    const first = await payNow([line(night.aigua)], 150);
    expectStatus(first, 201);
    const token = text(first.body, 'customer', 'token');
    expectStatus(await payNow([line(night.aigua)], 150, token), 201);
    const third = await payNow([line(night.pizza, 2)], 700, token);
    expectProblem(third, 429, 'rateLimited');
    expect(third.headers.get('retry-after')).not.toBeNull();
    const menu = await call(`/events/${eventId}/menu`, { headers: customerHeaders(token) });
    expect(field(entryIn(menu.body, night.pizza.id), 'availability')).toEqual({ kind: 'limited', remaining: 2 });
    // Cancelling one makes room.
    const cancelled = await call(`/events/${eventId}/orders/${text(first.body, 'order', 'id')}/cancel`, {
      method: 'POST',
      headers: { ...customerHeaders(token), 'if-match': '"1"' },
    });
    expectStatus(cancelled, 200);
    expectStatus(await payNow([line(night.pizza, 2)], 700, token), 201);
  });

  it('settles an order paid now only with the amount it asked for, in euros', async () => {
    fakeStripe();
    const night = await openNight();
    const { eventId } = night;
    const placed = await customerOrder(eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      expectedTotalCents: 150,
    });
    expectStatus(placed, 201);
    const orderId = text(placed.body, 'order', 'id');
    const token = text(placed.body, 'customer', 'token');
    const intent = (amountCents: number, currency: string) =>
      callRoom(
        env,
        eventIdOf(eventId),
        'payments.stripeIntentUpdated',
        { paymentIntentId: 'pi_test_1', status: 'succeeded', amountCents, currency },
        { caller: { kind: 'system' } },
      ).then(
        () => 'settled',
        () => 'refused',
      );
    expect(await intent(100, 'eur')).toBe('refused');
    expect(await intent(150, 'usd')).toBe('refused');
    const waiting = await call(`/events/${eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
    expect(field(waiting.body, 'status')).toBe('awaitingPayment');
    expect(await intent(150, 'eur')).toBe('settled');
    const placedNow = await call(`/events/${eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
    expect(field(placedNow.body, 'status')).toBe('placed');
  });

  it('expires an order paid now after 15 minutes, giving its stock back and cancelling its PaymentIntent', async () => {
    const stripe = fakeStripe();
    const night = await openNight();
    const { eventId } = night;
    const placed = await customerOrder(eventId, {
      lines: [line(night.pizza, 2)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      expectedTotalCents: 700,
    });
    expectStatus(placed, 201);
    const orderId = text(placed.body, 'order', 'id');
    const token = text(placed.body, 'customer', 'token');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 16 * 60 * 1000);
    await runAlarm(eventId);
    vi.useRealTimers();
    const read = await call(`/events/${eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
    expect(read.body).toMatchObject({ status: 'expired', payments: [{ status: 'cancelled' }] });
    expect(stripe.cancels).toEqual(['pi_test_1']);
    const menu = await call(`/events/${eventId}/menu`, { headers: customerHeaders(token) });
    expect(field(entryIn(menu.body, night.pizza.id), 'availability')).toEqual({ kind: 'limited', remaining: 2 });

    // The customer paid at the very last moment anyway: the money goes straight back.
    await stripeSucceeded(eventId, 'pi_test_1', 700);
    await runAlarm(eventId);
    expect(stripe.refunds).toEqual([expect.objectContaining({ paymentIntentId: 'pi_test_1', amountCents: 700 })]);
    const after = await call(`/events/${eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
    expect(after.body).toMatchObject({
      status: 'expired',
      refunded: true,
      refunds: [{ reason: 'overpaid', status: 'succeeded', route: 'stripe' }],
      money: { paidCents: 0 },
    });
  });

  it('lets a customer cancel a placed order paid on their phone, refunded automatically through Stripe', async () => {
    const stripe = fakeStripe();
    const night = await openNight();
    const { eventId } = night;
    const placed = await customerOrder(eventId, {
      lines: [line(night.aigua, 2)],
      handover: TO_TABLE,
      paymentChoice: 'payNow',
      expectedTotalCents: 300,
    });
    const orderId = text(placed.body, 'order', 'id');
    const token = text(placed.body, 'customer', 'token');
    await stripeSucceeded(eventId, 'pi_test_1', 300);
    const current = await call(`/events/${eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
    const cancelled = await call(`/events/${eventId}/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: { ...customerHeaders(token), 'if-match': `"${String(version(current.body))}"` },
      json: { reason: 'M’he equivocat' },
    });
    expectStatus(cancelled, 200);
    expect(cancelled.body).toMatchObject({
      status: 'cancelled',
      cancellation: { kind: 'cancelled', by: 'customer', reason: 'M’he equivocat' },
      refunds: [{ route: 'stripe', status: 'pending', amountCents: 300, reason: 'orderCancelled' }],
    });
    expect(field(cancelled.body, 'refunds', 0)).not.toHaveProperty('memberId');
    expect(types(await lastLogEntries(eventId))).toEqual(
      expect.arrayContaining(['refund.created', 'order.payment_updated', 'order.cancelled']),
    );
    await runAlarm(eventId);
    expect(stripe.refunds).toMatchObject([{ paymentIntentId: 'pi_test_1', amountCents: 300 }]);
    // Our refund id is Stripe's idempotency key, so a retry never refunds twice.
    expect(stripe.refunds[0]?.idempotencyKey).toMatch(/^ref_/u);
    const after = await call(`/events/${eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
    expect(after.body).toMatchObject({ refunds: [{ status: 'succeeded', stripeRefundId: 're_test_2' }] });
    // Stripe's own webhook for the same refund changes nothing more.
    const webhook = await callRoom(
      env,
      eventIdOf(eventId),
      'payments.stripeRefundUpdated',
      { stripeRefundId: 're_test_2', paymentIntentId: 'pi_test_1', status: 'succeeded', amountCents: 300 },
      { caller: { kind: 'system' } },
    );
    expect(webhook).toMatchObject({ value: { changed: false }, rowsWritten: 0 });
  });

  it('sends a customer to the bar to cancel an order paid there (cancelNeedsBar)', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await customerOrder(eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      expectedTotalCents: 150,
    });
    const orderId = text(placed.body, 'order', 'id');
    const token = text(placed.body, 'customer', 'token');
    await pay(owner, eventId, orderId, { method: 'cash', amountCents: 150 });
    const refused = await call(`/events/${eventId}/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: { ...customerHeaders(token), 'if-match': '"2"' },
      json: {},
    });
    expectProblem(refused, 409, 'cancelNeedsBar');
    expect(field(refused.body, 'orderId')).toBe(orderId);
  });

  it('takes a retried payment once: the same Idempotency-Key gets the first answer back', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, { lines: [line(night.aigua, 2)], handover: PICKUP });
    const orderId = text(placed.body, 'order', 'id');
    const key = idempotencyKey();
    const first = await pay(owner, eventId, orderId, { method: 'cash', amountCents: 300, tenderedCents: 500 }, key);
    const retry = await pay(owner, eventId, orderId, { method: 'cash', amountCents: 300, tenderedCents: 500 }, key);
    expectStatus(retry, 201);
    expect(field(retry.body, 'payment', 'id')).toBe(field(first.body, 'payment', 'id'));
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({
      payments: [{ amountCents: 300 }],
      money: { paidCents: 300 },
    });
  });

  it('cancels a customer’s order still awaiting payment, and its PaymentIntent at Stripe', async () => {
    const stripe = fakeStripe();
    const night = await openNight();
    const placed = await customerOrder(night.eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      expectedTotalCents: 150,
    });
    const orderId = text(placed.body, 'order', 'id');
    const token = text(placed.body, 'customer', 'token');
    const cancelled = await call(`/events/${night.eventId}/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: { ...customerHeaders(token), 'if-match': '"1"' },
    });
    expectStatus(cancelled, 200);
    expect(cancelled.body).toMatchObject({ status: 'cancelled', payments: [{ status: 'cancelled' }], refunds: [] });
    await runAlarm(night.eventId);
    expect(stripe.cancels).toEqual(['pi_test_1']);
  });

  it('needs a manager to cancel a paid order, and refunds it from the device’s cash box', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const member = await person();
    const placed = await memberOrder(member, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    const orderId = text(placed.body, 'order', 'id');
    await pay(member, eventId, orderId, { method: 'cash', amountCents: 150, tenderedCents: 500 });
    const refused = await orderAction(member, eventId, orderId, 'cancel', { version: 2, json: {} });
    expectProblem(refused, 403, 'approvalRequired');
    expect(field(refused.body, 'action')).toBe('order.cancelPaidOrReady');

    const cancelled = await orderAction(owner, eventId, orderId, 'cancel', { version: 2, json: { reason: 'Error' } });
    expectStatus(cancelled, 200);
    expect(cancelled.body).toMatchObject({
      status: 'cancelled',
      paymentState: 'nothingDue',
      refunds: [{ route: 'cashBox', status: 'succeeded', amountCents: 150, memberId: owner.id }],
      money: { paidCents: 0 },
    });
    // The refund came out of the owner's own box, not the one the cash went into.
    expect(field(cancelled.body, 'refunds', 0, 'cashBoxId')).not.toBe(
      field(cancelled.body, 'payments', 0, 'cashBoxId'),
    );
  });

  it('approves a manager action on a shared device with a PIN, for that order only', async () => {
    const night = await openNight();
    const { owner, eventId, stationId } = night;
    const pin = await setPin(owner);
    const device = await sharedDevice(owner, eventId, stationId);
    const worker = await person();
    const acting = { ...device, 'comandes-acting-member': worker.id };
    const placed = await memberOrder({ auth: acting }, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    expectStatus(placed, 201);
    const orderId = text(placed.body, 'order', 'id');
    const paid = await pay({ auth: acting }, eventId, orderId, { method: 'cash', amountCents: 150 });
    expectStatus(paid, 201);
    // The cash went into the bar's box.
    expect(field(paid.body, 'payment', 'cashBoxId')).toBe(night.cashBoxId);

    const token = await approval(device, {
      memberId: owner.id,
      pin,
      action: 'refund.create',
      eventId,
      targetId: orderId,
    });
    const refunded = await call(`/events/${eventId}/orders/${orderId}/refunds`, {
      method: 'POST',
      headers: { ...acting, 'comandes-approval': token, 'if-match': '"2"', 'idempotency-key': idempotencyKey() },
      json: { kind: 'amount', amountCents: 50, reason: 'complaint' },
    });
    expectStatus(refunded, 201);
    expect(field(refunded.body, 'refunds', 0)).toMatchObject({
      route: 'cashBox',
      cashBoxId: night.cashBoxId,
      memberId: worker.id,
      approverId: owner.id,
    });
    const [entry] = await lastLogEntries(eventId);
    expect(entry).toMatchObject({
      actor: { kind: 'member', memberId: worker.id, identification: 'selected', approverId: owner.id },
      audit: { action: 'refund.create', target: { kind: 'order', id: orderId } },
    });
    // The approval was used up.
    const reused = await call(`/events/${eventId}/orders/${orderId}/refunds`, {
      method: 'POST',
      headers: { ...acting, 'comandes-approval': token, 'if-match': '"3"', 'idempotency-key': idempotencyKey() },
      json: { kind: 'amount', amountCents: 50, reason: 'complaint' },
    });
    expectProblem(reused, 403, 'approvalRequired');
  });

  it('splits a payment, refunds a line then an amount, newest payment first, with If-Match', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, {
      lines: [line(night.cervesa), line(night.aigua), line(night.pizza)],
      handover: PICKUP,
    });
    const order = field(placed.body, 'order');
    const orderId = text(order, 'id');
    const beer = text(order, 'lines', 0, 'id');
    const cash = await pay(owner, eventId, orderId, { method: 'cash', amountCents: 500 });
    expect(field(await getOrder(owner, eventId, orderId), 'paymentState')).toBe('partlyPaid');
    const tooMuch = await pay(owner, eventId, orderId, { method: 'externalTerminal', amountCents: 400 });
    expectProblem(tooMuch, 422, 'amountTooHigh');
    expect(field(tooMuch.body, 'balanceCents')).toBe(300);
    const card = await pay(owner, eventId, orderId, { method: 'externalTerminal', amountCents: 300 });
    expectStatus(card, 201);
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({ paymentState: 'paid', money: { paidCents: 800 } });

    const stale = await call(`/events/${eventId}/orders/${orderId}/refunds`, {
      method: 'POST',
      headers: { ...owner.auth, 'if-match': '"1"', 'idempotency-key': idempotencyKey() },
      json: { kind: 'lines', lineIds: [beer], reason: 'complaint' },
    });
    expectProblem(stale, 412, 'versionConflict');
    const lineRefund = await call(`/events/${eventId}/orders/${orderId}/refunds`, {
      method: 'POST',
      headers: { ...owner.auth, 'if-match': '"3"', 'idempotency-key': idempotencyKey() },
      json: { kind: 'lines', lineIds: [beer], reason: 'complaint' },
    });
    expectStatus(lineRefund, 201);
    expect(field(lineRefund.body, 'refunds')).toEqual([
      expect.objectContaining({ route: 'externalTerminal', amountCents: 300, lineIds: [beer], status: 'succeeded' }),
    ]);
    const amount = await call(`/events/${eventId}/orders/${orderId}/refunds`, {
      method: 'POST',
      headers: { ...owner.auth, 'if-match': '"4"', 'idempotency-key': idempotencyKey() },
      json: { kind: 'amount', amountCents: 100, reason: 'mistake' },
    });
    expectStatus(amount, 201);
    expect(field(amount.body, 'refunds')).toEqual([expect.objectContaining({ route: 'cashBox', amountCents: 100 })]);
    expect(field(amount.body, 'order')).toMatchObject({
      paymentState: 'paid',
      refunded: true,
      money: { dueCents: 400, paidCents: 400, refundedCents: 400 },
    });
    const tooHigh = await call(`/events/${eventId}/orders/${orderId}/refunds`, {
      method: 'POST',
      headers: { ...owner.auth, 'if-match': '"5"', 'idempotency-key': idempotencyKey() },
      json: { kind: 'amount', amountCents: 500, reason: 'mistake' },
    });
    expectProblem(tooHigh, 422, 'refundTooHigh');
    expect(field(cash.body, 'payment', 'method')).toBe('cash');
  });

  it('refunds automatically the phone payment that raced a cash payment past what was due', async () => {
    const stripe = fakeStripe();
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await customerOrder(eventId, {
      lines: [line(night.aigua, 4)],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      expectedTotalCents: 600,
    });
    const orderId = text(placed.body, 'order', 'id');
    const token = text(placed.body, 'customer', 'token');
    const online = await call(`/events/${eventId}/orders/${orderId}/online-payment`, {
      method: 'POST',
      headers: { ...customerHeaders(token), 'idempotency-key': idempotencyKey() },
    });
    expectStatus(online, 200);
    expect(field(online.body, 'amountCents')).toBe(600);
    // Meanwhile the bar takes cash for all of it.
    expectStatus(await pay(owner, eventId, orderId, { method: 'cash', amountCents: 600 }), 201);
    await stripeSucceeded(eventId, 'pi_test_1', 600);
    const raced = await getOrder(owner, eventId, orderId);
    expect(raced).toMatchObject({
      paymentState: 'paid',
      refunds: [{ reason: 'overpaid', route: 'stripe', status: 'pending', amountCents: 600 }],
      money: { dueCents: 600 },
    });
    await runAlarm(eventId);
    expect(stripe.refunds).toEqual([expect.objectContaining({ paymentIntentId: 'pi_test_1', amountCents: 600 })]);
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({
      paymentState: 'paid',
      money: { dueCents: 600, paidCents: 600, balanceCents: 0 },
      refunds: [{ status: 'succeeded' }],
    });
  });

  it('cancels an order whose last line is removed, with its money back from the box it went into', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const runner = await person();
    const placed = await memberOrder(owner, eventId, { lines: [line(night.cervesa)], handover: TO_TABLE });
    const orderId = text(placed.body, 'order', 'id');
    expectStatus(await pay(owner, eventId, orderId, { method: 'cash', amountCents: 300, tenderedCents: 500 }), 201);
    const order = await getOrder(owner, eventId, orderId);
    const removed = await orderAction(runner, eventId, orderId, `lines/${text(order, 'lines', 0, 'id')}/remove`, {
      version: version(order),
      json: { reason: 'idCheckFailed' },
    });
    expectStatus(removed, 200);
    expect(field(removed.body, 'order')).toMatchObject({
      status: 'cancelled',
      cancellation: { kind: 'allLinesRemoved', by: 'member', memberId: runner.id },
      money: { dueCents: 0 },
    });
    expect(field(removed.body, 'refunds')).toEqual([
      expect.objectContaining({ reason: 'idCheckFailed', route: 'cashBox', amountCents: 300 }),
    ]);
    const types = (await lastLogEntries(eventId)).map((entry) => field(entry, 'type'));
    expect(types).toEqual(expect.arrayContaining(['order.line_removed', 'order.cancelled']));
  });

  it('removes alcohol lines when the ID check fails, without a PIN, with the money back', async () => {
    const stripe = fakeStripe();
    const night = await openNight();
    const { owner, eventId } = night;
    const runner = await person();
    const placed = await customerOrder(eventId, {
      lines: [line(night.cervesa, 2), line(night.aigua)],
      handover: TO_TABLE,
      paymentChoice: 'payNow',
      expectedTotalCents: 750,
    });
    const orderId = text(placed.body, 'order', 'id');
    await stripeSucceeded(eventId, 'pi_test_1', 750);
    const order = await getOrder(owner, eventId, orderId);
    const beers = text(order, 'lines', 0, 'id');
    const water = text(order, 'lines', 1, 'id');
    // A non-alcohol line can't be removed for an ID check.
    const wrong = await orderAction(runner, eventId, orderId, `lines/${water}/remove`, {
      version: version(order),
      json: { reason: 'idCheckFailed' },
    });
    expectProblem(wrong, 409, 'invalidTransition');
    // Removing a paid line for another reason needs a manager.
    const other = await orderAction(runner, eventId, orderId, `lines/${beers}/remove`, {
      version: version(order),
      json: { reason: 'other', note: 'Vessada' },
    });
    expectProblem(other, 403, 'approvalRequired');

    const removed = await orderAction(runner, eventId, orderId, `lines/${beers}/remove`, {
      version: version(order),
      json: { reason: 'idCheckFailed' },
    });
    expectStatus(removed, 200);
    expect(field(removed.body, 'refunds')).toEqual([
      expect.objectContaining({ reason: 'idCheckFailed', route: 'stripe', amountCents: 600, memberId: runner.id }),
    ]);
    expect(field(removed.body, 'order')).toMatchObject({
      lines: [{ removed: { reason: 'idCheckFailed', memberId: runner.id } }, {}],
      money: { dueCents: 150 },
    });
    await runAlarm(eventId);
    expect(stripe.refunds).toEqual([expect.objectContaining({ amountCents: 600 })]);
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({
      paymentState: 'paid',
      money: { dueCents: 150, paidCents: 150 },
    });
  });

  it('takes Tap to Pay through a Terminal PaymentIntent, and cancels one the customer walked away from', async () => {
    const stripe = fakeStripe();
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, {
      lines: [line(night.combinat, 1, { optionIds: [night.combinat.optionIds[1]] })],
      handover: PICKUP,
    });
    expectStatus(placed, 201);
    expect(field(placed.body, 'order', 'money', 'dueCents')).toBe(800);
    const orderId = text(placed.body, 'order', 'id');
    const tapped = await pay(owner, eventId, orderId, { method: 'tapToPay', amountCents: 800 });
    expectStatus(tapped, 201);
    expect(tapped.body).toMatchObject({
      payment: { method: 'tapToPay', status: 'pending', source: 'memberApp', stripePaymentIntentId: 'pi_test_1' },
      terminal: { clientSecret: 'pi_test_1_secret_test' },
    });
    expect(stripe.intents).toEqual([expect.objectContaining({ kind: 'terminal' })]);
    const paymentId = text(tapped.body, 'payment', 'id');
    const walkedAway = await call(`/events/${eventId}/orders/${orderId}/payments/${paymentId}/cancel`, {
      method: 'POST',
      headers: owner.auth,
    });
    expectStatus(walkedAway, 200);
    expect(walkedAway.body).toMatchObject({ payments: [{ status: 'cancelled' }] });
    await runAlarm(eventId);
    expect(stripe.cancels).toEqual(['pi_test_1']);

    const second = await pay(owner, eventId, orderId, { method: 'tapToPay', amountCents: 800 });
    await stripeSucceeded(eventId, text(second.body, 'payment', 'stripePaymentIntentId'), 800);
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({ paymentState: 'paid' });
  });

  it('pays through a member’s pay QR: the link shows what’s owed, pays it once, and is then spent', async () => {
    fakeStripe();
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, { lines: [line(night.aigua, 2)], handover: TO_TABLE });
    const orderId = text(placed.body, 'order', 'id');
    await pay(owner, eventId, orderId, { method: 'cash', amountCents: 100 });
    const link = await call(`/events/${eventId}/orders/${orderId}/pay-link`, { method: 'POST', headers: owner.auth });
    expectStatus(link, 201);
    const payToken = text(link.body, 'payToken');
    expect(text(link.body, 'url')).toMatch(new RegExp(`/pagar/${payToken}$`, 'u'));
    const shown = await call(`/events/${eventId}/pay/${payToken}`);
    expectStatus(shown, 200);
    expect(shown.body).toMatchObject({
      orderId,
      balanceCents: 200,
      currency: 'eur',
      lines: [{ name: 'Aigua', quantity: 2 }],
    });
    const intent = await call(`/events/${eventId}/pay/${payToken}/online-payment`, {
      method: 'POST',
      headers: { 'idempotency-key': idempotencyKey() },
    });
    expectStatus(intent, 200);
    expect(intent.body).toMatchObject({ amountCents: 200, clientSecret: 'pi_test_1_secret_test' });
    await stripeSucceeded(eventId, 'pi_test_1', 200);
    const spent = await call(`/events/${eventId}/pay/${payToken}`);
    expect(field(spent.body, 'balanceCents')).toBe(0);
    const again = await call(`/events/${eventId}/pay/${payToken}/online-payment`, {
      method: 'POST',
      headers: { 'idempotency-key': idempotencyKey() },
    });
    expectProblem(again, 409, 'invalidTransition');
    const paid = await getOrder(owner, eventId, orderId);
    expect(paid).toMatchObject({ paymentState: 'paid', payments: [{ method: 'cash' }, { method: 'customerPhone' }] });
    // What only the room needs (the link it came through, the client secret) is never shown.
    expect(field(paid, 'payments', 1)).not.toHaveProperty('viaPayLink');
    expect(field(paid, 'payments', 1)).not.toHaveProperty('clientSecret');
  });

  it('refuses a pay QR for less than Stripe’s minimum', async () => {
    fakeStripe();
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    const orderId = text(placed.body, 'order', 'id');
    await pay(owner, eventId, orderId, { method: 'cash', amountCents: 110 });
    const link = await call(`/events/${eventId}/orders/${orderId}/pay-link`, { method: 'POST', headers: owner.auth });
    expectProblem(link, 422, 'amountTooLow');
    expect(field(link.body, 'minimumCents')).toBe(50);
  });

  it('matches a Terminal app payment by the number in its note, and lets a manager attach an unmatched one', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, { lines: [line(night.cervesa)], handover: PICKUP });
    const orderId = text(placed.body, 'order', 'id');
    const room = eventIdOf(eventId);
    const system = { caller: { kind: 'system' } } as const;
    const matched = await callRoom(
      env,
      room,
      'payments.terminalAppPayment',
      { paymentIntentId: 'pi_app_1', amountCents: 300, note: 'comanda 1', takenAt: new Date().toISOString() },
      system,
    );
    expect(matched.value).toEqual({ matched: true, changed: true });
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({
      paymentState: 'paid',
      payments: [{ method: 'tapToPay', source: 'stripeTerminalApp', stripePaymentIntentId: 'pi_app_1' }],
    });

    const second = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    const secondId = text(second.body, 'order', 'id');
    const lost = await callRoom(
      env,
      room,
      'payments.terminalAppPayment',
      {
        paymentIntentId: 'pi_app_2',
        amountCents: 150,
        note: 'la del barret',
        last4: '4242',
        takenAt: new Date().toISOString(),
      },
      system,
    );
    expect(lost.value).toEqual({ matched: false, changed: true });
    const replay = await callRoom(
      env,
      room,
      'payments.terminalAppPayment',
      { paymentIntentId: 'pi_app_2', amountCents: 150, takenAt: new Date().toISOString() },
      system,
    );
    expect(replay.rowsWritten).toBe(0);
    const list = await call(`/events/${eventId}/unmatched-payments`, { headers: owner.auth });
    expectStatus(list, 200);
    expect(field(list.body, 'items')).toEqual([expect.objectContaining({ amountCents: 150, last4: '4242' })]);
    const unmatchedId = text(list.body, 'items', 0, 'id');
    const member = await person();
    const notManager = await call(`/events/${eventId}/unmatched-payments/${unmatchedId}/attach`, {
      method: 'POST',
      headers: member.auth,
      json: { orderId: secondId },
    });
    expectProblem(notManager, 403, 'approvalRequired');
    const attached = await call(`/events/${eventId}/unmatched-payments/${unmatchedId}/attach`, {
      method: 'POST',
      headers: owner.auth,
      json: { orderId: secondId },
    });
    expectStatus(attached, 200);
    expect(attached.body).toMatchObject({
      paymentState: 'paid',
      payments: [{ id: unmatchedId, source: 'stripeTerminalApp' }],
    });
    const empty = await call(`/events/${eventId}/unmatched-payments`, { headers: owner.auth });
    expect(field(empty.body, 'items')).toEqual([]);
  });

  it('answers paymentProviderUnavailable for a phone payment while Stripe is off', async () => {
    setPaymentsGatewayForTests(undefined);
    const night = await openNight();
    const refused = await customerOrder(night.eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      expectedTotalCents: 150,
    });
    expectProblem(refused, 503, 'paymentProviderUnavailable');
    // Nothing was placed: the stock and the customer are as they were.
    expect(field(refused.body, 'code')).not.toBe('soldOut');
  });
});
