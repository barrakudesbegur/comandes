import { describe, expect, it } from 'vitest';

import { cents } from '@comandes/domain';

import {
  chargeReducer,
  INITIAL_CHARGE,
  type ChargeEvent,
  type ChargeState,
  type MethodState,
} from '../src/features/selling/charge/charge-machine.ts';
import {
  PREPARED_MARGIN_MS,
  preparedFits,
  wantsPreparedCard,
  type PrepareWhen,
  type PreparedCard,
} from '../src/features/selling/charge/prepared-card.ts';
import { fakeId } from '../src/features/selling/fake/fake-menu.ts';

const TAP: MethodState = { method: 'tapToPay', shown: true, enabled: true };
const WHEN: PrepareWhen = {
  open: true,
  screen: { view: 'methods' },
  tapToPay: TAP,
  ready: true,
  online: true,
  amountCents: cents(750),
  target: true,
};

const NOW = Date.UTC(2026, 11, 27, 21);
const CARD: PreparedCard = {
  paymentIntentId: 'pi_test_1',
  clientSecret: 'pi_test_1_secret_test',
  amountCents: cents(750),
  actingMember: undefined,
  expiresAtMs: NOW + 15 * 60_000,
};

describe('a card intent held before the press (Apple 5.6)', () => {
  it('is wanted while the methods show with Tap to Pay able to charge', () => {
    expect(wantsPreparedCard(WHEN)).toBe(true);
  });

  it('isn’t wanted when it couldn’t be pressed, or an attempt is under way', () => {
    expect(wantsPreparedCard({ ...WHEN, open: false })).toBe(false);
    expect(wantsPreparedCard({ ...WHEN, online: false })).toBe(false);
    // The reader isn't connected yet: the SDK couldn't retrieve it.
    expect(wantsPreparedCard({ ...WHEN, ready: false })).toBe(false);
    expect(wantsPreparedCard({ ...WHEN, target: false })).toBe(false);
    // Under Stripe's 0,50 €, or the button blocked (it says why instead of charging).
    expect(wantsPreparedCard({ ...WHEN, amountCents: cents(40) })).toBe(false);
    expect(wantsPreparedCard({ ...WHEN, tapToPay: { ...TAP, blocked: 'Cal connexió' } })).toBe(false);
    expect(wantsPreparedCard({ ...WHEN, tapToPay: { ...TAP, shown: false } })).toBe(false);
    expect(wantsPreparedCard({ ...WHEN, tapToPay: undefined })).toBe(false);
    // Another view, or Tap to Pay already running from its button.
    expect(
      wantsPreparedCard({
        ...WHEN,
        screen: { view: 'cash', amountCents: cents(750), entry: '', tenderedCents: cents(0) },
      }),
    ).toBe(false);
    expect(
      wantsPreparedCard({ ...WHEN, screen: { view: 'methods', tap: { phase: 'waiting', amountCents: cents(750) } } }),
    ).toBe(false);
    // After a failure under the button, the next press gets one again.
    expect(
      wantsPreparedCard({ ...WHEN, screen: { view: 'methods', tap: { phase: 'failed', message: 'Sense connexió' } } }),
    ).toBe(true);
  });

  it('fits a press for its amount and member, not one about to be cancelled by the API', () => {
    const press = { amountCents: cents(750), actingMember: undefined, nowMs: NOW };
    expect(preparedFits(CARD, press)).toBe(true);
    expect(preparedFits(CARD, { ...press, amountCents: cents(800) })).toBe(false);
    expect(preparedFits(CARD, { ...press, actingMember: fakeId('member', 2) })).toBe(false);
    expect(preparedFits(CARD, { ...press, nowMs: CARD.expiresAtMs - PREPARED_MARGIN_MS })).toBe(false);
    expect(preparedFits(CARD, { ...press, nowMs: CARD.expiresAtMs - PREPARED_MARGIN_MS - 1 })).toBe(true);
  });
});

describe('charged on Apple’s screen, but not recorded', () => {
  const balance = { balanceCents: cents(750) };
  const step = (state: ChargeState, ...events: ChargeEvent[]): ChargeState =>
    events.reduce((current, event) => chargeReducer(current, event, balance), state);
  const notRecorded: ChargeEvent = {
    type: 'tap',
    phase: 'failed',
    message: 'No s’ha pogut anotar.',
    failure: 'failed',
    title: 'Cobrat, però sense anotar',
  };

  it('says so on the outcome view once a card was read, instead of «No s’ha cobrat»', () => {
    const read = step(
      INITIAL_CHARGE,
      { type: 'choose', method: 'tapToPay' },
      { type: 'tap', phase: 'waiting' },
      { type: 'tap', phase: 'processing' },
      notRecorded,
    );
    expect(read.screen).toMatchObject({
      view: 'tapToPay',
      phase: 'failed',
      read: true,
      title: 'Cobrat, però sense anotar',
    });
  });

  it('and under the button when no read was reported', () => {
    const unread = step(
      INITIAL_CHARGE,
      { type: 'choose', method: 'tapToPay' },
      { type: 'tap', phase: 'waiting' },
      notRecorded,
    );
    expect(unread.screen).toStrictEqual({
      view: 'methods',
      tap: { phase: 'failed', message: 'No s’ha pogut anotar.', title: 'Cobrat, però sense anotar' },
    });
  });
});
