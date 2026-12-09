import { PAYMENT_PROVIDERS, type PaymentProvider } from '@comandes/domain';

import type { Event } from '@/api';
import type { ApiError } from '@/api/errors';

import { m } from '../strings.ts';

/**
 * «Eines de responsable» › «Pagaments en línia» (ADR 0015, 0017): who the event's customers pay with on their own phone:
 * Redsys or Paycomet (both Banc Sabadell's), or Stripe. Without a choice the event is on Redsys where it's set up, else
 * on Stripe (the API's `onlinePayments.provider` says which). A manager switches it, and the next «Pagar ara» uses it.
 * Tap to Pay stays on Stripe. Free of React Native, so it's unit tested (test/manage-online-payments.test.ts).
 */

export type OnlinePayments = Event['onlinePayments'];

/** Redsys first, the default (ADR 0017), then Paycomet, then Stripe. A record, so a new provider fails the typecheck. */
const RANK: Readonly<Record<PaymentProvider, number>> = { redsys: 0, paycomet: 1, stripe: 2 };
export const PROVIDER_ORDER: readonly PaymentProvider[] = [...PAYMENT_PROVIDERS].sort((a, b) => RANK[a] - RANK[b]);

export interface ProviderOption {
  readonly provider: PaymentProvider;
  /** The one the event is on. */
  readonly selected: boolean;
  /** Set up in this environment, so it can be picked. */
  readonly available: boolean;
}

/**
 * What the setting shows:
 * - `choice`: another provider than the event's is set up, so the manager picks. Every provider is listed; one that
 *   isn't set up can't be picked.
 * - `only`: just the event's own is set up. It's shown, not chosen.
 * - `none`: nothing is set up. Customers pay at handover.
 */
export type OnlinePaymentsView =
  | { readonly kind: 'choice'; readonly options: readonly ProviderOption[] }
  | { readonly kind: 'only'; readonly provider: PaymentProvider }
  | { readonly kind: 'none' };

export function onlinePaymentsView(online: OnlinePayments): OnlinePaymentsView {
  const available = PROVIDER_ORDER.filter((provider) => online.available.includes(provider));
  if (available.length === 0) return { kind: 'none' };
  if (available.every((provider) => provider === online.provider)) return { kind: 'only', provider: online.provider };
  return {
    kind: 'choice',
    options: PROVIDER_ORDER.map((provider) => ({
      provider,
      selected: provider === online.provider,
      available: available.includes(provider),
    })),
  };
}

/**
 * Who customers pay with now: the event's provider while it's set up. Otherwise Stripe, if it is: the public event
 * carries `redsys` or `paycomet` only while that bank is both the event's and set up, and the apps pay with `stripe`
 * without it. With none, nobody: customers pay at handover.
 */
export function activeProvider(online: OnlinePayments): PaymentProvider | undefined {
  if (online.available.includes(online.provider)) return online.provider;
  return online.available.includes('stripe') ? 'stripe' : undefined;
}

/** The hub's line under «Pagaments en línia»: who customers pay with, or that none is set up. */
export function hubHint(online: OnlinePayments): string {
  const provider = activeProvider(online);
  return provider === undefined ? m.online.none : m.online.name[provider];
}

/** Whether picking `provider` changes anything: it's set up, and the event isn't on it already. */
export function canSwitchTo(online: OnlinePayments, provider: PaymentProvider): boolean {
  return provider !== online.provider && online.available.includes(provider);
}

/** The event on `provider`: the optimistic change, until the API's answer replaces it. */
export function withOnlineProvider<E extends { readonly onlinePayments: OnlinePayments }>(
  event: E,
  provider: PaymentProvider,
): E {
  return { ...event, onlinePayments: { ...event.onlinePayments, provider } };
}

/**
 * The toast when a switch is refused: a provider that isn't set up here (`featureDisabled`) says so by name. Anything
 * else is undefined, for the app's usual words.
 */
export function switchErrorMessage(error: ApiError, provider: PaymentProvider): string | undefined {
  return error.problem?.code === 'featureDisabled' ? m.online.notSetUp(provider) : undefined;
}
