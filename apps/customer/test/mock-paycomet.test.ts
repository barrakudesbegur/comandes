import { beforeEach, describe, expect, it } from 'vitest';

import {
  OrderCreated as OrderCreatedSchema,
  PaymentRedirect as PaymentRedirectSchema,
  PublicEvent,
} from '@comandes/contract';
import { cents } from '@comandes/domain';

import type {
  CustomerStreamEvent,
  Order,
  OrderCreateBody,
  OrderCreated,
  PaymentRedirect,
  PublicStreamEvent,
} from '../src/lib/api/index.ts';
import { MOCK_PAYCOMET_ORIGIN, mockPaycometPath } from '../src/lib/bank-page.ts';
import { MockServer, type Problem } from '../src/mocks/server.ts';

/**
 * The mock's PAYCOMET (`vite --mode mock`, ADR 0015), which dev and the e2e tests pay through: the event's switch,
 * the refusals that send the app to Stripe, the redirect to the pretend page, and «Pagar» or «Fallar» coming back
 * as the API's return route does.
 */

beforeEach(() => {
  sessionStorage.clear();
  // No timers: nothing moves unless the test says so, and «Pagar»'s notification waits for `paycometNotify`.
  sessionStorage.setItem('comandes-mock-manual', '1');
});

/** Two beers to pick up, paid now on PAYCOMET's page. */
function beers(server: MockServer): OrderCreateBody {
  const beer = server.menu().entries.find((entry) => entry.name === 'Cervesa');
  const variant = beer?.variants[0];
  if (beer === undefined || variant === undefined) throw new Error('The mock menu changed');
  return {
    lines: [{ kind: 'menuEntry', menuEntryId: beer.id, variantId: variant.id, optionIds: [], quantity: 2 }],
    handover: { kind: 'pickup' },
    paymentChoice: 'payNow',
    paymentProvider: 'paycomet',
    expectedTotalCents: cents(variant.priceCents * 2),
  };
}

function placed(result: OrderCreated | Problem): OrderCreated {
  if (!('order' in result)) throw new Error(`Refused: ${result.code}`);
  return result;
}

function redirected(result: PaymentRedirect | Problem): PaymentRedirect {
  if (!('url' in result)) throw new Error(`Refused: ${result.code}`);
  return result;
}

const refOf = (url: string) => new URL(url).pathname.split('/').at(-1) ?? '';

describe('the mock event’s online provider', () => {
  it('starts on Stripe, and switches to PAYCOMET and back with `event.updated`', () => {
    const server = new MockServer();
    const streamed: PublicStreamEvent[] = [];
    server.onPublic((event) => streamed.push(event));
    expect(server.state.event.paycomet).toBeUndefined();

    server.setPaycomet(true);
    expect(PublicEvent.parse(server.state.event).paycomet).toEqual({ livemode: false });
    server.setPaycomet(false);
    expect(server.state.event).not.toHaveProperty('paycomet');
    expect(streamed.filter((event) => event.type === 'event.updated')).toHaveLength(2);

    // `silent`: the app isn't told, so its next «Pagar» meets the switch.
    server.setPaycomet(true, { silent: true });
    expect(streamed.filter((event) => event.type === 'event.updated')).toHaveLength(2);
  });

  it('keeps the switch across the pretend page’s full page loads', () => {
    new MockServer().setPaycomet(true);
    expect(new MockServer().state.event.paycomet).toEqual({ livemode: false });
  });
});

describe('«Pagar ara» with PAYCOMET off or down', () => {
  it('is refused with `switched`, and nothing is created: the key places the order with Stripe after', () => {
    const server = new MockServer();
    const body = beers(server);
    expect(server.createOrder(body, '"one"', undefined)).toEqual({
      code: 'paymentProviderChanged',
      provider: 'stripe',
      reason: 'switched',
    });
    expect(server.state.orders).toHaveLength(0);
    expect(server.state.customers).toHaveLength(0);

    const { paymentProvider: _paycomet, ...stripe } = body;
    const created = placed(server.createOrder(stripe, '"two"', undefined));
    expect(created.payment?.clientSecret).toMatch(/^pi_mock_/u);
    expect(created.redirect).toBeUndefined();
  });

  it('is refused with `unavailable` while PAYCOMET can’t start payments', () => {
    const server = new MockServer();
    server.setPaycomet(true);
    server.setPaycometDown(true);
    expect(server.createOrder(beers(server), '"one"', undefined)).toMatchObject({ reason: 'unavailable' });
    expect(server.state.orders).toHaveLength(0);
  });
});

