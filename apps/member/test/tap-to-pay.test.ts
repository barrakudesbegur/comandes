import { describe, expect, it } from 'vitest';

import { cents, type Cents } from '@comandes/domain';

import type { Order } from '../src/api/types.ts';
import { orders, LAIA } from '../src/features/orders/dev/fixtures.ts';
import type { CartLine } from '../src/features/selling/cart/cart.ts';
import {
  chargeReducer,
  INITIAL_CHARGE,
  methodStates,
  type ChargeState,
  type MethodContext,
} from '../src/features/selling/charge/charge-machine.ts';
import { buildFakeOrder } from '../src/features/selling/fake/fake-orders.ts';
import { s as selling } from '../src/features/selling/strings.ts';
import {
  progressPercent,
  stripeAppFallback,
  tapAvailability,
  tapOffered,
  type TapStatus,
} from '../src/features/selling/tap-to-pay/context.ts';
import { HERO_ASSETS, heroButton, heroLayout } from '../src/features/selling/tap-to-pay/hero.ts';
import {
  introMode,
  LocationStatus,
  nextStep,
  permissionsToAsk,
  setupPlan,
} from '../src/features/selling/tap-to-pay/intro.ts';
import {
  iosOlderThan,
  iphoneCanTapToPay,
  TAP_TO_PAY_IPHONE,
  TAP_TO_PAY_SHORT,
  tapToPayName,
} from '../src/features/selling/tap-to-pay/naming.ts';
import {
  cardBrand,
  receiptDate,
  receiptLinesFromOrder,
  receiptLinesFromSale,
  receiptText,
  RECEIPT_MERCHANT,
  type Receipt,
} from '../src/features/selling/tap-to-pay/receipt.ts';
import { describeTapError, tapFailure } from '../src/features/selling/tap-to-pay/tap-errors.ts';
import { asksForPushAtSignIn } from '../src/platform/push-ask.ts';

/** Apple's "Tap to Pay on iPhone App Requirements and Review" guide (v1.8): docs/ops/tap-to-pay-iphone-review.md. */

describe('what it is called and where it is offered', () => {
  it('uses Apple’s long name for Spain on iPhone (Case-ID 23842431), never shortened, and «Tap to Pay» on Android', () => {
    expect(tapToPayName('ios')).toBe('Tap to Pay en iPhone');
    expect(tapToPayName('android')).toBe('Tap to Pay');
    expect(TAP_TO_PAY_IPHONE).not.toBe(TAP_TO_PAY_SHORT);
  });

  it('names the button as it reads in the iPhone how-to, and keeps Apple’s toolkit copy as Apple wrote it', () => {
    expect(selling.tapSettings.stepsIphone[0]).toContain(`«${TAP_TO_PAY_IPHONE}»`);
    expect(selling.intro.headline).toBe('Tap to Pay a l’iPhone');
    expect(selling.intro.noticeTitle).toBe('Accepta pagaments en persona amb Tap to Pay a l’iPhone.');
  });

  it('offers Tap to Pay on iPhone only from the iPhone XS on (1.1)', () => {
    expect(iphoneCanTapToPay('iPhone11,2')).toBe(true); // XS
    expect(iphoneCanTapToPay('iPhone11,8')).toBe(true); // XR
    expect(iphoneCanTapToPay('iPhone17,1')).toBe(true);
    expect(iphoneCanTapToPay('iPhone10,6')).toBe(false); // X
    expect(iphoneCanTapToPay('iPad13,1')).toBe(false);
    expect(iphoneCanTapToPay('arm64')).toBeUndefined(); // a simulator: Stripe's check decides
    expect(iphoneCanTapToPay(null)).toBeUndefined();
  });

  it('compares iOS versions by their numbers', () => {
    expect(iosOlderThan('17.5.1', '17.6')).toBe(true);
    expect(iosOlderThan('16.4', '17.6')).toBe(true);
    expect(iosOlderThan('17.6', '17.6')).toBe(false);
    expect(iosOlderThan('18.0', '17.6')).toBe(false);
    expect(iosOlderThan('26.1', '17.6')).toBe(false);
    expect(iosOlderThan(undefined, '17.6')).toBe(false);
    expect(iosOlderThan('beta', '17.6')).toBe(false);
  });
});

