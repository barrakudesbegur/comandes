import { type Cents, type PayFirstPolicy, startsOnHold } from '@comandes/domain';

import type { OnlineProvider } from './bank-page.ts';
import { readItem, writeItem } from './storage.ts';

/**
 * «Com pagues?» in the cart: one flat list, and one button whose words follow the choice.
 * - `bizum`: from our own page, while Redsys takes requests to pay (docs/plan-bizum-rtp.md);
 * - `card`: the bank's page, next to it;
 * - `phone`: the one way to pay on the phone everywhere else (Stripe's form here, or the bank's page);
 * - `later`: when they get it, in cash or by card.
 */
export const PAY_METHODS = ['bizum', 'card', 'phone', 'later'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

/** The ways to pay here, in the order they show. With no provider for phones, only `later`. */
export function payMethods(provider: OnlineProvider | undefined, bizum: boolean): readonly PayMethod[] {
  if (provider === undefined) return ['later'];
  return provider === 'redsys' && bizum ? ['bizum', 'card', 'later'] : ['phone', 'later'];
}

/**
 * The method chosen, among those offered now: the one they picked (or used last), else the first. `later` is always
 * offered, so a way to pay on the phone that isn't here (a manager switched providers, or it's another event) becomes
 * the first one that is.
 */
export function pickMethod(offered: readonly PayMethod[], wanted: PayMethod | undefined): PayMethod {
  if (wanted !== undefined && offered.includes(wanted)) return wanted;
  return offered[0] ?? 'later';
}

const KEY = 'payMethod';

/** The method this phone paid with last. */
export function lastMethod(): PayMethod | undefined {
  const stored = readItem(KEY);
  return PAY_METHODS.find((method) => method === stored);
}

export function rememberMethod(method: PayMethod): void {
  writeItem(KEY, method);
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
