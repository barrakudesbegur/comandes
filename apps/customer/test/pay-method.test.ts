import { beforeEach, describe, expect, it } from 'vitest';

import { cents, DEFAULT_PAY_FIRST, type PayFirstPolicy } from '@comandes/domain';

import {
  handoverPaymentFor,
  isLater,
  lastMethod,
  methodNote,
  payFirstNote,
  payMethods,
  pickMethod,
  rememberMethod,
  whenLabel,
} from '../src/lib/pay-method.ts';
import { writeItem } from '../src/lib/storage.ts';

/** «Com pagues?»: picture cards, Bizum first, the last way used picked, and what's said when the bar collects first. */

beforeEach(() => {
  writeItem('payMethod', undefined);
});

describe('the ways to pay', () => {
  it('are Bizum, the card, cash and the terminal on Redsys with Bizum; one way on the phone everywhere else', () => {
    expect(payMethods('redsys', true)).toEqual(['bizum', 'card', 'cash', 'terminal']);
    expect(payMethods('redsys', false)).toEqual(['phone', 'cash', 'terminal']);
    expect(payMethods('stripe', false)).toEqual(['phone', 'cash', 'terminal']);
    expect(payMethods(undefined, false)).toEqual(['cash', 'terminal']);
  });

  it('start on Bizum for a first order, then on the way this phone used last', () => {
    const here = payMethods('redsys', true);
    expect(pickMethod(here, lastMethod())).toBe('bizum');
    rememberMethod('terminal');
    expect(pickMethod(here, lastMethod())).toBe('terminal');
    rememberMethod('card');
    expect(pickMethod(here, lastMethod())).toBe('card');
  });

  it('take the card online as the card online, whichever page takes it', () => {
    expect(pickMethod(payMethods('stripe', false), 'card')).toBe('phone');
    expect(pickMethod(payMethods('redsys', true), 'phone')).toBe('card');
  });

  it('move to the first when the one picked isn’t offered any more', () => {
    expect(pickMethod(payMethods('stripe', false), 'bizum')).toBe('phone');
    expect(pickMethod(payMethods(undefined, false), 'card')).toBe('cash');
    // An older build's «later», or anything else: nothing remembered.
    writeItem('payMethod', 'later');
    expect(lastMethod()).toBeUndefined();
  });

  it('say the order is paid at handover with cash or the terminal, and how', () => {
    expect(isLater('cash') && isLater('terminal') && !isLater('card')).toBe(true);
    expect(handoverPaymentFor('terminal', cents(5000))).toEqual({ method: 'card' });
    expect(handoverPaymentFor('cash', cents(5000))).toEqual({ method: 'cash', cashCents: 5000 });
    expect(handoverPaymentFor('cash', undefined)).toEqual({ method: 'cash' });
  });

  it('say in one line what the picked one means', () => {
    expect(methodNote('card', 'redsys', true)).toBe('A la pàgina segura del banc.');
    expect(methodNote('phone', 'stripe', true)).toBe('Apple Pay, Google Pay o targeta, aquí mateix.');
    expect(methodNote('phone', 'paycomet', true)).toBe('Targeta o Bizum, a la pàgina segura del banc.');
    expect(methodNote('cash', 'redsys', true)).toBe('');
    expect(methodNote('terminal', 'redsys', true)).toBe('Et portem el datàfon.');
    expect(methodNote('terminal', 'redsys', false)).toBe('Amb targeta, a la barra.');
    expect(methodNote('bizum', 'redsys', true)).toBe('');
  });

  it('come in two groups: now on the phone, and when they get it', () => {
    expect(whenLabel(false, true)).toBe('Ara, amb el mòbil');
    expect(whenLabel(true, true)).toBe('Quan te la portem');
    expect(whenLabel(true, false)).toBe('Quan la recullis');
  });
});

describe('what’s said before ordering when the bar collects first', () => {
  const order = (totalCents: number, ...open: number[]) => ({
    totalCents: cents(totalCents),
    openUnpaidBalances: open.map((value) => cents(value)),
  });

  it('nothing, up to 50 €', () => {
    expect(payFirstNote(DEFAULT_PAY_FIRST, order(5000), true)).toBeUndefined();
  });

  it('that it’s a big one, and what happens next', () => {
    expect(payFirstNote(DEFAULT_PAY_FIRST, order(5001), true)).toBe(
      'És una comanda gran: passem a cobrar-te i la preparem.',
    );
    expect(payFirstNote(DEFAULT_PAY_FIRST, order(5001), false)).toBe(
      'És una comanda gran: paga-la a la barra i la preparem.',
    );
  });

  it('doesn’t call a small one big: it’s what they owe already', () => {
    expect(payFirstNote(DEFAULT_PAY_FIRST, order(500, 4800), true)).toBe(
      'Ja en tens per pagar: passem a cobrar-te i la preparem.',
    );
  });

  it('only what happens next when every one is collected first', () => {
    const always: PayFirstPolicy = { mode: 'always', aboveCents: cents(3000) };
    expect(payFirstNote(always, order(9000), true)).toBe('Passem a cobrar-te i la preparem.');
    expect(payFirstNote(always, order(300), false)).toBe('Paga-la a la barra i la preparem.');
  });
});
