import { beforeEach, describe, expect, it } from 'vitest';

import { problemType, PROBLEMS } from '@comandes/contract';
import { cents } from '@comandes/domain';

import { ApiProblem, type Order } from '../src/lib/api/index.ts';
import {
  bizumHere,
  bizumMessage,
  bizumNext,
  bizumRefusal,
  bizumState,
  clock,
  forgetPhone,
  latestRequest,
  REMEMBER_MS,
  rememberedPhone,
  rememberPhone,
  rememberUntil,
  secondsLeft,
  shownPhone,
  viewWithBizum,
} from '../src/lib/bizum.ts';
import { orderView } from '../src/lib/orders.ts';
import { id, order } from './fixtures.ts';

/** Bizum from our own page (docs/plan-bizum-rtp.md): when it's offered, the number on the phone, and the waiting. */

const SENT_AT = '2026-12-27T21:00:00.000Z';
const AT = Date.parse(SENT_AT);

/** An order waiting for a Bizum request, sent at `SENT_AT`. */
function asked(status: 'pending' | 'failed' | 'succeeded' | 'cancelled' = 'pending', overrides: Partial<Order> = {}) {
  return order({
    status: 'awaitingPayment',
    paymentChoice: 'payNow',
    payments: [
      {
        id: id('payment', 2),
        orderId: id('order', 1),
        method: 'customerPhone',
        provider: 'redsys',
        redsysOrder: '0412ABCDEFGH',
        bizumRequest: true,
        amountCents: cents(500),
        status,
        createdAt: SENT_AT,
      },
    ],
    ...overrides,
  });
}

beforeEach(() => {
  forgetPhone();
});

describe('when Bizum comes first', () => {
  it('is while the event pays on Redsys with requests to pay, and not after falling back to Stripe', () => {
    expect(bizumHere({ redsys: { livemode: false, bizumRequest: true } }, false)).toBe(true);
    expect(bizumHere({ redsys: { livemode: false, bizumRequest: true } }, true)).toBe(false);
    expect(bizumHere({ redsys: { livemode: false, bizumRequest: false } }, false)).toBe(false);
    expect(bizumHere({}, false)).toBe(false);
    expect(bizumHere(undefined, false)).toBe(false);
  });
});

describe('the number on the phone', () => {
  it('keeps it for the night, then forgets it', () => {
    rememberPhone('+34600000001', undefined, AT);
    expect(rememberedPhone(AT + 60_000)).toBe('+34600000001');
    expect(rememberedPhone(AT + REMEMBER_MS + 1)).toBeUndefined();
    expect(rememberedPhone(AT - 60_000)).toBeUndefined();
    forgetPhone();
    expect(rememberedPhone(AT)).toBeUndefined();
  });

  it('keeps it until the event ends when that comes sooner, never longer than the night', () => {
    const in3h = new Date(AT + 3 * 60 * 60_000).toISOString();
    rememberPhone('+34600000001', in3h, AT);
    expect(rememberedPhone(AT + 3 * 60 * 60_000 - 1)).toBe('+34600000001');
    expect(rememberedPhone(AT + 3 * 60 * 60_000 + 1)).toBeUndefined();
    expect(rememberUntil(AT, new Date(AT + 2 * REMEMBER_MS).toISOString())).toBe(AT + REMEMBER_MS);
    // Running late past its end: the night, as without one.
    expect(rememberUntil(AT, new Date(AT - 60_000).toISOString())).toBe(AT + REMEMBER_MS);
    // A stored end further than the night is still capped.
    localStorage.setItem(
      'comandes:bizumPhone',
      JSON.stringify({ phone: '+34600000001', at: AT, until: AT + 2 * REMEMBER_MS }),
    );
    expect(rememberedPhone(AT + REMEMBER_MS + 1)).toBeUndefined();
  });

  it('ignores whatever else storage holds', () => {
    localStorage.setItem('comandes:bizumPhone', JSON.stringify({ phone: '972 12 34 56', at: AT }));
    expect(rememberedPhone(AT)).toBeUndefined();
    localStorage.setItem('comandes:bizumPhone', '{not json');
    expect(rememberedPhone(AT)).toBeUndefined();
  });

  it('shows a whole number in its groups, and leaves a half-typed one alone', () => {
    expect(shownPhone('600000001')).toBe('600 00 00 01');
    expect(shownPhone('+34600000001')).toBe('600 00 00 01');
    expect(shownPhone('6123')).toBe('6123');
  });
});

