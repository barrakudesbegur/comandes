import { z } from 'zod';

import { ApiProblem, type Order, type PublicEvent } from './api/index.ts';
import { beingCharged } from './charging.ts';
import type { OrderView } from './orders.ts';
import { readJson, writeJson } from './storage.ts';

/**
 * Paying on the bank's page, PAYCOMET's or Redsys's (ADR 0015, 0017): who takes «Pagar ara», what to do when the API
 * says to pay with Stripe instead, and the way back (`?payment=ok|ko&orderId=…`), with its 60 seconds of «Confirmant el
 * pagament…». The two banks work the same way here: the app goes to `redirect.url` and comes back. Pure, except for
 * the small record kept on the phone, so the flow is tested.
 */

/** The banks whose page takes the payment (the API's `PaymentRedirect`). */
export const BANKS = ['paycomet', 'redsys'] as const;
export type BankProvider = (typeof BANKS)[number];
export type OnlineProvider = 'stripe' | BankProvider;

export function isBankProvider(provider: OnlineProvider | undefined): provider is BankProvider {
  return provider === 'paycomet' || provider === 'redsys';
}

/**
 * Who takes a payment on this phone now: Redsys while the event has `redsys`, PAYCOMET while it has `paycomet` (never
 * both; unless this checkout already fell back to Stripe), Stripe while it has `stripe`, and nobody with none (only
 * paying at handover). Read it at each «Pagar»: a manager can switch providers live.
 */
export function onlineProvider(
  event: Pick<PublicEvent, 'stripe' | 'paycomet' | 'redsys'> | undefined,
  fellBack: boolean,
): OnlineProvider | undefined {
  if (event === undefined) return undefined;
  if (!fellBack && event.redsys !== undefined) return 'redsys';
  if (!fellBack && event.paycomet !== undefined) return 'paycomet';
  if (event.stripe !== undefined) return 'stripe';
  return undefined;
}

/** What the bank's page takes, under its button and in the cart («Pagar ara»). */
export const BANK_METHODS: Readonly<Record<BankProvider, string>> = {
  // Apple Pay and Google Pay aren't on Sabadell's PAYCOMET terminals yet: expected in the first quarter of 2027
  // (PAYCOMET, 9 Dec 2026).
  paycomet: 'Targeta o Bizum',
  // Card and Bizum on Sabadell's Redsys terminal; Apple Pay and Google Pay once the bank switches them on and they
  // show on the live page (docs/plan-redsys.md › Go-live › D): then «Targeta, Apple Pay, Google Pay o Bizum».
  redsys: 'Targeta o Bizum',
};

/**
 * `paymentProviderChanged` (409): nothing was created, so pay with Stripe on this page. `switched` means a manager
 * changed the event's provider (read the event again); `unavailable`, that the bank's page can't start payments now. A
 * reason this version doesn't know reads as `switched`, which reads the event again: never wrong, at worst one request
 * more. Any other error is `undefined`.
 */
export function providerFallback(error: unknown): { readonly reason: 'switched' | 'unavailable' } | undefined {
  if (!(error instanceof ApiProblem) || error.code !== 'paymentProviderChanged') return undefined;
  const { problem } = error;
  return { reason: problem?.code === 'paymentProviderChanged' ? problem.reason : 'switched' };
}

// The way back ---------------------------------------------------------------------------------------------------

const RETURN_FIELDS = ['payment', 'orderId', 'redirect_status', 'payment_intent', 'payment_intent_client_secret'];
const ORDER_ID = /^ord_[0-9a-z]+$/u;

/** What the bank's page said, through the API's return route: `payment=ok` or `payment=ko`, and the order. */
export interface PaymentReturn {
  readonly outcome: 'ok' | 'ko';
  readonly orderId?: string;
}

/** The return in a page's query, or `undefined` when there's none (or it's malformed). */
export function paymentReturn(search: URLSearchParams | string): PaymentReturn | undefined {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const outcome = params.get('payment');
  if (outcome !== 'ok' && outcome !== 'ko') return undefined;
  const orderId = params.get('orderId');
  return orderId !== null && ORDER_ID.test(orderId) ? { outcome, orderId } : { outcome };
}

/**
 * Stripe's return (`redirect_status`), for a card whose bank confirmed it on its own page: the same two answers. Cards
 * and wallets confirm without leaving, so it's rare.
 */
