import { beforeEach, describe, expect, it } from 'vitest';

import { problemType, PROBLEMS } from '@comandes/contract';
import { cents } from '@comandes/domain';

import { ApiProblem, isRetryable, NetworkError, type Order } from '../src/lib/api/index.ts';
import {
  CONFIRM_TIMEOUT_MS,
  forgetReturn,
  LATE_DETAIL,
  MOCK_PAYCOMET_ORIGIN,
  mockPaycometPath,
  onlineProvider,
  bankReference,
  isBankProvider,
  paidUp,
  paymentReturn,
  providerFallback,
  recallReturn,
  rememberReturn,
  returnIsFor,
  returnState,
  viewWithReturn,
  withoutReturn,
} from '../src/lib/bank-page.ts';
import { orderView } from '../src/lib/orders.ts';
import { id } from './fixtures.ts';

/**
 * Paying on the bank's page, PAYCOMET's or Redsys's (ADR 0015, 0017): the provider, the fallback to Stripe, and the way
 * back.
 */

const stripe = {
  publishableKey: 'pk_test_x',
  livemode: false,
  captureMethod: 'automatic_async' as const,
  paymentMethodConfiguration: 'pmc_x',
};
const paycomet = { livemode: false };
const redsys = { livemode: false, bizumRequest: true };

describe('who takes «Pagar ara»', () => {
  it('is PAYCOMET while the event has it, Stripe while it has only Stripe, and nobody with neither', () => {
    expect(onlineProvider({ stripe, paycomet }, false)).toBe('paycomet');
    expect(onlineProvider({ stripe }, false)).toBe('stripe');
    expect(onlineProvider({ paycomet }, false)).toBe('paycomet');
    expect(onlineProvider({}, false)).toBeUndefined();
    expect(onlineProvider(undefined, false)).toBeUndefined();
  });

  it('stays on Stripe once this checkout fell back, even while the event still offers PAYCOMET', () => {
    expect(onlineProvider({ stripe, paycomet }, true)).toBe('stripe');
    expect(onlineProvider({ paycomet }, true)).toBeUndefined();
  });

  it('is Redsys while the event has it (ADR 0017), falling back to Stripe the same way', () => {
    expect(onlineProvider({ stripe, redsys }, false)).toBe('redsys');
    // The API never sends both; if it did, Redsys is the default.
    expect(onlineProvider({ stripe, paycomet, redsys }, false)).toBe('redsys');
    expect(onlineProvider({ stripe, redsys }, true)).toBe('stripe');
    expect(isBankProvider('redsys')).toBe(true);
    expect(isBankProvider('paycomet')).toBe(true);
    expect(isBankProvider('stripe')).toBe(false);
    expect(isBankProvider(undefined)).toBe(false);
  });
});

function changed(extra: Record<string, unknown>): ApiProblem {
  return new ApiProblem({
    type: problemType('paymentProviderChanged'),
    title: PROBLEMS.paymentProviderChanged.title,
    status: 409,
    code: 'paymentProviderChanged',
    ...extra,
  });
}

describe('the API saying to pay with Stripe', () => {
  it('reads `paymentProviderChanged` and its reason', () => {
    expect(providerFallback(changed({ provider: 'stripe', reason: 'switched' }))).toEqual({ reason: 'switched' });
    expect(providerFallback(changed({ provider: 'stripe', reason: 'unavailable' }))).toEqual({
      reason: 'unavailable',
    });
  });

  it('reads a reason newer than the app as `switched`, which reads the event again', () => {
    expect(providerFallback(changed({ provider: 'stripe', reason: 'maintenance' }))).toEqual({ reason: 'switched' });
  });

  it('ignores every other failure', () => {
    const unavailable = new ApiProblem({
      type: problemType('paymentProviderUnavailable'),
      title: 'Down',
      status: 503,
      code: 'paymentProviderUnavailable',
    });
    expect(providerFallback(unavailable)).toBeUndefined();
    expect(providerFallback(new NetworkError(new Error('offline')))).toBeUndefined();
    expect(providerFallback(new Error('boom'))).toBeUndefined();
  });

  it('is never retried by the client: it’s a 409, so the switch to Stripe is immediate', () => {
    expect(isRetryable(changed({ provider: 'stripe', reason: 'unavailable' }))).toBe(false);
  });
});

