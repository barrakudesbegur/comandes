import { beforeEach, describe, expect, it, vi } from 'vitest';

import { problemType, PROBLEMS } from '@comandes/contract';
import type { OrderStatus, ProblemCode } from '@comandes/domain';

import { ApiProblem, NetworkError, type Order } from '../src/lib/api/index.ts';
import {
  afterRefusedRetry,
  type Checkout,
  checkoutOrder,
  checkoutOutcome,
  nextCheckoutStep,
  readCheckout,
  writeCheckout,
} from '../src/lib/checkout.ts';
import { id } from './fixtures.ts';

/** The cart's order while it's paid on PAYCOMET's page, kept on the phone (ADR 0015). */

beforeEach(() => {
  localStorage.clear();
});

describe('the checkout kept on the phone', () => {
  const orderId = id('order', 1);
  const at = Date.UTC(2026, 11, 27, 21);

  it('comes back after a reload, by event', () => {
    writeCheckout('quina-2026', { signature: '{"a":1}', key: '"k"', orderId }, at);
    expect(readCheckout('quina-2026', at + 60_000)).toEqual({ signature: '{"a":1}', key: '"k"', orderId });
    expect(readCheckout('another-event', at)).toBeUndefined();
  });

  it('keeps a placing that never got an answer, with its key, so a retry can’t place it twice', () => {
    writeCheckout('quina-2026', { signature: '{"a":1}', key: '"k"' }, at);
    expect(readCheckout('quina-2026', at)).toEqual({ signature: '{"a":1}', key: '"k"' });
  });

  it('is forgotten once its order could no longer be paid, or when it’s cleared', () => {
    writeCheckout('quina-2026', { signature: 's', key: 'k', orderId }, at);
    expect(readCheckout('quina-2026', at + 31 * 60_000)).toBeUndefined();
    writeCheckout('quina-2026', undefined);
    expect(readCheckout('quina-2026', at)).toBeUndefined();
  });

  it('reads nothing from storage that isn’t one', () => {
    localStorage.setItem('comandes:checkout:quina-2026', JSON.stringify({ signature: 's', key: 'k', orderId: 'x' }));
    expect(readCheckout('quina-2026')).toBeUndefined();
    localStorage.setItem('comandes:checkout:quina-2026', 'not json');
    expect(readCheckout('quina-2026')).toBeUndefined();
  });
});

describe('what became of the checkout’s order', () => {
  it('empties the cart once paid, keeps it for an expired or cancelled one, and waits otherwise', () => {
    expect(checkoutOutcome({ status: 'placed' })).toBe('paid');
    expect(checkoutOutcome({ status: 'handedOver' })).toBe('paid');
    expect(checkoutOutcome({ status: 'expired' })).toBe('closed');
    expect(checkoutOutcome({ status: 'cancelled' })).toBe('closed');
    expect(checkoutOutcome({ status: 'awaitingPayment' })).toBe('open');
    expect(checkoutOutcome(undefined)).toBe('unknown');
  });
});

/** An order of the cart, as far as these rules read it. */
function order(status: OrderStatus): Pick<Order, 'id' | 'status'> {
  return { id: id('order', 9), status };
}

function problem(code: ProblemCode, extra: Record<string, unknown> = {}): ApiProblem {
  return new ApiProblem({
    type: problemType(code),
    title: PROBLEMS[code].title,
    status: PROBLEMS[code].status,
    code,
    ...extra,
  });
}