describe('where a request stands', () => {
  it('waits for 4 minutes, then has lapsed', () => {
    expect(bizumState(asked(), AT + 10_000)).toBe('waiting');
    expect(secondsLeft(SENT_AT, AT + 10_000)).toBe(230);
    expect(clock(secondsLeft(SENT_AT, AT + 10_000))).toBe('3:50');
    expect(clock(9)).toBe('0:09');
    expect(bizumState(asked(), AT + 4 * 60_000)).toBe('lapsed');
    expect(secondsLeft(SENT_AT, AT + 10 * 60_000)).toBe(0);
  });

  it('fails when rejected in the app, and is done with once paid, superseded or closed', () => {
    expect(bizumState(asked('failed'), AT)).toBe('failed');
    expect(bizumState(asked('cancelled'), AT)).toBeUndefined();
    const paid = asked('succeeded', {
      status: 'placed',
      money: { ...order().money, paidCents: cents(500), balanceCents: cents(0) },
    });
    expect(bizumState(paid, AT)).toBeUndefined();
    expect(bizumState(asked('pending', { status: 'expired' }), AT)).toBeUndefined();
    expect(bizumState(order({ status: 'awaitingPayment' }), AT)).toBeUndefined();
    expect(bizumState(undefined, AT)).toBeUndefined();
  });

  it('reads only the latest try: a card try after it means no Bizum waiting', () => {
    const bizum = asked();
    const card = {
      id: id('payment', 3),
      orderId: id('order', 1),
      method: 'customerPhone' as const,
      provider: 'redsys' as const,
      redsysOrder: '0412ZZZZZZZZ',
      amountCents: cents(500),
      status: 'pending' as const,
      createdAt: '2026-12-27T21:01:00.000Z',
    };
    const both = { ...bizum, payments: [...bizum.payments, card] };
    expect(bizumState(both, AT + 70_000)).toBeUndefined();
    expect(latestRequest(both)).toBeUndefined();
    expect(latestRequest(bizum)).toMatchObject({ createdAt: SENT_AT });
  });

  it('turns the big card into «Accepta el Bizum», and «No s’ha acceptat a temps» once it lapsed', () => {
    const view = orderView(asked());
    expect(viewWithBizum(view, 'waiting')).toMatchObject({ headline: 'Accepta el Bizum', tone: 'info' });
    expect(viewWithBizum(view, 'lapsed')).toMatchObject({ headline: "No s'ha acceptat a temps", tone: 'warn' });
    expect(viewWithBizum(view, 'failed')).toBe(view);
    expect(viewWithBizum(view, undefined)).toBe(view);
  });
});

function problem(code: 'rateLimited' | 'validation' | 'paymentProviderChanged', extra = {}): ApiProblem {
  return new ApiProblem({
    type: problemType(code),
    title: PROBLEMS[code].title,
    status: PROBLEMS[code].status,
    code,
    ...extra,
  });
}

describe('what to do with the answer', () => {
  it('waits, goes to Redsys’s page, or says the number has no Bizum', () => {
    expect(
      bizumNext({
        outcome: 'sent',
        paymentId: id('payment', 2),
        amountCents: cents(500),
        currency: 'eur',
        expiresAt: SENT_AT,
      }),
    ).toEqual({ kind: 'wait' });
    expect(
      bizumNext({
        outcome: 'redirect',
        reason: 'noRequestToPay',
        redirect: {
          provider: 'redsys',
          paymentId: id('payment', 2),
          url: 'https://comandes.test/v1/redsys/pay/RDS0',
          amountCents: cents(500),
          currency: 'eur',
          expiresAt: SENT_AT,
        },
      }),
    ).toEqual({ kind: 'leave', url: 'https://comandes.test/v1/redsys/pay/RDS0' });
    expect(bizumNext({ outcome: 'notBizum' })).toEqual({ kind: 'notBizum' });
  });

  it('says too many tries and a bad number in place, and leaves the rest to the caller', () => {
    expect(bizumRefusal(problem('rateLimited', { retryAfterSeconds: 20 }))).toEqual({ kind: 'tooMany' });
    expect(bizumRefusal(problem('validation', { issues: [] }))).toEqual({ kind: 'badNumber' });
    expect(bizumRefusal(problem('paymentProviderChanged', { provider: 'stripe', reason: 'switched' }))).toBeUndefined();
    expect(bizumRefusal(new Error('offline'))).toBeUndefined();
    expect(bizumMessage({ kind: 'notBizum' })).toContain('no té Bizum');
    expect(bizumMessage({ kind: 'tooMany' })).toContain('targeta');
    expect(bizumMessage({ kind: 'badNumber' })).toContain('Revisa el número');
    expect(bizumMessage({ kind: 'wait' })).toBeUndefined();
  });
});
