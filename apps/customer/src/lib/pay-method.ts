import { type Cents, type HandoverPayment, type PayFirstPolicy, startsOnHold } from '@comandes/domain';

import { BANK_METHODS, type OnlineProvider } from './bank-page.ts';
import { readItem, writeItem } from './storage.ts';

/**
 * «Com pagues?» in the cart, and for an order left unpaid (the user, 18 Dec): picture cards side by side, Bizum first,
 * the way this phone used last picked to start with (none on a first order: two steps, PayMethodCards.svelte), and one
 * button whose words follow the choice. The cards come in two groups, paid now and
 * paid when they get it (`whenLabel`), so «Targeta» and «Datàfon» can't be taken for each other (iFood does the same).
 * - `bizum`: from our own page, while Redsys takes requests to pay (docs/plan-bizum-rtp.md);
 * - `card`: the bank's page, next to it;
 * - `phone`: the one way to pay on the phone everywhere else (Stripe's form here, or the bank's page);
 * - `cash` and `terminal`: when they get it, in cash or with the card on the member's terminal («Datàfon»). The order
 *   says so from the start (`handoverPayment`), so the member comes prepared.
 */
export const PAY_METHODS = ['bizum', 'card', 'phone', 'cash', 'terminal'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

/** Paid when they get it: the order is placed at once, paid at handover. */
export function isLater(method: PayMethod): method is 'cash' | 'terminal' {
  return method === 'cash' || method === 'terminal';
}

/** The ways to pay here, in the order they show. With no provider for phones, only at handover. */
export function payMethods(provider: OnlineProvider | undefined, bizum: boolean): readonly PayMethod[] {
  if (provider === undefined) return ['cash', 'terminal'];
  return provider === 'redsys' && bizum ? ['bizum', 'card', 'cash', 'terminal'] : ['phone', 'cash', 'terminal'];
}

/**
 * The method chosen, among those offered now: the one they picked here (or used last), else the first (Bizum, where
 * it's offered). The card online is the card online, on the bank's page or Stripe's form; any other way to pay on the
 * phone that isn't here any more (a manager switched providers, or it's another event) becomes the first one that is.
 */
export function pickMethod(offered: readonly PayMethod[], wanted: PayMethod | undefined): PayMethod {
  if (wanted !== undefined && offered.includes(wanted)) return wanted;
  const sameCard = wanted === 'card' ? 'phone' : wanted === 'phone' ? 'card' : undefined;
  if (sameCard !== undefined && offered.includes(sameCard)) return sameCard;
  return offered[0] ?? 'cash';
}

const KEY = 'payMethod';

/**
 * The way this phone paid or said it would last: in the cart, on an order's page, or paying it there. The next order
 * starts on it, on the second step of «Com pagues?»; a first order has none (the user, 18 Dec).
 */
export function lastMethod(): PayMethod | undefined {
  const stored = readItem(KEY);
  return PAY_METHODS.find((method) => method === stored);
}

export function rememberMethod(method: PayMethod): void {
  writeItem(KEY, method);
}

/** How a way to pay at handover reads to the member: the terminal, or cash with what they'll hand over. */
export function handoverPaymentFor(method: 'cash' | 'terminal', cashCents: Cents | undefined): HandoverPayment {
  if (method === 'terminal') return { method: 'card' };
  return cashCents === undefined ? { method: 'cash' } : { method: 'cash', cashCents };
}

/** When each group of cards is paid: now on the phone, or when they get it (`comesToYou`: a member brings it). */
export function whenLabel(later: boolean, comesToYou: boolean): string {
  if (!later) return 'Ara, amb el mòbil';
  return comesToYou ? 'Quan te la portem' : 'Quan la recullis';
}

/**
 * The line on the picked card's panel, past what its group says already: where the card is paid, or who has the
 * terminal. None for Bizum (its phone field) or cash (the notes and coins). `comesToYou`: a member brings it (a
 * delivery, or a pickup that says where); else they get it at the bar.
 */
export function methodNote(method: PayMethod, provider: OnlineProvider | undefined, comesToYou: boolean): string {
  switch (method) {
    case 'bizum':
    case 'cash':
      return '';
    case 'card':
      return 'A la pàgina segura del banc.';
    case 'phone':
      // The bank's page takes Bizum too, where it isn't a card of its own.
      return provider === undefined || provider === 'stripe'
        ? 'Apple Pay, Google Pay o targeta, aquí mateix.'
        : `${BANK_METHODS[provider]}, a la pàgina segura del banc.`;
    case 'terminal':
      return comesToYou ? 'Et portem el datàfon.' : 'Amb targeta, a la barra.';
  }
}

/**
 * What happens first to an order paid later that the event collects before preparing it (ADR 0018), said before they
 * order; `undefined` when it's prepared straight away. The bar has the last word either way.
 */
export function payFirstNote(
  policy: PayFirstPolicy,
  order: { readonly totalCents: Cents; readonly openUnpaidBalances: readonly Cents[] },
  /** Whether a member can find them: a delivery, or a pickup that says where they'll be. Else they pay at the bar. */
  comesToYou: boolean,
): string | undefined {
  if (!startsOnHold(policy, order)) return undefined;
  const next = comesToYou ? 'passem a cobrar-te i la preparem.' : 'paga-la a la barra i la preparem.';
  if (policy.mode === 'always') return `${next.charAt(0).toUpperCase()}${next.slice(1)}`;
  // Not big by itself: it's what they already owe.
  const alone = startsOnHold(policy, { totalCents: order.totalCents, openUnpaidBalances: [] });
  return alone ? `És una comanda gran: ${next}` : `Ja en tens per pagar: ${next}`;
}
