import { type Cents, cents, sumCents } from './money.ts';

/**
 * Collecting before preparing (ADR 0018). A customer may order anything and pay at handover; whether the bar prepares
 * it before it's paid is the members' call. An order that waits for its money is on **hold**: placed, with its number
 * and its stock, but in no station's queue and in no count, until it's paid or a member lets it through.
 *
 * The event's setting decides which orders start on hold:
 * - `never`: none, the bar trusts everyone;
 * - `above`: those that take what the customer owes past `aboveCents` (the default, 50 €);
 * - `always`: every one, for a night with a member walking around charging.
 * Whatever the setting, a member can put an unpaid order on hold, or let one through, at any moment.
 */
export const PAY_FIRST_MODES = ['never', 'above', 'always'] as const;
export type PayFirstMode = (typeof PAY_FIRST_MODES)[number];

export interface PayFirstPolicy {
  readonly mode: PayFirstMode;
  /** With `above`: what a customer may owe before their next order waits. Kept with the other modes, for the switch back. */
  readonly aboveCents: Cents;
}

export const DEFAULT_PAY_FIRST: PayFirstPolicy = { mode: 'above', aboveCents: cents(5000) };

/**
 * Whether a customer's order paid at handover starts on hold. What their other open orders still owe counts too, so a
 * big order split into small ones waits like a big one. The customer apps ask it as well, to say so before ordering.
 */
export function startsOnHold(
  policy: PayFirstPolicy,
  order: { readonly totalCents: Cents; readonly openUnpaidBalances: readonly Cents[] },
): boolean {
  if (order.totalCents <= 0) return false;
  switch (policy.mode) {
    case 'never':
      return false;
    case 'always':
      return true;
    case 'above':
      return sumCents(order.openUnpaidBalances) + order.totalCents > policy.aboveCents;
  }
}

// How they'll pay at handover ---------------------------------------------------------------------------------------

export const HANDOVER_PAYMENT_METHODS = ['cash', 'card'] as const;
export type HandoverPaymentMethod = (typeof HANDOVER_PAYMENT_METHODS)[number];

/**
 * How the customer says they'll pay at handover, so the member comes with change or the terminal. A hint, always
 * optional: they can pay any way in the end, and nothing is refused for it.
 */
export type HandoverPayment =
  | {
      readonly method: 'cash';
      /** The cash they'll pay with: a note, or the exact amount. Left out, not said. */
      readonly cashCents?: Cents;
    }
  | { readonly method: 'card' };

/**
 * Where a customer paying cash is asked what they'll hand over («Amb què pagaràs?», the notes and coins), so the
 * member brings the change. Few places ask it, so it's the managers' call (the user, 18 Dec):
 * - `always`: as they pick cash in the cart, and on the order's page until it's paid (the default);
 * - `afterOrdering`: only on the order's page, until it's paid, so nothing more stands before the order button;
 * - `never`: not at all. Cash is still said, as the way they'll pay.
 * A hint the customer apps follow; the API takes `cashCents` whatever it says.
 */
export const ASK_CASH_AMOUNT_MODES = ['always', 'afterOrdering', 'never'] as const;
export type AskCashAmount = (typeof ASK_CASH_AMOUNT_MODES)[number];
export const DEFAULT_ASK_CASH_AMOUNT: AskCashAmount = 'always';

/** Whether to ask it before the order is placed or paid later (the cart), or once it's placed (the order's page). */
export function asksCashAmount(setting: AskCashAmount, when: 'beforeOrdering' | 'afterOrdering'): boolean {
  return setting === 'always' || (setting === 'afterOrdering' && when === 'afterOrdering');
}

/**
 * The change to bring, when they said what they'll pay with: 0 for the exact amount. Undefined when they didn't say,
 * or when it no longer covers what's owed (a line was added or a price said wrong): the member asks.
 */
export function changeToBring(payment: HandoverPayment | undefined, balanceCents: Cents): Cents | undefined {
  if (payment?.method !== 'cash' || payment.cashCents === undefined || payment.cashCents < balanceCents) {
    return undefined;
  }
  return cents(payment.cashCents - balanceCents);
}
