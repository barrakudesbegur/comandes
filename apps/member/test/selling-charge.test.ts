import { describe, expect, it } from 'vitest';

import { cents, type Cents } from '@comandes/domain';

import type { Order } from '../src/api/types.ts';
import {
  cashSummary,
  chargeAmount,
  chargeReducer,
  INITIAL_CHARGE,
  isBusy,
  methodStates,
  pieceLabel,
  type ChargeEvent,
  type ChargeState,
  type MethodContext,
} from '../src/features/selling/charge/charge-machine.ts';
import { applyGiveAway, applyPayment } from '../src/features/selling/charge/order-patch.ts';
import { fakeId } from '../src/features/selling/fake/fake-menu.ts';
import { buildFakeOrder } from '../src/features/selling/fake/fake-orders.ts';

/** Runs events through the machine, each with the balance as it is then. */
function run(events: readonly (ChargeEvent | { readonly balance: number })[], start = 750): ChargeState {
  let balance: Cents = cents(start);
  let state = INITIAL_CHARGE;
  for (const event of events) {
    if ('balance' in event) {
      balance = cents(event.balance);
      state = chargeReducer(state, { type: 'balance' }, { balanceCents: balance });
    } else {
      state = chargeReducer(state, event, { balanceCents: balance });
    }
  }
  return state;
}