describe('the way back from PAYCOMET’s page', () => {
  const orderId = id('order', 7);

  it('reads `payment=ok|ko` and the order', () => {
    expect(paymentReturn(`?payment=ok&orderId=${orderId}`)).toEqual({ outcome: 'ok', orderId });
    expect(paymentReturn(new URLSearchParams({ payment: 'ko', orderId }))).toEqual({ outcome: 'ko', orderId });
    expect(paymentReturn('?payment=ko')).toEqual({ outcome: 'ko' });
  });

  it('ignores anything else, and an order id that isn’t one', () => {
    expect(paymentReturn('')).toBeUndefined();
    expect(paymentReturn('?pagat=1')).toBeUndefined();
    expect(paymentReturn('?payment=maybe')).toBeUndefined();
    expect(paymentReturn('?payment=OK')).toBeUndefined();
    expect(paymentReturn('?payment=ok&orderId=<script>')).toEqual({ outcome: 'ok' });
  });

  it('applies to the page’s own order, or to any when it names none', () => {
    expect(returnIsFor({ outcome: 'ok', orderId }, orderId)).toBe(true);
    expect(returnIsFor({ outcome: 'ok', orderId: id('order', 8) }, orderId)).toBe(false);
    expect(returnIsFor({ outcome: 'ok' }, orderId)).toBe(true);
  });

  it('is taken off the URL, keeping the rest', () => {
    expect(withoutReturn(`https://x.test/quina-2026/comanda/${orderId}?payment=ok&orderId=${orderId}`)).toBe(
      `/quina-2026/comanda/${orderId}`,
    );
    expect(withoutReturn('https://x.test/quina-2026/pagar/pt_x?pagat=1&payment=ko#top')).toBe(
      '/quina-2026/pagar/pt_x?pagat=1#top',
    );
  });
});

/** An order paid now, still waiting for its payment, with one PAYCOMET try. */
function waiting(status: 'pending' | 'failed' = 'pending', overrides: Partial<Order> = {}): Order {
  const orderId = id('order', 1);
  return {
    id: orderId,
    eventId: id('event', 1),
    status: 'awaitingPayment',
    channel: 'customer',
    handover: { kind: 'pickup' },
    paymentChoice: 'payNow',
    lines: [],
    tickets: [],
    paymentState: 'unpaid',
    refunded: false,
    money: {
      itemsCents: cents(1250),
      giveAwayCents: cents(0),
      dueCents: cents(1250),
      paidCents: cents(0),
      balanceCents: cents(1250),
      refundedCents: cents(0),
      pendingCents: status === 'pending' ? cents(1250) : cents(0),
      vat: [],
    },
    payments: [
      {
        id: id('payment', 1),
        orderId,
        method: 'customerPhone',
        provider: 'paycomet',
        paycometOrder: 'MK1234ABCD',
        amountCents: cents(1250),
        status,
        createdAt: '2026-12-27T21:00:00.000Z',
      },
    ],
    refunds: [],
    createdAt: '2026-12-27T21:00:00.000Z',
    expiresAt: '2026-12-27T21:15:00.000Z',
    autoClosed: false,
    updatedAt: '2026-12-27T21:00:00.000Z',
    seq: 1,
    version: 1,
    ...overrides,
  };
}

function paid(): Order {
  const order = waiting();
  return {
    ...order,
    status: 'placed',
    number: 46,
    paymentState: 'paid',
    money: { ...order.money, paidCents: cents(1250), balanceCents: cents(0), pendingCents: cents(0) },
  };
}

describe('«Confirmant el pagament…» after `payment=ok`', () => {
  const at = Date.UTC(2026, 11, 27, 21, 1);
  const ok = { outcome: 'ok' as const, at };

  it('waits for the stream, and says the payment is late after 60 s', () => {
    expect(returnState(ok, waiting(), at)).toBe('confirming');
    expect(returnState(ok, waiting(), at + CONFIRM_TIMEOUT_MS - 1)).toBe('confirming');
    expect(returnState(ok, waiting(), at + CONFIRM_TIMEOUT_MS)).toBe('late');
    // Not loaded yet: the same, by the clock.
    expect(returnState(ok, undefined, at)).toBe('confirming');
    expect(returnState(ok, undefined, at + CONFIRM_TIMEOUT_MS)).toBe('late');
  });

  it('is paid once the stream says so, even late', () => {
    expect(returnState(ok, paid(), at)).toBe('paid');
    expect(returnState(ok, paid(), at + 10 * CONFIRM_TIMEOUT_MS)).toBe('paid');
    expect(paidUp(paid())).toBe(true);
    expect(paidUp(waiting())).toBe(false);
  });

  it('fails when PAYCOMET said the payment failed, whatever the page said', () => {
    expect(returnState(ok, waiting('failed'), at)).toBe('failed');
  });

  it('gives way to an order that expired or was cancelled meanwhile', () => {
    expect(returnState(ok, waiting('pending', { status: 'expired' }), at)).toBe('closed');
    expect(returnState(ok, waiting('pending', { status: 'cancelled' }), at)).toBe('closed');
    expect(paidUp(waiting('pending', { status: 'cancelled', money: { ...paid().money } }))).toBe(false);
  });
});

