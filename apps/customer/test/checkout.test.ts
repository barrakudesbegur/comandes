import { beforeEach, describe, expect, it } from 'vitest';

import { checkoutOutcome, readCheckout, writeCheckout } from '../src/lib/checkout.ts';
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