describe('what an error means', () => {
  it('asks to update iOS when it is too old (1.4), from the iOS error number or Apple’s error name', () => {
    expect(describeTapError('UNSUPPORTED_OPERATION', { nativeCode: '2910', iosVersion: '17.5' })).toMatchObject({
      kind: 'update',
      message: "Actualitza l'iOS per cobrar amb Tap to Pay en iPhone.",
    });
    expect(
      describeTapError('UNEXPECTED_SDK_ERROR', {
        readerErrorName: 'PaymentCardReaderError.osVersionNotSupported',
        iosVersion: '16.7',
      }).kind,
    ).toBe('update');
    // The bare error number on an iOS that should work means the phone can't.
    expect(describeTapError('UNSUPPORTED_OPERATION', { nativeCode: '2910', iosVersion: '26.1' }).kind).toBe(
      'unsupported',
    );
  });

  it('trusts Apple’s own «iOS too old» error on any iOS version, as Apple raises the minimum (1.4)', () => {
    expect(
      describeTapError('UNSUPPORTED_OPERATION', {
        nativeCode: '2910',
        readerErrorName: 'PaymentCardReaderError.osVersionNotSupported',
        iosVersion: '18.6.2',
      }),
    ).toMatchObject({ kind: 'update', message: "Actualitza l'iOS per cobrar amb Tap to Pay en iPhone." });
  });

  it('tells Apple’s terms from a reader that failed to prepare, though the SDK gives both one code', () => {
    expect(describeTapError('READER_SOFTWARE_UPDATE_FAILED', { nativeCode: '3930' }).kind).toBe('terms');
    expect(describeTapError('READER_SOFTWARE_UPDATE_FAILED', { nativeCode: '2960' }).message).toContain('iCloud');
    expect(describeTapError('READER_SOFTWARE_UPDATE_FAILED', { nativeCode: '3910' }).kind).toBe('transient');
    expect(describeTapError('READER_SOFTWARE_UPDATE_FAILED', { readerErrorName: 'accountNotLinked' }).kind).toBe(
      'terms',
    );
    expect(describeTapError('CANCELED', { nativeCode: '2970' }).kind).toBe('cancelled');
  });

  it('names what the member can fix on an iPhone', () => {
    expect(describeTapError('UNSUPPORTED_OPERATION', { nativeCode: '2920' })).toMatchObject({ kind: 'setup' });
    expect(describeTapError('UNSUPPORTED_OPERATION', { nativeCode: '2930' }).message).toContain('trucada');
    expect(describeTapError('UNSUPPORTED_READER_VERSION', { nativeCode: '3920' }).kind).toBe('unsupported');
  });

  it('says how a payment ended: declined, timed out, or failed (5.9)', () => {
    expect(tapFailure(describeTapError('DECLINED_BY_STRIPE_API'))).toBe('declined');
    expect(tapFailure(describeTapError('CARD_READ_TIMED_OUT'))).toBe('timedOut');
    expect(tapFailure(describeTapError('REQUEST_TIMED_OUT'))).toBe('timedOut');
    expect(tapFailure(describeTapError('STRIPE_API_CONNECTION_ERROR'))).toBe('failed');
  });

  it('never shortens the name in what it tells the member', () => {
    const codes = [
      'UNSUPPORTED_OPERATION',
      'LOCATION_SERVICES_DISABLED',
      'FEATURE_NOT_ENABLED_ON_ACCOUNT',
      'TAP_TO_PAY_LIBRARY_NOT_INCLUDED',
      'X',
    ];
    for (const code of codes) expect(describeTapError(code, { nativeCode: '0' }).message).not.toMatch(/Tap to Pay\.$/u);
  });
});

