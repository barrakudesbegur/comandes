import { afterEach, describe, expect, it, vi } from 'vitest';

import { setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { person } from './event-fixtures.ts';
import { call, expectStatus, field, idempotencyKey, text } from './helpers.ts';
import {
  expectProblem,
  fakeStripe,
  getOrder,
  line,
  memberOrder,
  openNight,
  pay,
  PICKUP,
  runAlarm,
  stripeSucceeded,
} from './order-fixtures.ts';

afterEach(() => {
  setPaymentsGatewayForTests(null);
  vi.useRealTimers();
});

/** Tap to Pay ahead of the press (Apple's review guide, 5.6): `POST /events/{eventId}/card-intents`. */
function prepare(member: { readonly auth: Record<string, string> }, eventId: string, amountCents: number) {
  return call(`/events/${eventId}/card-intents`, {
    method: 'POST',
    headers: { ...member.auth, 'idempotency-key': idempotencyKey() },
    json: { amountCents },
  });
}

function cancel(member: { readonly auth: Record<string, string> }, eventId: string, paymentIntentId: string) {
  return call(`/events/${eventId}/card-intents/${paymentIntentId}/cancel`, { method: 'POST', headers: member.auth });
}

/** A night with an 8 € order (a Combinat) to charge. */
async function nightWithOrder() {
  const night = await openNight();
  const placed = await memberOrder(night.owner, night.eventId, {
    lines: [line(night.combinat, 1, { optionIds: [night.combinat.optionIds[1]] })],
    handover: PICKUP,
  });
  expectStatus(placed, 201);
  return { ...night, orderId: text(placed.body, 'order', 'id') };
}

async function unmatchedPayments(member: { readonly auth: Record<string, string> }, eventId: string) {
  const listed = await call(`/events/${eventId}/unmatched-payments`, { headers: member.auth });
  expectStatus(listed, 200);
  return listed.body;
}

describe('card intents prepared before the press', () => {
  it('prepares an intent for no order, then the press attaches it instead of making one', async () => {
    const stripe = fakeStripe();
    const { owner, eventId, orderId } = await nightWithOrder();
    const prepared = await prepare(owner, eventId, 800);
    expectStatus(prepared, 201);
    expect(prepared.body).toMatchObject({
      paymentIntentId: 'pi_test_1',
      clientSecret: 'pi_test_1_secret_test',
      amountCents: 800,
    });
    expect(stripe.intents).toEqual([expect.objectContaining({ kind: 'prepared', amountCents: 800 })]);

    const tapped = await pay(owner, eventId, orderId, {
      method: 'tapToPay',
      amountCents: 800,
      paymentIntentId: 'pi_test_1',
    });
    expectStatus(tapped, 201);
    expect(tapped.body).toMatchObject({
      payment: { method: 'tapToPay', status: 'pending', source: 'memberApp', stripePaymentIntentId: 'pi_test_1' },
      terminal: { clientSecret: 'pi_test_1_secret_test' },
    });
    // No second intent: the press only attached the prepared one, and its metadata follows (the alarm).
    expect(stripe.intents).toHaveLength(1);
    await runAlarm(eventId);
    expect(stripe.attaches).toEqual([
      expect.objectContaining({ paymentIntentId: 'pi_test_1', orderId, paymentId: text(tapped.body, 'payment', 'id') }),
    ]);

    await stripeSucceeded(eventId, 'pi_test_1', 800);
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({ paymentState: 'paid' });
    // Attached, it can't be cancelled as a prepared intent any more, nor attached twice.
    expect((await cancel(owner, eventId, 'pi_test_1')).body).toEqual({ cancelled: false });
  });

  it('refuses another amount, another member’s intent, and one attached already', async () => {
    fakeStripe();
    const { owner, eventId, orderId } = await nightWithOrder();
    expectStatus(await prepare(owner, eventId, 700), 201);
    const wrongAmount = await pay(owner, eventId, orderId, {
      method: 'tapToPay',
      amountCents: 800,
      paymentIntentId: 'pi_test_1',
    });
    expectProblem(wrongAmount, 409, 'conflict');

    const other = await person();
    const notTheirs = await pay(other, eventId, orderId, {
      method: 'tapToPay',
      amountCents: 700,
      paymentIntentId: 'pi_test_1',
    });
    expectProblem(notTheirs, 404, 'notFound');
    expectProblem(await cancel(other, eventId, 'pi_test_1'), 404, 'notFound');

    const attached = await pay(owner, eventId, orderId, {
      method: 'tapToPay',
      amountCents: 700,
      paymentIntentId: 'pi_test_1',
    });
    expectStatus(attached, 201);
    expect(attached.body).toMatchObject({ payment: { amountCents: 700, stripePaymentIntentId: 'pi_test_1' } });
    const twice = await pay(owner, eventId, orderId, {
      method: 'tapToPay',
      amountCents: 100,
      paymentIntentId: 'pi_test_1',
    });
    expectProblem(twice, 409, 'conflict');
  });

  it('refuses less than Stripe’s minimum before asking Stripe', async () => {
    const stripe = fakeStripe();
    const { owner, eventId } = await nightWithOrder();
    expectProblem(await prepare(owner, eventId, 40), 422, 'amountTooLow');
    expect(stripe.intents).toEqual([]);
  });

  it('cancels a prepared intent here and at Stripe, and then can’t attach it', async () => {
    const stripe = fakeStripe();
    const { owner, eventId, orderId } = await nightWithOrder();
    expectStatus(await prepare(owner, eventId, 800), 201);
    const cancelled = await cancel(owner, eventId, 'pi_test_1');
    expectStatus(cancelled, 200);
    expect(cancelled.body).toEqual({ cancelled: true });
    await runAlarm(eventId);
    expect(stripe.cancels).toEqual(['pi_test_1']);
    // Again: harmless.
    expect((await cancel(owner, eventId, 'pi_test_1')).body).toEqual({ cancelled: true });
    const late = await pay(owner, eventId, orderId, {
      method: 'tapToPay',
      amountCents: 800,
      paymentIntentId: 'pi_test_1',
    });
    expectProblem(late, 409, 'conflict');
  });

  it('cancels a prepared intent nobody attached within 15 minutes', async () => {
    const stripe = fakeStripe();
    const { owner, eventId } = await nightWithOrder();
    expectStatus(await prepare(owner, eventId, 800), 201);
    await runAlarm(eventId);
    expect(stripe.cancels).toEqual([]);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 16 * 60 * 1000);
    await runAlarm(eventId);
    vi.useRealTimers();
    expect(stripe.cancels).toEqual(['pi_test_1']);
    expect((await cancel(owner, eventId, 'pi_test_1')).body).toEqual({ cancelled: true });
  });

  it('keeps a success that beats the attach, so the payment starts succeeded (the webhook race)', async () => {
    fakeStripe();
    const { owner, eventId, orderId } = await nightWithOrder();
    expectStatus(await prepare(owner, eventId, 800), 201);
    // The customer tapped before the attach landed: Stripe's webhook arrives for an intent no payment holds yet.
    const early = await stripeSucceeded(eventId, 'pi_test_1', 800);
    expect(early.value).toEqual({ changed: true });
    const tapped = await pay(owner, eventId, orderId, {
      method: 'tapToPay',
      amountCents: 800,
      paymentIntentId: 'pi_test_1',
    });
    expectStatus(tapped, 201);
    expect(tapped.body).toMatchObject({ payment: { status: 'succeeded', stripePaymentIntentId: 'pi_test_1' } });
    expect(await getOrder(owner, eventId, orderId)).toMatchObject({ paymentState: 'paid' });
    // The webhook again (Stripe delivers at least once): nothing changes.
    expect((await stripeSucceeded(eventId, 'pi_test_1', 800)).value).toEqual({ changed: false });
  });

  it('keeps money paid on an intent never attached as an unmatched card payment, never lost', async () => {
    const stripe = fakeStripe();
    const { owner, eventId, orderId } = await nightWithOrder();
    // Paid, then the attach never came (the app lost the connection): on expiry it's an unmatched payment.
    expectStatus(await prepare(owner, eventId, 800), 201);
    await stripeSucceeded(eventId, 'pi_test_1', 800);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 16 * 60 * 1000);
    await runAlarm(eventId);
    vi.useRealTimers();
    expect(stripe.cancels).toEqual([]);
    expect(await unmatchedPayments(owner, eventId)).toEqual({
      items: [expect.objectContaining({ stripePaymentIntentId: 'pi_test_1', amountCents: 800 })],
    });

    // Cancelled by the member, but the customer had already paid: Stripe says so, and it's kept too.
    expectStatus(await prepare(owner, eventId, 500), 201);
    stripe.cancelOutcome = 'alreadySucceeded';
    expect((await cancel(owner, eventId, 'pi_test_2')).body).toEqual({ cancelled: true });
    await runAlarm(eventId);
    // Its own webhook, arriving after: still one unmatched payment for it.
    await stripeSucceeded(eventId, 'pi_test_2', 500);
    const listed = await unmatchedPayments(owner, eventId);
    expect(field(listed, 'items')).toHaveLength(2);
    const second = unmatchedId(listed, 'pi_test_2');
    expect(second).toMatch(/^pay_/u);
    // A manager attaches it to the order it was for.
    const first = unmatchedId(await unmatchedPayments(owner, eventId), 'pi_test_1');
    const attached = await call(`/events/${eventId}/unmatched-payments/${first}/attach`, {
      method: 'POST',
      headers: owner.auth,
      json: { orderId },
    });
    expectStatus(attached, 200);
    expect(attached.body).toMatchObject({ paymentState: 'paid' });
  });
});

function unmatchedId(listed: unknown, paymentIntentId: string): string {
  const items = field(listed, 'items');
  const found: unknown = Array.isArray(items)
    ? items.find((item: unknown) => field(item, 'stripePaymentIntentId') === paymentIntentId)
    : undefined;
  const id = field(found, 'id');
  if (typeof id !== 'string') throw new Error(`No unmatched payment for ${paymentIntentId}`);
  return id;
}
