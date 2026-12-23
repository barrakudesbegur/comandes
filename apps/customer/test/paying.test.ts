import { beforeEach, describe, expect, it } from 'vitest';

import { cents } from '@comandes/domain';

import type { Order } from '../src/lib/api/index.ts';
import {
  CHARGE_RECORD_MS,
  forgetReturn,
  rememberReturn,
  returnState,
  stripeReturn,
  withoutReturn,
} from '../src/lib/bank-page.ts';
import { listedView, offersPaying, payingView, payNote } from '../src/lib/paying.ts';
import { id, order } from './fixtures.ts';

/** Paying an order already placed: one left half-way, another try, or paying now what was to be paid later. */

const AT = Date.parse('2026-12-27T20:10:00.000Z');

function tried(status: 'pending' | 'failed' | 'cancelled', overrides: Partial<Order> = {}): Order {
  return order({
    payments: [
      {
        id: id('payment', 1),
        orderId: id('order', 1),
        method: 'customerPhone',
        provider: 'redsys',
        redsysOrder: '0412ABCDEFGH',
        amountCents: cents(500),
        status,
        createdAt: '2026-12-27T20:08:00.000Z',
      },
    ],
    ...overrides,
  });
}
const waiting = (status: 'pending' | 'failed' = 'pending') =>
  tried(status, { status: 'awaitingPayment', paymentChoice: 'payNow' });

beforeEach(() => {
  forgetReturn(id('order', 1));
});

describe('an order left without paying', () => {
  it('reads «Falta pagar-la» and can be paid, though the bank’s try is still open', () => {
    const left = waiting();
    expect(listedView(left, AT).headline).toBe('Falta pagar-la');
    expect(offersPaying(left, undefined, undefined)).toBe(true);
  });

  it('isn’t offered again while its payment may be on its way', () => {
    rememberReturn(id('order', 1), { outcome: 'ok', at: AT - 1000 });
    expect(listedView(waiting(), AT).headline).toBe('Confirmant el pagament…');
    expect(offersPaying(waiting(), 'confirming', undefined)).toBe(false);
    expect(offersPaying(waiting(), 'late', undefined)).toBe(false);
    expect(offersPaying(waiting(), undefined, 'waiting')).toBe(false);
  });

  it('never is while a card is being charged for it, however long that takes, with or without a return kept here', () => {
    const charged = waiting();
    const [payment] = charged.payments;
    if (payment?.method !== 'customerPhone') throw new Error('Not by phone');
    const unresolved = { ...charged, payments: [{ ...payment, confirming: true }] };
    for (const record of [undefined, { outcome: 'ok', at: AT - 10 * 60_000 }, { outcome: 'ko', at: AT }] as const) {
      const state = returnState(record, unresolved, AT);
      expect(state).toBe('confirming');
      expect(offersPaying(unresolved, state, undefined)).toBe(false);
    }
    expect(listedView(unresolved, AT).headline).toBe('Confirmant el pagament…');
    // Let go without a word: what this phone keeps about the charge goes with it, and it can be paid again. A return from
    // a bank's page still waits for its payment.
    const kept = { outcome: 'ok', at: AT, charge: true } as const;
    expect(returnState(kept, waiting(), AT + 1000)).toBe('confirming');
    expect(returnState(kept, waiting(), AT + CHARGE_RECORD_MS)).toBeUndefined();
    expect(returnState({ outcome: 'ok', at: AT }, waiting(), AT + CHARGE_RECORD_MS)).toBe('confirming');
    rememberReturn(id('order', 1), kept);
    expect(listedView(waiting(), AT + CHARGE_RECORD_MS).headline).toBe('Falta pagar-la');
    // Settled: it failed, so it can be paid another way.
    expect(returnState({ outcome: 'ok', at: AT }, waiting('failed'), AT)).toBe('failed');
  });

  it('is offered after one that failed or lapsed, and never once it’s closed', () => {
    expect(offersPaying(waiting('failed'), 'failed', undefined)).toBe(true);
    expect(offersPaying(waiting(), undefined, 'lapsed')).toBe(true);
    expect(offersPaying(order({ status: 'expired' }), undefined, undefined)).toBe(false);
    expect(offersPaying(order({ status: 'handedOver' }), undefined, undefined)).toBe(false);
  });
});

describe('paying now one that’s placed', () => {
  it('is offered while it owes', () => {
    expect(offersPaying(order(), undefined, undefined)).toBe(true);
    const { money } = order();
    expect(offersPaying(order({ money: { ...money, balanceCents: cents(0) } }), undefined, undefined)).toBe(false);
  });

  it('leaves the big card saying where the order is, and says the payment apart', () => {
    const ready = tried('pending', { status: 'ready' });
    expect(payingView(ready, 'confirming', undefined).headline).toBe('Llesta, passa a recollir-la');
    expect(payNote(ready, 'confirming', undefined)).toEqual({ text: 'Confirmant el pagament…', tone: 'info' });
    expect(payNote(ready, 'late', undefined)?.text).toContain('no tornis a pagar');
    expect(payNote(ready, undefined, 'lapsed')?.text).toBe("No s'ha acceptat el Bizum a temps.");
    expect(payNote(tried('failed'), undefined, undefined)?.text).toBe("No s'ha pogut pagar amb el mòbil.");
    expect(payNote(tried('failed'), 'failed', 'waiting')).toBeUndefined();
    expect(payNote(order(), undefined, undefined)).toBeUndefined();
  });

  it('forgets a try that failed before they chose to pay later', () => {
    expect(payNote(tried('failed', { placedAt: '2026-12-27T20:09:00.000Z' }), undefined, undefined)).toBeUndefined();
  });
});

describe('Stripe’s return, after a bank’s own page', () => {
  it('counts as the bank’s, and is taken off the URL', () => {
    expect(stripeReturn(new URLSearchParams('redirect_status=succeeded'))).toEqual({ outcome: 'ok' });
    expect(stripeReturn(new URLSearchParams('redirect_status=failed'))).toEqual({ outcome: 'ko' });
    expect(stripeReturn(new URLSearchParams('nova=1'))).toBeUndefined();
    expect(
      withoutReturn(
        'https://x.test/q/comanda/ord_1?payment_intent=pi_1&payment_intent_client_secret=s&redirect_status=failed',
      ),
    ).toBe('/q/comanda/ord_1');
  });
});