describe('the checkout button (5.1–5.3)', () => {
  const name = TAP_TO_PAY_IPHONE;
  const terms = describeTapError('X', { nativeCode: '3930' });

  it('stays for every member until it’s enabled: an admin’s tap opens Apple’s terms, anyone else is told to ask', () => {
    expect(tapAvailability({ kind: 'needsTerms', canAccept: true, info: terms }, name)).toMatchObject({
      kind: 'warming',
    });
    expect(tapAvailability({ kind: 'needsTerms', canAccept: false, info: terms }, name)).toStrictEqual({
      kind: 'blocked',
      hint: 'Demana a un administrador que activi Tap to Pay en iPhone.',
    });
  });

  it('stays with an iOS to update, and says so when pressed', () => {
    const update = describeTapError('UNSUPPORTED_OPERATION', { nativeCode: '2910', iosVersion: '17.0' });
    expect(tapAvailability({ kind: 'failed', info: update }, name)).toMatchObject({ kind: 'blocked' });
    expect(stripeAppFallback({ kind: 'failed', info: update })).toBe(false);
  });

  it('hides it only where it can never work', () => {
    const cant = describeTapError('TAP_TO_PAY_UNSUPPORTED_DEVICE');
    expect(tapAvailability({ kind: 'unsupported', info: cant }).kind).toBe('hidden');
    expect(tapAvailability({ kind: 'off' }).kind).toBe('hidden');
    expect(tapOffered({ kind: 'unsupported', info: cant })).toBe(false);
    expect(tapOffered({ kind: 'needsTerms', canAccept: false, info: terms })).toBe(true);
  });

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
  const tapButton = (context: MethodContext) => methodStates(context).find((state) => state.method === 'tapToPay');

  it('is first and never greyed out; a reason it can’t charge now shows when pressed', () => {
    expect(methodStates(base)[0]).toStrictEqual({ method: 'tapToPay', shown: true, enabled: true });
    const cases: readonly MethodContext[] = [
      { ...base, online: false },
      { ...base, amountCents: cents(40), balanceCents: cents(40) },
      { ...base, amountCents: cents(0), balanceCents: cents(0) },
      { ...base, tapToPay: { kind: 'blocked', hint: 'Demana-ho' } },
    ];
    for (const context of cases) {
      const state = tapButton(context);
      expect(state).toMatchObject({ shown: true, enabled: true });
      expect(state?.blocked).toBeDefined();
      expect(state?.hint).toBe(state?.blocked);
    }
    expect(tapButton({ ...base, tapToPay: { kind: 'warming', hint: 'Cal acceptar' } })).toStrictEqual({
      method: 'tapToPay',
      shown: true,
      enabled: true,
      hint: 'Cal acceptar',
    });
    // Apple 3.9.1: "isn't ready yet" in typical use too, not only at first setup.
    expect(tapButton({ ...base, tapToPay: { kind: 'warming' } })?.hint).toBe('Encara no està a punt');
  });
});

describe('the Tap to Pay view', () => {
  const balance = { balanceCents: cents(750) };
  const step = (state: ChargeState, ...events: Parameters<typeof chargeReducer>[1][]): ChargeState =>
    events.reduce((current, event) => chargeReducer(current, event, balance), state);

  it('says why it can’t charge under the button when it’s pressed, the methods still there (5.3)', () => {
    const blocked = step(INITIAL_CHARGE, { type: 'tapBlocked', message: 'Cal connexió' });
    expect(blocked.screen).toStrictEqual({ view: 'methods', tap: { phase: 'blocked', message: 'Cal connexió' } });
    expect(step(blocked, { type: 'back' }).screen).toStrictEqual({ view: 'methods' });
    // Another method straight from there.
    expect(step(blocked, { type: 'choose', method: 'cash' }).screen).toMatchObject({ view: 'cash' });
  });

  it('knows the card was read once it’s processing, and how it ended (5.8, 5.9)', () => {
    const declined = step(
      INITIAL_CHARGE,
      { type: 'choose', method: 'tapToPay' },
      { type: 'tap', phase: 'waiting' },
      { type: 'tap', phase: 'processing' },
      { type: 'tap', phase: 'failed', message: 'Targeta rebutjada', failure: 'declined' },
    );
    expect(declined.screen).toMatchObject({ phase: 'failed', read: true, failure: 'declined' });
    // A failure before a card was read isn't an outcome: it goes under the button.
    const failed = step(
      INITIAL_CHARGE,
      { type: 'choose', method: 'tapToPay' },
      { type: 'tap', phase: 'failed', message: 'Sense connexió. Torna-ho a provar.' },
    );
    expect(failed.screen).toStrictEqual({
      view: 'methods',
      tap: { phase: 'failed', message: 'Sense connexió. Torna-ho a provar.' },
    });
  });

  it('shows the setup progress as a whole percentage (3.9.1)', () => {
    expect(progressPercent({ kind: 'connecting', progress: 0.456 })).toBe(46);
    expect(progressPercent({ kind: 'connecting', progress: 1.2 })).toBe(100);
    expect(progressPercent({ kind: 'connecting' })).toBeUndefined();
    expect(progressPercent({ kind: 'ready' })).toBeUndefined();
  });
});

