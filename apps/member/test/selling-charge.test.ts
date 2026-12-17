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
  tapTeardown,
  pieceLabel,
  quickNotes,
  type ChargeEvent,
  type ChargeState,
  type MethodContext,
} from '../src/features/selling/charge/charge-machine.ts';
import { applyGiveAway, applyPayment } from '../src/features/selling/charge/order-patch.ts';
import { stripeAppNote, stripeAppStoreUrls } from '../src/features/selling/charge/stripe-app.ts';
import { fakeId } from '../src/features/selling/fake/fake-menu.ts';
import { buildFakeOrder } from '../src/features/selling/fake/fake-orders.ts';
import { stripeAppFallback, tapAvailability, type TapStatus } from '../src/features/selling/tap-to-pay/context.ts';
import { describeTapError } from '../src/features/selling/tap-to-pay/tap-errors.ts';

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

  it('sets what the customer said they’d pay with, whatever was typed, and drops that note from the quick ones', () => {
    const state = run([
      { type: 'choose', method: 'cash' },
      { type: 'cashAdd', cents: cents(500) },
      { type: 'cashSaid', cents: cents(2000) },
    ]);
    if (state.screen.view !== 'cash') throw new Error('cash');
    expect(state.screen).toMatchObject({ tenderedCents: 2000, entry: '20' });
    expect(cashSummary(state.screen)).toMatchObject({ enough: true, changeCents: 1250 });
    expect(quickNotes(cents(2000))).toStrictEqual([500, 1000, 5000]);
    expect(quickNotes(cents(3000))).toStrictEqual([500, 1000, 2000, 5000]);
    expect(quickNotes(undefined)).toStrictEqual([500, 1000, 2000, 5000]);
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

  it('always leaves a way out of Tap to Pay, except while a read card is with the bank', () => {
    const paymentId = fakeId('payment', 2);
    const at = (events: readonly ChargeEvent[]) => run([{ type: 'choose', method: 'tapToPay' }, ...events]).screen;
    const preparing = at([]);
    const creating = at([{ type: 'tap', phase: 'creating' }]);
    const waiting = at([
      { type: 'tap', phase: 'creating' },
      { type: 'tap', phase: 'waiting', paymentId },
    ]);
    // Before a card is read, closing or another method drops the attempt without waiting on the SDK, which may never
    // have started collecting (it failed connecting): the sheet can always be closed.
    for (const screen of [preparing, creating, waiting]) {
      expect(isBusy(screen)).toBe(false);
      expect(tapTeardown(screen)).toBe('abandon');
    }
    expect(chargeReducer({ screen: waiting }, { type: 'back' }, { balanceCents: cents(750) }).screen).toStrictEqual({
      view: 'methods',
    });

    const processing = at([
      { type: 'tap', phase: 'creating' },
      { type: 'tap', phase: 'waiting', paymentId },
      { type: 'tap', phase: 'processing' },
    ]);
    expect(isBusy(processing)).toBe(true);
    expect(tapTeardown(processing)).toBe('wait');

    // The SDK failed before asking Stripe for the payment (1 Dec 2026): a line under the button, not a stuck sheet.
    const failed = run([
      { type: 'choose', method: 'tapToPay' },
      { type: 'tap', phase: 'creating' },
      { type: 'tap', phase: 'waiting', paymentId },
      { type: 'tap', phase: 'failed', message: "No s'ha pogut parlar amb el servidor." },
    ]);
    expect(failed.screen).toStrictEqual({
      view: 'methods',
      tap: { phase: 'failed', message: "No s'ha pogut parlar amb el servidor." },
    });
    expect(isBusy(failed.screen)).toBe(false);
    expect(tapTeardown(failed.screen)).toBe('none');

    const blocked = run([{ type: 'tapBlocked', message: 'Ara no es pot cobrar així' }]).screen;
    expect(tapTeardown(blocked)).toBe('none');
    expect(tapTeardown(INITIAL_CHARGE.screen)).toBe('none');
  });

  it('runs Tap to Pay from its button: the methods stay until Apple’s screen reads a card (5.6–5.8)', () => {
    const paymentId = fakeId('payment', 3);
    const balance = { balanceCents: cents(750) };
    const preparing = run([{ type: 'choose', method: 'tapToPay' }]);
    expect(preparing.screen).toStrictEqual({ view: 'methods', tap: { phase: 'preparing', amountCents: 750 } });
    const waiting = run([
      { type: 'choose', method: 'tapToPay' },
      { type: 'tap', phase: 'creating' },
      { type: 'tap', phase: 'waiting', paymentId },
    ]);
    expect(waiting.screen).toStrictEqual({
      view: 'methods',
      tap: { phase: 'waiting', amountCents: 750, paymentId },
    });
    // Pressed again while it's under way (the button spins, so it shouldn't be): «why not» doesn't replace it.
    expect(chargeReducer(waiting, { type: 'tapBlocked', message: 'Cal connexió' }, balance)).toBe(waiting);
    // The card read: the processing view, with the payment it's for.
    expect(chargeReducer(waiting, { type: 'tap', phase: 'processing' }, balance).screen).toStrictEqual({
      view: 'tapToPay',
      amountCents: 750,
      phase: 'processing',
      read: true,
      paymentId,
    });
    // Approved straight from Apple's screen: «Fet!».
    expect(
      chargeReducer(waiting, { type: 'paid', method: 'tapToPay', amountCents: cents(750) }, balance).screen,
    ).toMatchObject({ view: 'success', method: 'tapToPay', amountCents: 750, leftCents: 0 });
    // Cancelled on Apple's screen: the idle button again.
    expect(chargeReducer(waiting, { type: 'back' }, balance).screen).toStrictEqual({ view: 'methods' });
    // Another method while it gets ready: the attempt goes (the sheet drops it), the new view shows.
    expect(chargeReducer(preparing, { type: 'choose', method: 'cash' }, balance).screen).toMatchObject({
      view: 'cash',
    });
    // A step for an attempt that's gone does nothing.
    expect(run([{ type: 'tap', phase: 'processing' }]).screen).toStrictEqual({ view: 'methods' });
  });

  it('shows a decline or a timeout as the payment’s outcome, and any other failure under the button (5.9)', () => {
    const balance = { balanceCents: cents(750) };
    const waiting = run([
      { type: 'choose', method: 'tapToPay' },
      { type: 'tap', phase: 'creating' },
      { type: 'tap', phase: 'waiting' },
    ]);
    const timedOut = chargeReducer(
      waiting,
      { type: 'tap', phase: 'failed', message: "No s'ha llegit cap targeta a temps.", failure: 'timedOut' },
      balance,
    );
    expect(timedOut.screen).toStrictEqual({
      view: 'tapToPay',
      amountCents: 750,
      phase: 'failed',
      failure: 'timedOut',
      message: "No s'ha llegit cap targeta a temps.",
    });
    expect(isBusy(timedOut.screen)).toBe(false);
    expect(chargeReducer(timedOut, { type: 'back' }, balance).screen).toStrictEqual({ view: 'methods' });

    const failed = chargeReducer(
      waiting,
      { type: 'tap', phase: 'failed', message: 'El lector està ocupat. Espera un moment.' },
      balance,
    );
    expect(failed.screen).toStrictEqual({
      view: 'methods',
      tap: { phase: 'failed', message: 'El lector està ocupat. Espera un moment.' },
    });
    // Pressing the button again retries, from the start.
    expect(chargeReducer(failed, { type: 'choose', method: 'tapToPay' }, balance).screen).toStrictEqual({
      view: 'methods',
      tap: { phase: 'preparing', amountCents: 750 },
    });
  });

  it('sends a sale’s order for Stripe’s app, shows its number, and succeeds when the payment reaches it', () => {
    const placing = run([{ type: 'choose', method: 'stripeApp' }]);
    expect(placing.screen).toStrictEqual({
      view: 'stripeApp',
      amountCents: 750,
      startBalanceCents: 750,
      phase: 'placing',
    });
    expect(isBusy(placing.screen)).toBe(true);
    // A balance change while the order is on its way isn't the payment.
    expect(chargeReducer(placing, { type: 'balance' }, { balanceCents: cents(0) }).screen.view).toBe('stripeApp');

    const ready = run([{ type: 'choose', method: 'stripeApp' }, { type: 'stripeAppReady' }]);
    expect(ready.screen).toMatchObject({ view: 'stripeApp', phase: 'ready' });
    expect(isBusy(ready.screen)).toBe(false);
    expect(
      run([{ type: 'choose', method: 'stripeApp' }, { type: 'stripeAppReady' }, { balance: 750 }]).screen.view,
    ).toBe('stripeApp');
    const paid = run([{ type: 'choose', method: 'stripeApp' }, { type: 'stripeAppReady' }, { balance: 0 }]);
    expect(paid.screen).toMatchObject({ view: 'success', method: 'stripeApp', amountCents: 750, leftCents: 0 });
  });

  it('charges a part in Stripe’s app and leaves the rest', () => {
    const paid = run([
      { type: 'editPart' },
      { type: 'partKey', key: '5' },
      { type: 'partConfirm' },
      { type: 'choose', method: 'stripeApp' },
      { type: 'stripeAppReady' },
      { balance: 250 },
    ]);
    expect(paid.screen).toMatchObject({ view: 'success', method: 'stripeApp', amountCents: 500, leftCents: 250 });
    expect(paid.partCents).toBeUndefined();
  });

  it('says why Stripe’s app can’t start, then goes back to the methods', () => {
    const failed = run([
      { type: 'choose', method: 'stripeApp' },
      { type: 'stripeAppFailed', message: 'Ja no queda Nestea' },
    ]);
    expect(failed.screen).toMatchObject({ view: 'stripeApp', phase: 'failed', message: 'Ja no queda Nestea' });
    expect(isBusy(failed.screen)).toBe(false);
    expect(chargeReducer(failed, { type: 'back' }, { balanceCents: cents(750) }).screen).toStrictEqual({
      view: 'methods',
    });
    const again = chargeReducer(
      chargeReducer(failed, { type: 'back' }, { balanceCents: cents(750) }),
      { type: 'choose', method: 'stripeApp' },
      { balanceCents: cents(750) },
    );
    expect(chargeReducer(again, { type: 'stripeAppReady' }, { balanceCents: cents(750) }).screen).toStrictEqual({
      view: 'stripeApp',
      amountCents: 750,
      startBalanceCents: 750,
      phase: 'ready',
    });
    // Its events change nothing elsewhere.
    expect(run([{ type: 'stripeAppReady' }, { type: 'stripeAppFailed', message: 'x' }])).toStrictEqual(INITIAL_CHARGE);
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
    stripeApp: 'available',
  };

  it('lists them in the spec’s order, Tap to Pay only when available', () => {
    expect(methodStates(base).map((state) => [state.method, state.shown, state.enabled])).toStrictEqual([
      ['tapToPay', true, true],
      ['stripeApp', false, false],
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
    // Apple's review guide 5.3: the Tap to Pay button is never greyed out; pressing it says why it can't charge.
    expect(offline.find((state) => state.method === 'tapToPay')).toMatchObject({
      enabled: true,
      hint: 'Cal connexió',
      blocked: 'Cal connexió',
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

  it('offers Stripe’s app in Tap to Pay’s place when Tap to Pay can’t be used here', () => {
    const hidden: MethodContext = { ...base, tapToPay: { kind: 'hidden' } };
    const stripeApp = (context: MethodContext) => methodStates(context).find((state) => state.method === 'stripeApp');
    expect(methodStates(hidden).map((state) => [state.method, state.shown, state.enabled])).toStrictEqual([
      ['tapToPay', false, false],
      ['stripeApp', true, true],
      ['cash', true, true],
      ['externalTerminal', true, true],
      ['payLink', true, true],
      ['giveAway', true, true],
    ]);
    // Not where Tap to Pay works or only waits, not off this phone, not without cards at the event.
    expect(stripeApp({ ...base, tapToPay: { kind: 'warming' } })?.shown).toBe(false);
    expect(stripeApp({ ...base, tapToPay: { kind: 'blocked', hint: 'x' } })?.shown).toBe(false);
    expect(stripeApp({ ...hidden, stripeApp: 'absent' })?.shown).toBe(false);
    expect(stripeApp({ ...hidden, cards: false })?.shown).toBe(false);
    // Shown but waiting, with why.
    expect(stripeApp({ ...hidden, online: false })).toMatchObject({ enabled: false, hint: 'Cal connexió' });
    expect(stripeApp({ ...hidden, amountCents: cents(40), balanceCents: cents(40) })).toMatchObject({
      enabled: false,
      hint: 'Mínim 0,50\u00a0€',
    });
    expect(stripeApp({ ...hidden, orderPending: true })).toMatchObject({
      enabled: false,
      hint: 'Enviant la comanda…',
    });
    expect(stripeApp({ ...hidden, stripeApp: 'noNumber' })).toMatchObject({
      enabled: false,
      hint: 'Una venda al moment no té número',
    });
    expect(stripeApp({ ...hidden, amountCents: cents(0), balanceCents: cents(0) })).toMatchObject({
      shown: true,
      enabled: false,
    });
    expect(stripeApp({ ...hidden, allowed: ['cash', 'tapToPay'] })?.shown).toBe(false);
  });
});

describe('Stripe’s own Terminal app', () => {
  const unsupported = describeTapError('TAP_TO_PAY_DEVICE_TAMPERED');

  it('takes over wherever Tap to Pay is hidden, if the API would hear of the payment', () => {
    const statuses: readonly [TapStatus, boolean][] = [
      [{ kind: 'off' }, true],
      [{ kind: 'disabled', reason: 'notApproved' }, true],
      [{ kind: 'disabled', reason: 'appTooOld' }, true],
      [{ kind: 'disabled', reason: 'noLocation' }, false],
      [{ kind: 'disabled', reason: 'switchedOff' }, false],
      [{ kind: 'unsupported', info: unsupported }, true],
      [{ kind: 'failed', info: unsupported }, true],
      [{ kind: 'failed', info: describeTapError('CARD_READ_TIMED_OUT') }, false],
      [{ kind: 'idle' }, false],
      [{ kind: 'connecting' }, false],
      [{ kind: 'ready' }, false],
      [
        {
          kind: 'needsTerms',
          canAccept: false,
          info: describeTapError('X', { readerErrorName: 'tapToPayReaderTOSNotYetAccepted' }),
        },
        false,
      ],
    ];
    expect(statuses.map(([status]) => stripeAppFallback(status))).toStrictEqual(statuses.map(([, offered]) => offered));
    // Only ever where Tap to Pay itself isn't shown.
    expect(
      statuses
        .filter(([status]) => stripeAppFallback(status))
        .every(([status]) => tapAvailability(status).kind === 'hidden'),
    ).toBe(true);
  });

  it('opens the store page, the store app’s scheme first', () => {
    expect(stripeAppStoreUrls('ios')).toStrictEqual([
      'itms-apps://apps.apple.com/app/id6785687390',
      'https://apps.apple.com/app/id6785687390',
    ]);
    expect(stripeAppStoreUrls('android')).toStrictEqual([
      'market://details?id=com.stripe.standalonepos.android',
      'https://play.google.com/store/apps/details?id=com.stripe.standalonepos.android',
    ]);
  });

  it('puts the order number alone in the note, the first whole number the API reads', () => {
    expect(stripeAppNote(42)).toBe('42');
    expect(stripeAppNote(7)).toBe('7');
    expect(stripeAppNote(100)).toBe('100');
    expect(stripeAppNote(undefined)).toBeUndefined();
    expect(stripeAppNote(0)).toBeUndefined();
    expect(stripeAppNote(4.5)).toBeUndefined();
    // The API's rule (apps/api › noteOrderNumber): the first run of up to 4 digits.
    const note = stripeAppNote(46) ?? '';
    expect(/\d{1,4}/u.exec(note)?.[0]).toBe('46');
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