describe('«No s’ha pogut pagar» after `payment=ko`', () => {
  const at = Date.UTC(2026, 11, 27, 21, 1);
  const ko = { outcome: 'ko' as const, at };

  it('offers another try until the order is paid, expires or is cancelled', () => {
    expect(returnState(ko, waiting(), at)).toBe('failed');
    expect(returnState(ko, waiting(), at + CONFIRM_TIMEOUT_MS)).toBe('failed');
    expect(returnState(ko, undefined, at)).toBe('failed');
    expect(returnState(ko, paid(), at)).toBe('paid');
    expect(returnState(ko, waiting('pending', { status: 'expired' }), at)).toBe('closed');
  });
});

describe('without a return (a reload, or Back from the bank’s page)', () => {
  it('offers another try only for a PAYCOMET payment that failed', () => {
    expect(returnState(undefined, waiting('failed'), 0)).toBe('failed');
    expect(returnState(undefined, waiting(), 0)).toBeUndefined();
    expect(returnState(undefined, paid(), 0)).toBeUndefined();
    expect(returnState(undefined, waiting('failed', { status: 'expired' }), 0)).toBeUndefined();
  });

  it('leaves Stripe’s flow as it was: its failed payments say nothing here', () => {
    const order = waiting('failed');
    const [payment] = order.payments;
    if (payment?.method !== 'customerPhone') throw new Error('The fixture changed');
    const { provider: _provider, paycometOrder: _ref, ...stripePayment } = payment;
    expect(returnState(undefined, { ...order, payments: [stripePayment] }, 0)).toBeUndefined();
  });

  it('follows the latest try: a failed one superseded by a newer one is history', () => {
    const order = waiting('failed');
    const [old] = order.payments;
    if (old === undefined) throw new Error('The fixture changed');
    const newer = { ...old, id: id('payment', 2), status: 'pending' as const, createdAt: '2026-12-27T21:02:00.000Z' };
    expect(returnState(undefined, { ...order, payments: [old, newer] }, 0)).toBeUndefined();
  });
});

describe('the order page’s big card', () => {
  it('says the payment failed, and that the order still waits', () => {
    const view = viewWithReturn(orderView(waiting('failed')), 'failed');
    expect(view).toMatchObject({
      headline: "No s'ha pogut pagar",
      detail: "La comanda encara t'espera.",
      tone: 'warn',
      payment: { label: 'Per pagar' },
    });
  });

  it('says, when it’s late, not to pay again: it lands by itself', () => {
    const view = viewWithReturn(orderView(waiting()), 'late');
    expect(view.headline).toBe('Encara no ens ha arribat');
    expect(view.detail).toBe(LATE_DETAIL);
    expect(LATE_DETAIL).toBe("Si t'han cobrat, no tornis a pagar: arribarà en uns minuts.");
  });

  it('says it’s confirming only when they came back paid; left half-way, it’s still to pay', () => {
    const view = orderView(waiting());
    expect(viewWithReturn(view, 'confirming')).toMatchObject({
      headline: 'Confirmant el pagament…',
      payment: { label: 'Pagant…' },
    });
    expect(viewWithReturn(view, undefined)).toBe(view);
    expect(view.headline).toBe('Falta pagar-la');
  });

  it('shows the bank’s reference for the latest try: PAYCOMET’s, or Redsys’s order number', () => {
    expect(bankReference(waiting())).toBe('MK1234ABCD');
    const { payments, ...rest } = waiting();
    expect(bankReference({ ...rest, payments: [] })).toBeUndefined();
    const onRedsys = payments.map((payment) => {
      if (payment.method !== 'customerPhone') return payment;
      const { paycometOrder: _paycometOrder, ...rest } = payment;
      return { ...rest, provider: 'redsys' as const, redsysOrder: '0412ABCDEFGH' };
    });
    expect(bankReference({ ...rest, payments: onRedsys })).toBe('0412ABCDEFGH');
  });
});

describe('the return kept on the phone', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('survives a reload of the clean URL, and is forgotten after its order could no longer be paid', () => {
    const orderId = id('order', 3);
    const at = Date.UTC(2026, 11, 27, 21);
    rememberReturn(orderId, { outcome: 'ko', at });
    expect(recallReturn(orderId, at + 60_000)).toEqual({ outcome: 'ko', at });
    expect(recallReturn(orderId, at + 31 * 60_000)).toBeUndefined();
    forgetReturn(orderId);
    expect(recallReturn(orderId, at)).toBeUndefined();
  });

  it('reads nothing from storage that isn’t one', () => {
    const orderId = id('order', 4);
    localStorage.setItem(`comandes:return:${orderId}`, '{"outcome":"maybe","at":1}');
    expect(recallReturn(orderId, 1)).toBeUndefined();
  });
});

describe('the mock’s pretend PAYCOMET page', () => {
  it('serves the mock’s URLs, and nothing else', () => {
    expect(mockPaycometPath(`${MOCK_PAYCOMET_ORIGIN}/pagar/MKabc123`)).toBe('/__mock/paycomet/pagar/MKabc123');
    expect(mockPaycometPath('https://api.paycomet.com/gateway/form/abc')).toBeUndefined();
  });
});
