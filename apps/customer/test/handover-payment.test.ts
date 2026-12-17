import { describe, expect, it } from 'vitest';

import { cents } from '@comandes/domain';

import { asksHowToPay, chosenKey, handoverPaymentChoices, handoverPaymentNote } from '../src/lib/handover-payment.ts';
import { order } from './fixtures.ts';

/** «Com pagaràs?»: one tap says the method and the note, and the page says back what the member will bring. */

const NBSP = '\u00A0';
const delivery = { kind: 'delivery', destination: { kind: 'place', place: 'Al fons' } } as const;

describe('«Com pagaràs?»', () => {
  it('is asked while a delivery is still to pay when they get it', () => {
    expect(asksHowToPay(order({ handover: delivery }))).toBe(true);
    expect(asksHowToPay(order({ handover: delivery, status: 'ready' }))).toBe(true);
    expect(asksHowToPay(order({ handover: delivery, hold: { at: '2026-12-27T20:00:00.000Z' } }))).toBe(true);
    expect(asksHowToPay(order())).toBe(false);
    expect(asksHowToPay(order({ handover: delivery, paymentChoice: 'payNow', status: 'awaitingPayment' }))).toBe(false);
    expect(asksHowToPay(order({ handover: delivery, status: 'handedOver' }))).toBe(false);
    const { money } = order();
    expect(asksHowToPay(order({ handover: delivery, money: { ...money, balanceCents: cents(0) } }))).toBe(false);
  });

  it('offers the card, the exact amount, and the notes that cover it', () => {
    expect(handoverPaymentChoices(cents(1350)).map(({ label }) => label)).toEqual([
      'Targeta',
      'Import just',
      `Amb 20${NBSP}€`,
      `Amb 50${NBSP}€`,
    ]);
    expect(handoverPaymentChoices(cents(12_000)).map(({ label }) => label)).toEqual(['Targeta', 'Import just']);
  });

  it('knows which one the order says, and none when the total moved since', () => {
    const choices = handoverPaymentChoices(cents(1350));
    expect(chosenKey(choices, undefined)).toBeUndefined();
    expect(chosenKey(choices, { method: 'card' })).toBe('card');
    expect(chosenKey(choices, { method: 'cash', cashCents: cents(1350) })).toBe('exact');
    expect(chosenKey(choices, { method: 'cash', cashCents: cents(2000) })).toBe('2000');
    expect(chosenKey(choices, { method: 'cash', cashCents: cents(1600) })).toBeUndefined();
  });

  it('says back what the member brings', () => {
    const owed = cents(1350);
    expect(handoverPaymentNote(undefined, owed)).toBe('');
    expect(handoverPaymentNote({ method: 'card' }, owed)).toBe('Portarem el datàfon.');
    expect(handoverPaymentNote({ method: 'cash', cashCents: owed }, owed)).toBe('Perfecte, sense canvi.');
    expect(handoverPaymentNote({ method: 'cash', cashCents: cents(2000) }, owed)).toBe(
      `Portarem 6,50${NBSP}€ de canvi.`,
    );
    expect(handoverPaymentNote({ method: 'cash' }, owed)).toBe('Portarem canvi.');
  });
});
