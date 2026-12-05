import { z } from 'zod';

import { ApiProblem, type Order, type PublicEvent } from './api/index.ts';
import type { OrderView } from './orders.ts';
import { readJson, writeJson } from './storage.ts';

/**
 * Paying on PAYCOMET's page (ADR 0015): who takes «Pagar ara», what to do when the API says to pay with Stripe
 * instead, and the way back (`?payment=ok|ko&orderId=…`), with its 60 seconds of «Confirmant el pagament…». Pure,
 * except for the small record kept on the phone, so the flow is tested.
 */

export type OnlineProvider = 'stripe' | 'paycomet';

/**
 * Who takes a payment on this phone now: PAYCOMET while the event has `paycomet` (unless this checkout already fell
 * back to Stripe), Stripe while it has `stripe`, and nobody with neither (only paying at handover). Read it at each
 * «Pagar»: a manager can switch providers live.
 */
export function onlineProvider(
  event: Pick<PublicEvent, 'stripe' | 'paycomet'> | undefined,
  fellBack: boolean,
): OnlineProvider | undefined {
  if (event === undefined) return undefined;
  if (event.paycomet !== undefined && !fellBack) return 'paycomet';
  if (event.stripe !== undefined) return 'stripe';
  return undefined;
}

/**
 * `paymentProviderChanged` (409): nothing was created, so pay with Stripe on this page. `switched` means a manager
 * changed the event's provider (read the event again); `unavailable`, that PAYCOMET can't start payments now. A reason
 * this version doesn't know reads as `switched`, which reads the event again: never wrong, at worst one request more.
 * Any other error is `undefined`.
 */
export function providerFallback(error: unknown): { readonly reason: 'switched' | 'unavailable' } | undefined {
  if (!(error instanceof ApiProblem) || error.code !== 'paymentProviderChanged') return undefined;
  const { problem } = error;
  return { reason: problem?.code === 'paymentProviderChanged' ? problem.reason : 'switched' };
}

// The way back ---------------------------------------------------------------------------------------------------

const ORDER_ID = /^ord_[0-9a-z]+$/u;

/** What PAYCOMET's page said, through the API's return route: `payment=ok` or `payment=ko`, and the order. */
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

/** Whether a return is about `orderId`: one that names no order is about the page's own. */
export function returnIsFor(back: PaymentReturn, orderId: string): boolean {
  return back.orderId === undefined || back.orderId === orderId;
}

/** The same URL without the return's `payment` and `orderId`, for `history.replaceState`: a reload won't repeat it. */
export function withoutReturn(href: string): string {
  const url = new URL(href);
  url.searchParams.delete('payment');
  url.searchParams.delete('orderId');
  return `${url.pathname}${url.search}${url.hash}`;
}

/** How long «Confirmant el pagament…» waits for the stream before it says the payment hasn't arrived. */
export const CONFIRM_TIMEOUT_MS = 60_000;

/** A return, and when it came: the 60 seconds count from there, across a reload. */
export interface ReturnRecord {
  readonly outcome: 'ok' | 'ko';
  readonly at: number;
}

/**
 * What the page shows about the payment after coming back:
 * - `confirming`: `payment=ok`, until the stream says the order is paid;
 * - `late`: still not, 60 seconds on;
 * - `failed`: `payment=ko`, or PAYCOMET said the payment failed: offer another try;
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

/** The order's latest payment on the customer's phone, if it's a PAYCOMET one. */
export function latestPaycometPayment(order: Pick<Order, 'payments'>): PayingOrder['payments'][number] | undefined {
  const phone = order.payments.filter((payment) => payment.method === 'customerPhone');
  const latest = phone.reduce<(typeof phone)[number] | undefined>(
    (last, payment) => (last === undefined || payment.createdAt >= last.createdAt ? payment : last),
    undefined,
  );
  return latest?.method === 'customerPhone' && latest.provider === 'paycomet' ? latest : undefined;
}

/**
 * Where the payment stands, from the return (if the page came back from PAYCOMET's) and the order as the stream has
 * it (`undefined` until it's loaded). Without a return, only a PAYCOMET payment that failed says something (another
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
  const failed = latestPaycometPayment(order)?.status === 'failed';
  if (record === undefined) return failed && order.status === 'awaitingPayment' ? 'failed' : undefined;
  if (record.outcome === 'ko' || failed) return 'failed';
  return nowMs - record.at >= CONFIRM_TIMEOUT_MS ? 'late' : 'confirming';
}

/**
 * 60 s on without the payment. Members can't see an order still waiting for its payment, so the bar can't help: the
 * API keeps asking PAYCOMET for 30 minutes, and the order updates by itself when it lands (the lead, 5 Dec 2026).
 */
export const LATE_DETAIL = "Si t'han cobrat, no tornis a pagar: arribarà en uns minuts.";

/** PAYCOMET's reference for the order's latest try, for «Ref. …»: a manager finds the payment by it in PAYCOMET's panel. */
export function paycometReference(order: Pick<Order, 'payments'>): string | undefined {
  const payment = latestPaycometPayment(order);
  return payment?.method === 'customerPhone' ? payment.paycometOrder : undefined;
}

/** The order page's big card while it waits for, or misses, the payment from PAYCOMET's page. */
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
      };
    case 'confirming':
    case 'paid':
    case 'closed':
    case undefined:
      return view;
  }
}

// The record on the phone ------------------------------------------------------------------------------------------

const StoredReturn = z.object({ outcome: z.enum(['ok', 'ko']), at: z.number() });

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

/** The mock's pretend PAYCOMET (`vite --mode mock`): `.invalid` never resolves, so only the mock answers it. */
export const MOCK_PAYCOMET_ORIGIN = 'https://paycomet.invalid';

/** Where `vite --mode mock` serves its pretend PAYCOMET page for a URL of `MOCK_PAYCOMET_ORIGIN`. */
export function mockPaycometPath(url: string): string | undefined {
  if (!url.startsWith(`${MOCK_PAYCOMET_ORIGIN}/`)) return undefined;
  return `/__mock/paycomet${new URL(url).pathname}`;
}

/** Goes to PAYCOMET's page: in the same tab, never a frame (Apple Pay and Google Pay show only there). */
export function leaveFor(url: string): void {
  // Only `vite --mode mock` has the pretend page: in any other build this branch and its function are gone.
  const target = import.meta.env.MODE === 'mock' ? (mockPaycometPath(url) ?? url) : url;
  location.assign(target);
}
