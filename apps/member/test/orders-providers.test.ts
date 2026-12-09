import { describe, expect, it } from 'vitest';

import { cents, createIdFactory, REFUND_ROUTES } from '@comandes/domain';

import type { Order } from '../src/api/types.ts';
import { at, LAIA, makeOrder, orders, type PaymentSpec } from '../src/features/orders/dev/fixtures.ts';
import { bankReference, phoneProvider, refundRoutes, shownProvider } from '../src/features/orders/model.ts';
import { optimisticRefund, refundDoneAtOnce, refundRoutesFor } from '../src/features/orders/refund.ts';
import { s } from '../src/features/orders/strings.ts';

const newId = createIdFactory({ now: () => Date.parse(at(30)), randomBytes: (length) => new Uint8Array(length) });

/** A customer's order paid on their phone, handed over. */
function paid(payments: readonly PaymentSpec[]): Order {
  return makeOrder({
    n: 91,
    status: 'handedOver',
    where: 'pickup',
    minutes: 1,
    lines: [{ entry: 'Cervesa', qty: 2 }],
    payments,
  });
}

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) throw new Error(`Expected one, got ${String(items.length)}`);
  return item;
}

const onPaycomet = paid([{ method: 'customerPhone', amount: 500, minutes: 2, provider: 'paycomet' }]);
const onStripe = paid([{ method: 'customerPhone', amount: 500, minutes: 2 }]);
const both = ['stripe', 'paycomet'] as const;

describe('who took a payment on the customer’s phone', () => {
  it('is its provider, Stripe when it says none, and nobody for the other methods', () => {
    expect(phoneProvider(only(onPaycomet.payments))).toBe('paycomet');
    expect(phoneProvider(only(onStripe.payments))).toBe('stripe');
    const cash = paid([{ method: 'cash', amount: 500, minutes: 2 }]);
    expect(phoneProvider(only(cash.payments))).toBeUndefined();
  });

  it('names PAYCOMET always', () => {
    const payment = only(onPaycomet.payments);
    expect(shownProvider(payment, onPaycomet, undefined)).toBe('paycomet');
    expect(shownProvider(payment, onPaycomet, ['paycomet'])).toBe('paycomet');
    expect(shownProvider(payment, onPaycomet, both)).toBe('paycomet');
  });

  it('names Stripe only while PAYCOMET is around too, so an event on Stripe alone reads as before', () => {
    const payment = only(onStripe.payments);
    expect(shownProvider(payment, onStripe, undefined)).toBeUndefined();
    expect(shownProvider(payment, onStripe, ['stripe'])).toBeUndefined();
    expect(shownProvider(payment, onStripe, both)).toBe('stripe');
  });

  it('names Stripe on an order that also paid with PAYCOMET (a retry that fell back)', () => {
    const mixed = paid([
      { method: 'customerPhone', amount: 200, minutes: 2, provider: 'paycomet' },
      { method: 'customerPhone', amount: 300, minutes: 3 },
    ]);
    const stripePayment = mixed.payments.find((payment) => phoneProvider(payment) === 'stripe');
    if (stripePayment === undefined) throw new Error('No Stripe payment');
    expect(shownProvider(stripePayment, mixed, ['stripe'])).toBe('stripe');
  });

  it('never names one for cash, Tap to Pay or the datàfon', () => {
    const atTheBar = paid([
      { method: 'cash', amount: 200, minutes: 2 },
      { method: 'tapToPay', amount: 300, minutes: 3 },
    ]);
    for (const payment of atTheBar.payments) expect(shownProvider(payment, atTheBar, both)).toBeUndefined();
  });

  it('gives the bank’s reference, to find the payment in its panel: PAYCOMET’s, or Redsys’s order number', () => {
    const payment = only(onPaycomet.payments);
    expect(bankReference(payment)).toBe('cmd91a1');
    expect(s.detail.bankRef('cmd91a1')).toBe('Ref. cmd91a1');
    expect(bankReference(only(onStripe.payments))).toBeUndefined();
    const onRedsys = paid([{ method: 'customerPhone', amount: 600, minutes: 5, provider: 'redsys' }]);
    expect(bankReference(only(onRedsys.payments))).toMatch(/^\d{4}FIXTURE0$/u);
    expect(shownProvider(only(onRedsys.payments), onRedsys, ['stripe'])).toBe('redsys');
  });

  it('reads «Paycomet» or «Stripe» next to «Al mòbil del client»', () => {
    expect(s.methods('Tap to Pay').customerPhone).toBe('Al mòbil del client');
    expect(s.providers).toStrictEqual({ stripe: 'Stripe', paycomet: 'Paycomet', redsys: 'Redsys' });
  });

  it('shows on the fake event’s orders, which pay on Redsys or PAYCOMET with Stripe set up too', () => {
    const named = orders().flatMap((order) =>
      order.payments.flatMap((payment) => {
        const provider = shownProvider(payment, order, both);
        return provider === undefined ? [] : [provider];
      }),
    );
    expect(named).toContain('paycomet');
    expect(named).toContain('redsys');
  });
});

describe('a refund of a PAYCOMET payment', () => {
  it('goes back through PAYCOMET, to the customer’s card', () => {
    expect(refundRoutesFor(onPaycomet, cents(300))).toStrictEqual([{ route: 'paycomet', amountCents: 300 }]);
    expect(s.refundVia.paycomet).toBe('a la targeta del client');
    expect(s.refundVia.paycomet).toBe(s.refundVia.stripe);
    expect(s.refundSentence([{ route: 'paycomet', amountCents: cents(300) }], false)).toBe(
      'es retornen 3,00 € a la targeta del client',
    );
    expect(s.refund.cardDetail('paycomet')).toBe('Ho fa Paycomet: queda pendent fins que ho confirmi.');
    expect(s.refund.cardDetail('stripe')).toBe('Ho fa Stripe: queda pendent fins que ho confirmi.');
  });

  it('stays pending until PAYCOMET confirms it, as Stripe’s do', () => {
    expect(REFUND_ROUTES.filter((route) => refundDoneAtOnce(route))).toStrictEqual(['cashBox', 'externalTerminal']);
    const next = optimisticRefund(onPaycomet, {
      body: { kind: 'amount', amountCents: cents(500), reason: 'mistake' },
      memberId: LAIA,
      now: at(30),
      newId: () => newId('refund'),
    });
    expect(only(next.refunds)).toMatchObject({ route: 'paycomet', status: 'pending', amountCents: 500 });
    expect(only(next.refunds).succeededAt).toBeUndefined();
  });

  it('is listed with the other ways back, none dropped: cash, Stripe, PAYCOMET, the datàfon', () => {
    expect(
      refundRoutes([
        { route: 'externalTerminal', amountCents: cents(100) },
        { route: 'paycomet', amountCents: cents(200) },
        { route: 'stripe', amountCents: cents(300) },
        { route: 'cashBox', amountCents: cents(400) },
        { route: 'paycomet', amountCents: cents(50) },
      ]),
    ).toStrictEqual([
      { route: 'cashBox', amountCents: 400 },
      { route: 'stripe', amountCents: 300 },
      { route: 'paycomet', amountCents: 250 },
      { route: 'externalTerminal', amountCents: 100 },
    ]);
  });
});