export function stripeReturn(search: URLSearchParams): PaymentReturn | undefined {
  const status = search.get('redirect_status');
  if (status === null) return undefined;
  return { outcome: status === 'failed' ? 'ko' : 'ok' };
}

/** Whether a return is about `orderId`: one that names no order is about the page's own. */
export function returnIsFor(back: PaymentReturn, orderId: string): boolean {
  return back.orderId === undefined || back.orderId === orderId;
}

/** The same URL without the return's fields (the bank's, or Stripe's), for `history.replaceState`: a reload won't repeat it. */
export function withoutReturn(href: string): string {
  const url = new URL(href);
  for (const name of RETURN_FIELDS) url.searchParams.delete(name);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** How long «Confirmant el pagament…» waits for the stream before it says the payment hasn't arrived. */
export const CONFIRM_TIMEOUT_MS = 60_000;

/**
 * How long a card's own record (`charge`) counts by itself: enough to read the order again. From then on the order says
 * how the charge stands (`beingCharged`), and once it no longer does, the record has nothing left to say.
 */
export const CHARGE_RECORD_MS = 10_000;

/** A return, and when it came: the 60 seconds count from there, across a reload. */
export interface ReturnRecord {
  readonly outcome: 'ok' | 'ko';
  readonly at: number;
  /** It's about a card the API is charging itself (`charging.ts`), not a return from a bank's page. */
  readonly charge?: true;
}

/** When what a return says next changes by itself, if nothing is heard. */
export function recordTurnsAt(record: ReturnRecord): number {
  return record.at + (record.charge === true ? CHARGE_RECORD_MS : CONFIRM_TIMEOUT_MS);
}

/**
 * What the page shows about the payment after coming back:
 * - `confirming`: `payment=ok`, until the stream says the order is paid; or a card is being charged for it and nobody
 *   knows yet (`beingCharged`), however long that takes: the API settles it;
 * - `late`: still not, 60 seconds on;
 * - `failed`: `payment=ko`, or the bank said the payment failed: offer another try;
 * - `paid`: the stream says so: celebrate;
 * - `closed`: the order expired or was cancelled meanwhile: the order shows that instead.
 */
export type ReturnState = 'confirming' | 'late' | 'failed' | 'paid' | 'closed';

type PayingOrder = Pick<Order, 'status' | 'money' | 'payments'>;

/** Nothing more to pay on an order that's still on: paid on the phone, or at the bar meanwhile. */
export function paidUp(order: Pick<Order, 'status' | 'money'>): boolean {
  return (
    order.status !== 'awaitingPayment' &&
    order.status !== 'cancelled' &&
    order.status !== 'expired' &&
    order.money.balanceCents === 0
  );
}

/** The order's latest payment on the customer's phone, if it's on a bank's page (PAYCOMET's or Redsys's). */
export function latestBankPayment(order: Pick<Order, 'payments'>): PayingOrder['payments'][number] | undefined {
  const phone = order.payments.filter((payment) => payment.method === 'customerPhone');
  const latest = phone.reduce<(typeof phone)[number] | undefined>(
    (last, payment) => (last === undefined || payment.createdAt >= last.createdAt ? payment : last),
    undefined,
  );
  return latest?.method === 'customerPhone' && (latest.provider === 'paycomet' || latest.provider === 'redsys')
    ? latest
    : undefined;
}

/**
 * Where the payment stands, from the return (if the page came back from the bank's) and the order as the stream has
 * it (`undefined` until it's loaded). Without a return, only a bank's payment that failed says something (another
 * try); Stripe's never do, so its flow stays as it was. `undefined`: nothing to show.
 */
export function returnState(
  record: ReturnRecord | undefined,
  order: PayingOrder | undefined,
  nowMs: number,
): ReturnState | undefined {
  if (order === undefined) {
    if (record === undefined) return undefined;
    if (record.outcome === 'ko') return 'failed';
    return nowMs - record.at >= CONFIRM_TIMEOUT_MS ? 'late' : 'confirming';
  }
  if (order.status === 'cancelled' || order.status === 'expired') return record === undefined ? undefined : 'closed';
  if (paidUp(order)) return record === undefined ? undefined : 'paid';
  if (beingCharged(order)) return 'confirming';
  const failed = latestBankPayment(order)?.status === 'failed';
  if (record === undefined || (record.charge === true && nowMs >= recordTurnsAt(record))) {
    return failed && order.status === 'awaitingPayment' ? 'failed' : undefined;
  }
  if (record.outcome === 'ko' || failed) return 'failed';
  return nowMs - record.at >= CONFIRM_TIMEOUT_MS ? 'late' : 'confirming';
}

/**
 * 60 s on without the payment. Members can't see an order still waiting for its payment, so the bar can't help: the
 * API keeps asking the bank for 30 minutes, and the order updates by itself when it lands (the lead, 5 Dec 2026).
 */
export const LATE_DETAIL = "Si t'han cobrat, no tornis a pagar: arribarà en uns minuts.";

/**
 * The bank's reference for the order's latest try, for «Ref. …»: a manager finds the payment by it in the bank's panel
 * (PAYCOMET's reference, or Redsys's order number).
 */
export function bankReference(order: Pick<Order, 'payments'>): string | undefined {
  const payment = latestBankPayment(order);
  return payment?.method === 'customerPhone' ? (payment.paycometOrder ?? payment.redsysOrder) : undefined;
}

const CONFIRMING_PILL: OrderView['payment'] = { label: 'Pagant…', tone: 'info' };

/** The order page's big card while it waits for, or misses, the payment from the bank's page. */
export function viewWithReturn(view: OrderView, state: ReturnState | undefined): OrderView {
  switch (state) {
    case 'failed':
      return {
        ...view,
        headline: "No s'ha pogut pagar",
        detail: "La comanda encara t'espera.",
        tone: 'warn',
        payment: { label: 'Per pagar', tone: 'warn' },
      };
    case 'late':
      return {
        ...view,
        headline: 'Encara no ens ha arribat',
        detail: LATE_DETAIL,
        tone: 'warn',
        payment: CONFIRMING_PILL,
      };
    case 'confirming':
      return {
        ...view,
        headline: 'Confirmant el pagament…',
        detail: 'Quan el pagament arribi, tindràs el número.',
        tone: 'info',
        payment: CONFIRMING_PILL,
      };
    case 'paid':
    case 'closed':
    case undefined:
      return view;
  }
}

// The record on the phone ------------------------------------------------------------------------------------------

const StoredReturn = z.object({
  outcome: z.enum(['ok', 'ko']),
  at: z.number(),
  charge: z.literal(true).exactOptional(),
});

/** A return is worth keeping as long as its order could still be paid: 15 minutes, and some slack. */
const RECORD_TTL_MS = 30 * 60_000;

const recordKey = (orderId: string) => `return:${orderId}`;

/** Keeps the return for the order, so a reload of the (now clean) URL still knows. */
export function rememberReturn(orderId: string, record: ReturnRecord): void {
  writeJson(recordKey(orderId), record);
}

export function recallReturn(orderId: string, nowMs = Date.now()): ReturnRecord | undefined {
  const parsed = StoredReturn.safeParse(readJson(recordKey(orderId)));
  if (!parsed.success || nowMs - parsed.data.at > RECORD_TTL_MS) return undefined;
  return parsed.data;
}

export function forgetReturn(orderId: string): void {
  writeJson(recordKey(orderId), undefined);
}

// Leaving for the page -------------------------------------------------------------------------------------------

/**
 * The mock's pretend bank (`vite --mode mock`), for PAYCOMET's page and Redsys's alike: `.invalid` never resolves, so
 * only the mock answers it.
 */
export const MOCK_PAYCOMET_ORIGIN = 'https://paycomet.invalid';

/** Where `vite --mode mock` serves its pretend bank page for a URL of `MOCK_PAYCOMET_ORIGIN`. */
export function mockPaycometPath(url: string): string | undefined {
  if (!url.startsWith(`${MOCK_PAYCOMET_ORIGIN}/`)) return undefined;
  return `/__mock/paycomet${new URL(url).pathname}`;
}

/**
 * Goes to the bank's page (for Redsys, comandes' own page that posts to it): in the same tab, never a frame (Apple Pay
 * and Google Pay show only there).
 */
export function leaveFor(url: string): void {
  // Only `vite --mode mock` has the pretend page: in any other build this branch and its function are gone.
  const target = import.meta.env.MODE === 'mock' ? (mockPaycometPath(url) ?? url) : url;
  location.assign(target);
}