describe('paying on the pretend PAYCOMET page', () => {
  it('places the order awaiting its payment, and sends the customer to the page', () => {
    const server = new MockServer();
    server.setPaycomet(true);
    const created = placed(server.createOrder(beers(server), '"one"', undefined));
    // What the app reads: the contract's own shape.
    const parsed = OrderCreatedSchema.parse(created);
    expect(parsed.payment).toBeUndefined();
    expect(parsed.redirect).toMatchObject({ provider: 'paycomet', amountCents: 500, currency: 'eur' });
    expect(parsed.redirect?.url.startsWith(`${MOCK_PAYCOMET_ORIGIN}/pagar/`)).toBe(true);
    expect(mockPaycometPath(parsed.redirect?.url ?? '')).toMatch(/^\/__mock\/paycomet\/pagar\/MK[0-9a-z]+$/u);
    expect(parsed.order.status).toBe('awaitingPayment');
    expect(parsed.order.payments[0]).toMatchObject({ provider: 'paycomet', status: 'pending' });
    // The same key replays the same order and page, as the API's idempotency does.
    expect(server.createOrder(beers(server), '"one"', undefined)).toBe(created);
  });

  it('comes back with `payment=ok`, and the order is paid once the notification lands', () => {
    const server = new MockServer();
    server.setPaycomet(true);
    const created = placed(server.createOrder(beers(server), '"one"', undefined));
    const { order, customer } = created;
    const events: CustomerStreamEvent[] = [];
    server.onCustomer(customer?.customerId ?? '', (event) => events.push(event));
    const ref = refOf(created.redirect?.url ?? '');
    expect(server.paycometAttempt(ref)).toMatchObject({ orderId: order.id, amountCents: 500 });

    expect(server.paycometFinish(ref, 'ok')).toBe(`/quina-2026/comanda/${order.id}?payment=ok&orderId=${order.id}`);
    // «Confirmant el pagament…»: the page came back before PAYCOMET's notification.
    expect(server.order(order.id)?.status).toBe('awaitingPayment');

    server.paycometNotify();
    const paid = server.order(order.id);
    expect(paid).toMatchObject({ status: 'placed', paymentState: 'paid', money: { balanceCents: 0 } });
    expect(paid?.number).toBeTypeOf('number');
    expect(paid?.payments[0]).toMatchObject({ status: 'succeeded', paycometOrder: ref });
    expect(events.at(-1)).toMatchObject({ type: 'order.placed', order: { id: order.id } });

    // A second notification changes nothing.
    server.paycometNotify();
    expect(server.order(order.id)?.version).toBe(paid?.version);
  });

  it('comes back with `payment=ko`: the payment failed, and another try supersedes it', () => {
    const server = new MockServer();
    server.setPaycomet(true);
    const created = placed(server.createOrder(beers(server), '"one"', undefined));
    const { order } = created;
    const customerId = created.customer?.customerId ?? '';
    const first = refOf(created.redirect?.url ?? '');

    expect(server.paycometFinish(first, 'ko')).toContain('?payment=ko&');
    const failed: Order | undefined = server.order(order.id);
    expect(failed).toMatchObject({ status: 'awaitingPayment', payments: [{ status: 'failed' }] });

    const again = redirected(server.paymentRedirect(order.id, customerId));
    expect(PaymentRedirectSchema.parse(again).amountCents).toBe(500);
    expect(refOf(again.url)).not.toBe(first);
    expect(server.order(order.id)?.payments.map((payment) => payment.status)).toEqual(['failed', 'pending']);

    server.paycometFinish(refOf(again.url), 'ok');
    server.paycometNotify();
    expect(server.order(order.id)).toMatchObject({ status: 'placed', paymentState: 'paid' });
  });

  it('counts a superseded try that was paid anyway toward the order', () => {
    const server = new MockServer();
    server.setPaycomet(true);
    const created = placed(server.createOrder(beers(server), '"one"', undefined));
    const first = refOf(created.redirect?.url ?? '');
    redirected(server.paymentRedirect(created.order.id, created.customer?.customerId ?? ''));
    expect(server.paycometAttempt(first)?.outcome).toBe('superseded');

    // Paid on the old page after all: it counts (only an excess would go back).
    server.paycometFinish(first, 'ok');
    server.paycometNotify(first);
    expect(server.order(created.order.id)).toMatchObject({ status: 'placed', money: { balanceCents: 0 } });
  });

  it('refuses another try for an order that’s someone else’s, or no longer waits', () => {
    const server = new MockServer();
    server.setPaycomet(true);
    const created = placed(server.createOrder(beers(server), '"one"', undefined));
    expect(server.paymentRedirect(created.order.id, 'cus_other')).toEqual({ code: 'notFound' });
    server.cancel(created.order.id, created.customer?.customerId ?? '', server.order(created.order.id)?.version ?? 0);
    expect(server.paymentRedirect(created.order.id, created.customer?.customerId ?? '')).toMatchObject({
      code: 'invalidTransition',
    });
    // And with PAYCOMET switched off: pay with Stripe.
    server.setPaycomet(false);
    expect(server.paymentRedirect(created.order.id, created.customer?.customerId ?? '')).toMatchObject({
      code: 'paymentProviderChanged',
      reason: 'switched',
    });
  });
});