describe('the charge sheet', () => {
  it('takes cash: quick notes add up, the change and its pieces show, then success', () => {
    const state = run([
      { type: 'choose', method: 'cash' },
      { type: 'cashAdd', cents: cents(1000) },
      { type: 'cashAdd', cents: cents(500) },
    ]);
    if (state.screen.view !== 'cash') throw new Error('cash');
    expect(state.screen).toMatchObject({ amountCents: 750, tenderedCents: 1500, entry: '15' });
    const summary = cashSummary(state.screen);
    expect(summary).toMatchObject({ enough: true, changeCents: 750 });
    expect(summary.pieces.map(pieceLabel)).toStrictEqual(['1 × 5,00\u00a0€', '1 × 2,00\u00a0€', '1 × 0,50\u00a0€']);

    const done = chargeReducer(
      state,
      { type: 'paid', method: 'cash', amountCents: cents(750), changeCents: cents(750), pieces: summary.pieces },
      { balanceCents: cents(750) },
    );
    expect(done.screen).toMatchObject({ view: 'success', method: 'cash', leftCents: 0, changeCents: 750 });
  });

  it('types what was given on the keypad, and says what is missing', () => {
    const state = run([
      { type: 'choose', method: 'cash' },
      { type: 'cashKey', key: '5' },
      { type: 'cashKey', key: ',' },
      { type: 'cashKey', key: '5' },
    ]);
    if (state.screen.view !== 'cash') throw new Error('cash');
    expect(state.screen.tenderedCents).toBe(550);
    expect(cashSummary(state.screen)).toMatchObject({ enough: false, missingCents: 200 });
    const exact = chargeReducer(state, { type: 'cashExact' }, { balanceCents: cents(750) });
    if (exact.screen.view !== 'cash') throw new Error('cash');
    expect(cashSummary(exact.screen)).toMatchObject({ enough: true, changeCents: 0, pieces: [] });
    const cleared = chargeReducer(exact, { type: 'cashClear' }, { balanceCents: cents(750) });
    expect(cleared.screen).toMatchObject({ tenderedCents: 0, entry: '' });
  });

  it('splits: a part is charged, the rest stays shown, then the rest is charged', () => {
    const part = run([{ type: 'editPart' }, { type: 'partKey', key: '5' }, { type: 'partConfirm' }]);
    expect(part.partCents).toBe(500);
    expect(chargeAmount(part, { balanceCents: cents(750) })).toBe(500);

    const paid = chargeReducer(
      chargeReducer(part, { type: 'choose', method: 'externalTerminal' }, { balanceCents: cents(750) }),
      { type: 'paid', method: 'externalTerminal', amountCents: cents(500) },
      { balanceCents: cents(750) },
    );
    expect(paid.screen).toMatchObject({ view: 'success', amountCents: 500, leftCents: 250 });
    expect(paid.partCents).toBeUndefined();

    const rest = chargeReducer(paid, { type: 'chargeRest' }, { balanceCents: cents(250) });
    expect(rest.screen).toStrictEqual({ view: 'methods' });
    expect(chargeAmount(rest, { balanceCents: cents(250) })).toBe(250);
  });

  it('refuses a part above the balance and treats the whole balance as no part', () => {
    const tooMuch = run([{ type: 'editPart' }, { type: 'partKey', key: '9' }, { type: 'partConfirm' }]);
    expect(tooMuch.screen.view).toBe('part');
    const whole = run([
      { type: 'editPart' },
      { type: 'partKey', key: '7' },
      { type: 'partKey', key: ',' },
      { type: 'partKey', key: '5' },
      { type: 'partConfirm' },
    ]);
    expect(whole).toStrictEqual({ screen: { view: 'methods' } });
  });

  it('a part never charges more than what is left after another payment', () => {
    const part = run([{ type: 'editPart' }, { type: 'partKey', key: '5' }, { type: 'partConfirm' }]);
    expect(chargeAmount(part, { balanceCents: cents(300) })).toBe(300);
  });

  it('shows the QR until the balance drops, then succeeds with what was paid', () => {
    const showing = run([
      { type: 'choose', method: 'payLink' },
      { type: 'qrIssued', url: 'https://comandes.example/pay/x', expiresAt: '2026-12-27T21:00:00.000Z' },
    ]);
    expect(showing.screen).toMatchObject({ view: 'qr', phase: 'showing', startBalanceCents: 750 });
    expect(isBusy(showing.screen)).toBe(true);
    const unchanged = run([
      { type: 'choose', method: 'payLink' },
      { type: 'qrIssued', url: 'https://comandes.example/pay/x', expiresAt: '2026-12-27T21:00:00.000Z' },
      { balance: 750 },
    ]);
    expect(unchanged.screen.view).toBe('qr');
    const paid = run([
      { type: 'choose', method: 'payLink' },
      { type: 'qrIssued', url: 'https://comandes.example/pay/x', expiresAt: '2026-12-27T21:00:00.000Z' },
      { balance: 0 },
    ]);
    expect(paid.screen).toMatchObject({ view: 'success', method: 'payLink', amountCents: 750, leftCents: 0 });
  });

  it('walks Tap to Pay through honest phases and keeps the sheet while the card is processed', () => {
    const paymentId = fakeId('payment', 1);
    const processing = run([
      { type: 'choose', method: 'tapToPay' },
      { type: 'tap', phase: 'creating' },
      { type: 'tap', phase: 'waiting', paymentId },
      { type: 'tap', phase: 'processing' },
    ]);
    expect(processing.screen).toMatchObject({ view: 'tapToPay', phase: 'processing', paymentId });
    expect(isBusy(processing.screen)).toBe(true);
    expect(chargeReducer(processing, { type: 'back' }, { balanceCents: cents(750) })).toBe(processing);

    const failed = chargeReducer(
      processing,
      { type: 'tap', phase: 'failed', message: 'Targeta rebutjada' },
      { balanceCents: cents(750) },
    );
    expect(failed.screen).toMatchObject({ phase: 'failed', message: 'Targeta rebutjada', paymentId });
    expect(isBusy(failed.screen)).toBe(false);
    expect(chargeReducer(failed, { type: 'back' }, { balanceCents: cents(750) }).screen).toStrictEqual({
      view: 'methods',
    });
  });

  it('gives away to whoever «A qui?» names, and nothing is left', () => {
    const state = run([
      { type: 'choose', method: 'giveAway' },
      { type: 'giveAwayTo', to: 'other' },
      { type: 'giveAwayNote', note: 'Aniversari' },
    ]);
    expect(state.screen).toMatchObject({ view: 'giveAway', to: 'other', note: 'Aniversari' });
    const done = chargeReducer(
      state,
      { type: 'paid', method: 'giveAway', amountCents: cents(750), reason: 'other', givenTo: 'Aniversari' },
      { balanceCents: cents(750) },
    );
    expect(done.screen).toMatchObject({ view: 'success', method: 'giveAway', leftCents: 0, givenTo: 'Aniversari' });
    // «A qui?» events outside it change nothing.
    expect(run([{ type: 'giveAwayTo', to: 'customer' }]).screen).toStrictEqual({ view: 'methods' });
  });

  it('ignores events that don’t belong to the view', () => {
    const state = run([
      { type: 'cashAdd', cents: cents(500) },
      { type: 'qrIssued', url: 'x', expiresAt: 'y' },
      { type: 'back' },
    ]);
    expect(state).toStrictEqual(INITIAL_CHARGE);
  });
});