describe('the announcement (3.3, 4.2)', () => {
  const terms: TapStatus = {
    kind: 'needsTerms',
    canAccept: true,
    info: describeTapError('X', { nativeCode: '3930' }),
  };

  it('shows an admin once while the terms wait, and once more when it can be used', () => {
    expect(introMode(terms, undefined, true)).toBe('terms');
    expect(introMode(terms, 'terms', true)).toBeUndefined();
    expect(introMode({ kind: 'ready' }, 'terms', true)).toBe('ready');
    expect(introMode({ kind: 'ready' }, undefined, true)).toBe('ready');
    expect(introMode({ kind: 'connecting', progress: 0.2 }, undefined, true)).toBe('ready');
    expect(introMode({ kind: 'ready' }, 'ready', true)).toBeUndefined();
  });

  it('isn’t shown to anyone else while the terms wait, only once it can be used', () => {
    expect(introMode({ ...terms, canAccept: false }, undefined, true)).toBeUndefined();
    expect(introMode({ kind: 'ready' }, undefined, true)).toBe('ready');
  });

  it('waits while it only connects, and never shows off an iPhone or where it can’t work', () => {
    expect(introMode({ kind: 'connecting' }, undefined, true)).toBeUndefined();
    expect(introMode({ kind: 'idle' }, undefined, true)).toBeUndefined();
    expect(introMode({ kind: 'off' }, undefined, true)).toBeUndefined();
    expect(introMode({ kind: 'ready' }, undefined, false)).toBeUndefined();
  });
});

describe('the system permissions the setup asks for (Apple: explained first, well before checkout)', () => {
  it('explains and asks only what iOS would still ask', () => {
    expect(permissionsToAsk('undetermined', true)).toStrictEqual(['location', 'notifications']);
    expect(permissionsToAsk('undetermined', false)).toStrictEqual(['location']);
    expect(permissionsToAsk('granted', true)).toStrictEqual(['notifications']);
  });

  it('shows the location pre-alert at a payment only while iOS would still ask (the setup was skipped)', () => {
    expect(permissionsToAsk('undetermined', false).includes('location')).toBe(true);
    expect(permissionsToAsk('granted', false).includes('location')).toBe(false);
    expect(permissionsToAsk('denied', false).includes('location')).toBe(false);
    expect(permissionsToAsk(undefined, false).includes('location')).toBe(false);
  });

  it('asks nothing once answered, either way, or where the app doesn’t ask for location', () => {
    expect(permissionsToAsk('granted', false)).toStrictEqual([]);
    expect(permissionsToAsk('denied', false)).toStrictEqual([]);
    expect(permissionsToAsk(undefined, false)).toStrictEqual([]);
  });

  it('reads the module’s answer through a schema, so an odd one is no question to explain', () => {
    expect(LocationStatus.catch('denied').parse('undetermined')).toBe('undetermined');
    expect(LocationStatus.catch('denied').parse('authorizedWhenInUse')).toBe('denied');
    expect(permissionsToAsk(LocationStatus.catch('denied').parse(3), false)).toStrictEqual([]);
  });
});

describe('the setup wizard’s steps', () => {
  it('goes Hero, the questions iOS would still ask, Apple’s terms for an admin, then done', () => {
    expect(
      setupPlan({ hero: true, asks: ['location', 'notifications'], terms: true, ourEducation: false }),
    ).toStrictEqual(['hero', 'location', 'notifications', 'terms', 'done']);
    expect(setupPlan({ hero: true, asks: [], terms: false, ourEducation: false })).toStrictEqual(['hero', 'done']);
  });

  it('starts past the Hero from the profile, and has our steps where Apple’s education can’t show', () => {
    expect(setupPlan({ hero: false, asks: ['notifications'], terms: true, ourEducation: true })).toStrictEqual([
      'notifications',
      'terms',
      'education',
      'done',
    ]);
  });

  it('always ends on done', () => {
    const plan = setupPlan({ hero: true, asks: ['location'], terms: false, ourEducation: false });
    expect(nextStep(plan, 'hero')).toBe('location');
    expect(nextStep(plan, 'location')).toBe('done');
    expect(nextStep(plan, 'done')).toBe('done');
    expect(nextStep(plan, 'terms')).toBe('done');
  });
});

