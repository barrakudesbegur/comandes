import { STRIPE_MINIMUM_CENTS, type Cents, type MemberId } from '@comandes/domain';

import { tapInFlight, type ChargeView, type MethodState } from './charge-machine.ts';

/**
 * Tap to Pay's card intent prepared before the press (Apple's review guide, 5.6: Tap to Pay's screen within a second
 * of pressing the button). While the charge sheet shows the methods, a `card_present` PaymentIntent for the amount is
 * made (the API's `prepareCardIntent`) and the Terminal SDK retrieves it (`hold`). The press then shows Apple's screen
 * on it at once, while the API attaches it to its payment. Pure rules here, unit tested; use-prepared-card.ts runs them.
 */
export interface PreparedCard {
  readonly paymentIntentId: string;
  readonly clientSecret: string;
  readonly amountCents: Cents;
  /** On a shared device, who it was prepared for: the API attaches it only for them. */
  readonly actingMember: MemberId | undefined;
  /** When the API cancels it if it isn't attached. */
  readonly expiresAtMs: number;
}

/** Prepared again this long before the API would cancel it, so a press never finds it gone. */
export const PREPARED_MARGIN_MS = 2 * 60_000;

/** After a failed preparation (offline, Stripe slow), how long before trying again. The press works meanwhile. */
export const PREPARE_RETRY_MS = 30_000;

export interface PrepareWhen {
  readonly open: boolean;
  readonly screen: ChargeView;
  /** The Tap to Pay method as the methods show it, if they do. */
  readonly tapToPay: MethodState | undefined;
  /** The reader is connected (the SDK can retrieve an intent now). */
  readonly ready: boolean;
  readonly online: boolean;
  readonly amountCents: Cents;
  /** There's an order or a sale to charge. */
  readonly target: boolean;
}

/**
 * Whether the sheet should hold a card intent now: the methods are on screen with Tap to Pay offered and able to
 * charge (not blocked: offline, under 0,50 €, nothing due…), the reader ready, and no attempt under way.
 */
export function wantsPreparedCard(when: PrepareWhen): boolean {
  return (
    when.open &&
    when.target &&
    when.online &&
    when.ready &&
    when.screen.view === 'methods' &&
    !tapInFlight(when.screen.tap) &&
    when.tapToPay?.shown === true &&
    when.tapToPay.blocked === undefined &&
    when.amountCents >= STRIPE_MINIMUM_CENTS
  );
}

/** Whether a held intent fits this press: this amount, this member, and not about to be cancelled by the API. */
export function preparedFits(
  card: PreparedCard,
  press: { readonly amountCents: Cents; readonly actingMember: MemberId | undefined; readonly nowMs: number },
): boolean {
  return (
    card.amountCents === press.amountCents &&
    card.actingMember === press.actingMember &&
    card.expiresAtMs - press.nowMs > PREPARED_MARGIN_MS
  );
}

/** The card was charged on Apple's screen, but the API couldn't attach the intent: the API keeps it as unmatched. */
export class ChargedNotRecorded extends Error {
  override readonly name = 'ChargedNotRecorded';
  constructor(cause: unknown) {
    super('Charged, but the payment could not be recorded', { cause });
  }
}