describe('which methods can be used', () => {
  const base: MethodContext = {
    amountCents: cents(750),
    balanceCents: cents(750),
    paidCents: cents(0),
    online: true,
    cards: true,
    tapToPay: { kind: 'ready' },
    orderPending: false,
  };

  it('lists them in the spec’s order, Tap to Pay only when available', () => {
    expect(methodStates(base).map((state) => [state.method, state.shown, state.enabled])).toStrictEqual([
      ['tapToPay', true, true],
      ['cash', true, true],
      ['externalTerminal', true, true],
      ['payLink', true, true],
      ['giveAway', true, true],
    ]);
    expect(methodStates({ ...base, tapToPay: { kind: 'hidden' } })[0]?.shown).toBe(false);
    expect(
      methodStates({ ...base, allowed: ['cash'] })
        .filter((state) => state.shown)
        .map((state) => state.method),
    ).toStrictEqual(['cash']);
  });

  it('keeps cash and the datàfon offline, and says why cards wait', () => {
    const offline = methodStates({ ...base, online: false });
    expect(offline.find((state) => state.method === 'cash')?.enabled).toBe(true);
    expect(offline.find((state) => state.method === 'externalTerminal')?.enabled).toBe(true);
    expect(offline.find((state) => state.method === 'payLink')).toMatchObject({ enabled: false, hint: 'Cal connexió' });
    expect(offline.find((state) => state.method === 'tapToPay')).toMatchObject({
      enabled: false,
      hint: 'Cal connexió',
    });
  });

  it('needs Stripe’s €0.50 minimum for cards, and no payment yet for a give-away', () => {
    const small = methodStates({ ...base, amountCents: cents(40), balanceCents: cents(40) });
    expect(small.find((state) => state.method === 'payLink')).toMatchObject({
      enabled: false,
      hint: 'Mínim 0,50\u00a0€',
    });
    const partly = methodStates({ ...base, paidCents: cents(200), balanceCents: cents(550), amountCents: cents(550) });
    expect(partly.find((state) => state.method === 'giveAway')).toMatchObject({
      enabled: false,
      hint: 'Ja hi ha un pagament',
    });
    const part = methodStates({ ...base, amountCents: cents(500) });
    expect(part.find((state) => state.method === 'giveAway')?.enabled).toBe(false);
    const noCards = methodStates({ ...base, cards: false });
    expect(noCards[0]?.shown).toBe(false);
    expect(noCards.find((state) => state.method === 'payLink')?.enabled).toBe(false);
  });
});

describe('optimistic order patches', () => {
  function order(): Order {
    return buildFakeOrder({ totalCents: cents(750) });
  }

  it('adds a payment to what was paid, and settles the order at the balance', () => {
    const partly = applyPayment(order(), cents(500));
    expect(partly).toMatchObject({ paymentState: 'partlyPaid', money: { paidCents: 500, balanceCents: 250 } });
    expect(applyPayment(partly, cents(250))).toMatchObject({ paymentState: 'paid', money: { balanceCents: 0 } });
  });

  it('gives every chargeable line away, so nothing is due', () => {
    const given = applyGiveAway(order(), {
      reason: 'member',
      memberId: fakeId('member', 1),
      at: '2026-12-27T21:00:00.000Z',
    });
    expect(given).toMatchObject({
      paymentState: 'nothingDue',
      money: { dueCents: 0, balanceCents: 0, giveAwayCents: 750 },
    });
    expect(given.lines.every((line) => line.giveAway?.reason === 'member')).toBe(true);
  });
});