describe('Apple’s Hero tile (3.2, 6.2)', () => {
  it('fits the tall crop on a phone, unaltered, and covers its placeholder pill exactly', () => {
    // An iPhone SE: 375 × 667, minus the status bar and the close row.
    const layout = heroLayout(375, 595);
    expect(layout.asset).toBe('tall');
    expect(layout.file).toBe('hero-9x16.jpg');
    expect(layout.height).toBeCloseTo(595);
    expect(layout.width).toBeCloseTo(595 * (9 / 16));
    expect(layout.width / layout.height).toBeCloseTo(HERO_ASSETS.tall.aspect);
    expect(layout.cta.left).toBeCloseTo(0.0995 * layout.width);
    expect(layout.cta.top).toBeCloseTo(0.8195 * layout.height);
    expect(layout.cta.width).toBeCloseTo(0.2676 * layout.width);
    expect(layout.cta.height).toBeCloseTo(0.0576 * layout.height);
  });

  it('keeps the button at least 44 pt to tap, and its outline at least a point', () => {
    const layout = heroLayout(375, 595);
    expect(layout.cta.height + 2 * layout.slop).toBeCloseTo(44);
    expect(layout.outline).toBe(1);
    const big = heroLayout(1290, 2400);
    expect(big.slop).toBe(0);
    expect(big.outline).toBeCloseTo(1290 * (4 / 2160));
  });

  it('takes the square crop in a wide box, fitted to its height', () => {
    const layout = heroLayout(900, 700);
    expect(layout).toMatchObject({ asset: 'square', file: 'hero-1x1.jpg', width: 700, height: 700 });
    expect(layout.cta.top).toBeCloseTo(0.769 * 700);
  });

  const button = { height: 64, margin: 20, maxWidth: 520 };

  it('puts the wizard’s full-width button over the pill, clear of Apple’s copy and legal line', () => {
    // From an iPhone SE (375 × 595 under the top row) to a Pro Max (430 × 787).
    for (const [width, height] of [
      [375, 595],
      [390, 717],
      [430, 787],
    ] as const) {
      const layout = heroLayout(width, height);
      const frame = heroButton(layout, width, button);
      const x = (width - layout.width) / 2;
      expect(frame.left).toBeCloseTo(20);
      expect(frame.width).toBeCloseTo(width - 40);
      expect(frame.height).toBe(64);
      // The whole pill under it.
      expect(frame.left).toBeLessThanOrEqual(x + layout.cta.left);
      expect(frame.left + frame.width).toBeGreaterThanOrEqual(x + layout.cta.left + layout.cta.width);
      expect(frame.top).toBeLessThanOrEqual(layout.cta.top);
      expect(frame.top + frame.height).toBeGreaterThanOrEqual(layout.cta.top + layout.cta.height);
      // Nothing of Apple's: under its copy and above its legal line.
      expect(frame.top).toBeGreaterThanOrEqual(layout.band.top);
      expect(frame.top + frame.height).toBeLessThanOrEqual(layout.band.bottom);
    }
  });

  it('keeps it to the text column on the square crop, where Apple’s photo reaches the pill', () => {
    const layout = heroLayout(900, 700);
    const frame = heroButton(layout, 900, button);
    const x = (900 - layout.width) / 2;
    expect(frame.left).toBeCloseTo(x + layout.cta.left - layout.outline);
    expect(frame.left + frame.width).toBeCloseTo(x + 0.555 * 700);
  });
});