describe('a pay QR on the pretend PAYCOMET page', () => {
  it('comes back to the pay page, and its stream says when the balance is paid', () => {
    const server = new MockServer();
    server.setPaycomet(true);
    const token = server.seedPayLink();
    const link = server.payLink(token);
    if (link === undefined) throw new Error('No pay link');
    const events: CustomerStreamEvent[] = [];
    server.onPayLink(token, (event) => events.push(event));
    expect(events[0]).toMatchObject({ type: 'snapshot', orders: [{ id: link.orderId }] });

    const redirect = redirected(server.payLinkRedirect(token));
    expect(redirect.amountCents).toBe(link.balanceCents);
    const ref = refOf(redirect.url);
    expect(server.paycometFinish(ref, 'ok')).toBe(`/quina-2026/pagar/${token}?payment=ok&orderId=${link.orderId}`);

    server.paycometNotify(ref);
    expect(server.payLink(token)?.balanceCents).toBe(0);
    expect(events.at(-1)).toMatchObject({
      type: 'order.payment_updated',
      order: { id: link.orderId, paymentState: 'paid', status: 'placed' },
    });
  });

  it('is refused while PAYCOMET is off, and for a token that isn’t one', () => {
    const server = new MockServer();
    const token = server.seedPayLink();
    expect(server.payLinkRedirect(token)).toMatchObject({ code: 'paymentProviderChanged' });
    server.setPaycomet(true);
    expect(server.payLinkRedirect('pt_nope')).toEqual({ code: 'notFound' });
  });
});

describe('the mock’s state between page loads', () => {
  it('comes back as it was saved', () => {
    const server = new MockServer();
    server.setPaycomet(true);
    const created = placed(server.createOrder(beers(server), '"one"', undefined));
    const again = new MockServer();
    expect(again.order(created.order.id)).toEqual(created.order);
    expect(again.state.attempts).toEqual(server.state.attempts);
    expect(again.state.event.paycomet).toEqual({ livemode: false });
  });

  it('starts afresh from saved state it can’t read', () => {
    for (const raw of ['not json', '{"orders":"nope"}', JSON.stringify({ seq: 'x' }), 'null']) {
      sessionStorage.setItem('comandes-mock', raw);
      const server = new MockServer();
      expect(server.state.orders).toEqual([]);
      expect(server.state.seq).toBe(100);
      expect(server.state.event.paycomet).toBeUndefined();
    }
  });
});
