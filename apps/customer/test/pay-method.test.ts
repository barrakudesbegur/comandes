import { beforeEach, describe, expect, it } from 'vitest';

import { cents, DEFAULT_PAY_FIRST, type PayFirstPolicy } from '@comandes/domain';

import { lastMethod, payFirstNote, payMethods, pickMethod, rememberMethod } from '../src/lib/pay-method.ts';
import { writeItem } from '../src/lib/storage.ts';

/** «Com pagues?» in the cart: one flat list, and what's said when the bar collects first. */

beforeEach(() => {
  writeItem('payMethod', undefined);
});

describe('the ways to pay', () => {
  it('are Bizum, the card and later on Redsys with Bizum; one way on the phone everywhere else', () => {
    expect(payMethods('redsys', true)).toEqual(['bizum', 'card', 'later']);
    expect(payMethods('redsys', false)).toEqual(['phone', 'later']);
    expect(payMethods('paycomet', false)).toEqual(['phone', 'later']);
    expect(payMethods('stripe', false)).toEqual(['phone', 'later']);
    expect(payMethods(undefined, false)).toEqual(['later']);
  });

  it('start on the last one used here, or the first', () => {
    const here = payMethods('redsys', true);
    expect(pickMethod(here, lastMethod())).toBe('bizum');
    rememberMethod('later');
    expect(pickMethod(here, lastMethod())).toBe('later');
    rememberMethod('card');
    expect(pickMethod(here, lastMethod())).toBe('card');
  });

  it('move to the first when the one picked isn’t offered any more', () => {
    expect(pickMethod(payMethods('stripe', false), 'bizum')).toBe('phone');
    expect(pickMethod(payMethods(undefined, false), 'card')).toBe('later');
    writeItem('payMethod', 'xecs');
    expect(lastMethod()).toBeUndefined();
  });
});

describe('what’s said before ordering when the bar collects first', () => {
  const order = (totalCents: number, ...open: number[]) => ({
    totalCents: cents(totalCents),
    openUnpaidBalances: open.map((value) => cents(value)),
  });

  it('nothing, up to 30 €', () => {
    expect(payFirstNote(DEFAULT_PAY_FIRST, order(3000), true)).toBeUndefined();
  });

  it('that it’s a big one, and what happens next', () => {
    expect(payFirstNote(DEFAULT_PAY_FIRST, order(3001), true)).toBe(
      'És una comanda gran: passem a cobrar-te i la preparem.',
    );
    expect(payFirstNote(DEFAULT_PAY_FIRST, order(3001), false)).toBe(
      'És una comanda gran: paga-la a la barra i la preparem.',
    );
  });

  it('doesn’t call a small one big: it’s what they owe already', () => {
    expect(payFirstNote(DEFAULT_PAY_FIRST, order(500, 2800), true)).toBe(
      'Ja en tens per pagar: passem a cobrar-te i la preparem.',
    );
  });

  it('only what happens next when every one is collected first', () => {
    const always: PayFirstPolicy = { mode: 'always', aboveCents: cents(3000) };
    expect(payFirstNote(always, order(9000), true)).toBe('Passem a cobrar-te i la preparem.');
    expect(payFirstNote(always, order(300), false)).toBe('Paga-la a la barra i la preparem.');
  });
});