describe('the receipt (5.10)', () => {
  const menuLine = orders()
    .flatMap((order) => order.lines)
    .find((line) => line.kind === 'menuEntry');
  const customLine = buildFakeOrder({ totalCents: cents(300) }).lines[0];
  if (menuLine?.kind !== 'menuEntry' || customLine === undefined) throw new Error('No fixture lines');
  const order: Pick<Order, 'lines'> = {
    lines: [
      {
        ...menuLine,
        productName: 'Combinat',
        variantName: 'Doble',
        lineName: { one: 'Gintònic', other: 'Gintònics' },
        otherPicks: ['Doble'],
        quantity: 2,
        totalCents: cents(1500),
      },
      {
        ...menuLine,
        productName: 'Aigua',
        lineName: { one: 'Aigua', other: 'Aigües' },
        otherPicks: [],
        quantity: 1,
        totalCents: cents(150),
      },
      { ...customLine, totalCents: cents(300) },
      {
        ...menuLine,
        productName: 'Clara',
        removed: { reason: 'cancelled', memberId: LAIA, at: '2026-12-27T20:00:00.000Z' },
      },
    ],
  };
  // 27 Dec 2026, 20:43 UTC: 21:43 in Begur (CET).
  const at = new Date(Date.UTC(2026, 11, 27, 20, 43));
  const receipt = (overrides: Partial<Receipt> = {}): Receipt => ({
    merchant: RECEIPT_MERCHANT,
    at,
    orderNumber: 12,
    lines: receiptLinesFromOrder(order),
    amountCents: cents(1950),
    card: { brand: 'visa', last4: '4242' },
    result: 'approved',
    ...overrides,
  });

  it('lists what was ordered by its line names, leaving out removed lines', () => {
    expect(receiptLinesFromOrder(order)).toStrictEqual([
      { name: '2 Gintònics (Doble)', quantity: 2, totalCents: 1500 },
      { name: 'Aigua', quantity: 1, totalCents: 150 },
      { name: 'Prova', quantity: 1, totalCents: 300 },
    ]);
  });

  it('has the association, the date and time, the number, the lines, the total, the card and the result', () => {
    expect(receiptText(receipt())).toBe(
      [
        'Barrakudes de Begur',
        'Rebut · 27/12/2026 21:43',
        'Comanda 12',
        '',
        '2 Gintònics (Doble)  15,00 €',
        'Aigua  1,50 €',
        'Prova  3,00 €',
        '',
        'Total: 19,50 €',
        'Visa ···· 4242',
        'Aprovat',
      ].join('\n'),
    );
  });

  it('is given for a declined card too, with what the SDK said about the card', () => {
    const text = receiptText(receipt({ result: 'declined', card: undefined, orderNumber: undefined }));
    expect(text).toContain('Targeta sense contacte');
    expect(text).toContain('Rebutjat');
    expect(text).not.toContain('Comanda');
    expect(receiptText(receipt({ result: 'timedOut', card: { last4: '12x4' } }))).toContain('Temps esgotat');
  });

  it('names card brands as people write them', () => {
    expect(cardBrand('visa')).toBe('Visa');
    expect(cardBrand('americanExpress')).toBe('American Express');
    expect(cardBrand('AMEX')).toBe('American Express');
    expect(cardBrand('masterCard')).toBe('Mastercard');
    expect(cardBrand('newBrand')).toBe('newBrand');
    expect(cardBrand(' ')).toBeUndefined();
  });

  it('writes the time in Begur’s time zone, summer or winter', () => {
    expect(receiptDate(new Date(Date.UTC(2026, 6, 4, 18, 5)))).toBe('04/07/2026 20:05');
    expect(receiptDate(at)).toBe('27/12/2026 21:43');
  });

  it('cuts a long order short, so the QR stays readable', () => {
    const many = Array.from({ length: 15 }, (_, index) => ({
      name: `Cosa ${String(index)}`,
      quantity: 1,
      totalCents: cents(100),
    }));
    const text = receiptText(receipt({ lines: many }));
    expect(text).toContain('Cosa 11');
    expect(text).not.toContain('Cosa 12');
    expect(text).toContain('…');
  });

  it('reads a sale’s cart before its order is back', () => {
    const unit: Cents = cents(450);
    const lines: CartLine[] = [
      {
        kind: 'menuEntry',
        key: 'a',
        menuEntryId: menuLine.menuEntryId,
        variantId: menuLine.variantId,
        optionIds: [],
        quantity: 2,
        lineName: { one: 'Cervesa', other: 'Cerveses' },
        detail: '',
        unitCents: unit,
        alcohol: true,
      },
      { kind: 'customAmount', key: 'b', description: 'Rifa', amountCents: cents(200), quantity: 1 },
    ];
    expect(receiptLinesFromSale(lines)).toStrictEqual([
      { name: '2 Cerveses', quantity: 2, totalCents: 900 },
      { name: 'Rifa', quantity: 1, totalCents: 200 },
    ]);
  });
});

describe('asksForPushAtSignIn', () => {
  it('leaves the question to the Tap to Pay setup on an iPhone that offers it', () => {
    expect(asksForPushAtSignIn('ios', true)).toBe(false);
  });
  it('asks at sign-in elsewhere', () => {
    expect(asksForPushAtSignIn('ios', false)).toBe(true);
    expect(asksForPushAtSignIn('android', true)).toBe(true);
    expect(asksForPushAtSignIn('android', false)).toBe(true);
  });
});