describe('«Pagar» right after a reload, before the customer’s orders load', () => {
  const orderId = id('order', 9);
  const saved: Checkout = { signature: 'cart', key: '"first"', orderId };
  const newKey = () => '"new"';

  it('reads the saved order from the API, and tries again on it instead of placing a second one', async () => {
    const fetchOrder = vi.fn(() => Promise.resolve(order('awaitingPayment')));
    const previous = await checkoutOrder(orderId, () => undefined, fetchOrder);
    expect(fetchOrder).toHaveBeenCalledWith(orderId);
    expect(nextCheckoutStep(saved, 'cart', previous, newKey)).toEqual({ kind: 'retry', order: previous });
  });

  it('shows the order when it was paid meanwhile (on the bank’s page, before Back)', async () => {
    const previous = await checkoutOrder(
      orderId,
      () => undefined,
      () => Promise.resolve(order('placed')),
    );
    expect(nextCheckoutStep(saved, 'cart', previous, newKey)).toMatchObject({ kind: 'paid' });
    // Whatever the cart is now: that order is paid, and its cart with it.
    expect(nextCheckoutStep(saved, 'another cart', previous, newKey)).toMatchObject({ kind: 'paid' });
  });

  it('places a new order, with a new key, when the saved one is gone or isn’t this phone’s', async () => {
    const gone = await checkoutOrder<Pick<Order, 'id' | 'status'>>(
      orderId,
      () => undefined,
      () => Promise.reject(problem('notFound')),
    );
    expect(gone).toBeUndefined();
    expect(nextCheckoutStep(saved, 'cart', gone, newKey)).toEqual({ kind: 'place', key: '"new"' });
    // No token: nothing to read it with.
    expect(await checkoutOrder<Pick<Order, 'id' | 'status'>>(orderId, () => undefined, undefined)).toBeUndefined();
  });

  it('stops when it can’t tell (offline): placing then could make two orders', async () => {
    const offline = new NetworkError(new Error('offline'));
    await expect(
      checkoutOrder(
        orderId,
        () => undefined,
        () => Promise.reject(offline),
      ),
    ).rejects.toBe(offline);
  });

  it('uses the stream’s copy when it’s there, without asking the API', async () => {
    const fetchOrder = vi.fn(() => Promise.resolve(order('placed')));
    const loaded = order('awaitingPayment');
    expect(await checkoutOrder(orderId, () => loaded, fetchOrder)).toBe(loaded);
    expect(fetchOrder).not.toHaveBeenCalled();
    expect(await checkoutOrder(undefined, () => loaded, fetchOrder)).toBeUndefined();
  });
});

describe('the next step of the cart’s «Pagar»', () => {
  const orderId = id('order', 9);
  const newKey = () => '"new"';

  it('cancels a waiting order whose cart changed, and places the new cart', () => {
    const waiting = order('awaitingPayment');
    expect(nextCheckoutStep({ signature: 'old', key: '"k"', orderId }, 'new', waiting, newKey)).toEqual({
      kind: 'place',
      key: '"new"',
      cancel: waiting,
    });
  });

  it('places a new order with a new key after the old one expired or was cancelled', () => {
    for (const status of ['expired', 'cancelled'] as const) {
      expect(nextCheckoutStep({ signature: 'cart', key: '"k"', orderId }, 'cart', order(status), newKey)).toEqual({
        kind: 'place',
        key: '"new"',
      });
    }
  });

  it('keeps the key only to retry a placing that never got an answer', () => {
    expect(nextCheckoutStep({ signature: 'cart', key: '"k"' }, 'cart', undefined, newKey)).toEqual({
      kind: 'place',
      key: '"k"',
    });
    expect(nextCheckoutStep({ signature: 'cart', key: '"k"' }, 'changed', undefined, newKey)).toEqual({
      kind: 'place',
      key: '"new"',
    });
    expect(nextCheckoutStep(undefined, 'cart', undefined, newKey)).toEqual({ kind: 'place', key: '"new"' });
  });
});

describe('another try refused with `invalidTransition`', () => {
  const refused = (orderStatus: OrderStatus) =>
    problem('invalidTransition', { orderStatus, command: 'payment.redirect' });

  it('places a new order only when the old one expired or was cancelled', () => {
    expect(afterRefusedRetry(refused('expired'))).toBe('place');
    expect(afterRefusedRetry(refused('cancelled'))).toBe('place');
  });

  it('shows the order when it moved on because it was paid', () => {
    expect(afterRefusedRetry(refused('placed'))).toBe('paid');
    expect(afterRefusedRetry(refused('handedOver'))).toBe('paid');
  });

  it('waits while a card is being charged for it already', () => {
    expect(afterRefusedRetry(problem('conflict'))).toBe('wait');
  });

  it('stops on anything it can’t read', () => {
    expect(afterRefusedRetry(refused('awaitingPayment'))).toBe('stop');
    expect(afterRefusedRetry(problem('invalidTransition'))).toBe('stop');
    expect(afterRefusedRetry(problem('paymentProviderChanged', { provider: 'stripe', reason: 'switched' }))).toBe(
      'stop',
    );
    expect(afterRefusedRetry(new NetworkError(new Error('offline')))).toBe('stop');
  });
});
