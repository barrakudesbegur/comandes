import { z } from 'zod';

import { BIZUM_REQUEST_TTL_MS, bizumPhone, formatBizumPhone } from '@comandes/domain';

import { ApiProblem, type BizumRequest, type Order, type PublicEvent } from './api/index.ts';
import { latestBankPayment, paidUp } from './bank-page.ts';
import type { OrderView } from './orders.ts';
import { readJson, writeJson } from './storage.ts';

/**
 * Bizum from our own page (docs/plan-bizum-rtp.md): the customer types their mobile, the API sends a request to pay to
 * their bank's app, and the order page waits for it. Pure, except for the number kept on the phone, so it's tested.
 */

/** Whether this event takes Bizum from our page: it pays on Redsys, with requests to pay on. */
export function bizumHere(event: Pick<PublicEvent, 'redsys'> | undefined, fellBack: boolean): boolean {
  return !fellBack && event?.redsys?.bizumRequest === true;
}

// The number on the phone ------------------------------------------------------------------------------------------

/**
 * The longest the phone keeps the number: the night, so the next round is one tap. It's what they typed, kept to pay
 * again, so it needs no consent and no notice for a few hours (Article 29 Working Party, Opinion 04/2012: user-input
 * data, persistent for a few hours; the privacy notice says it), with a bin to drop it, and it's never sent
 * anywhere but to pay.
 */
export const REMEMBER_MS = 12 * 60 * 60_000;

const KEY = 'bizumPhone';
const Stored = z.object({ phone: z.string(), at: z.number(), until: z.number().optional() });

/**
 * Until when a number typed now is kept: the event's end when that comes sooner than `REMEMBER_MS` (the user, 18 Dec:
 * during the event), else `REMEMBER_MS` on.
 */
export function rememberUntil(nowMs: number, endsAt: string | undefined): number {
  const cap = nowMs + REMEMBER_MS;
  const end = endsAt === undefined ? Number.NaN : Date.parse(endsAt);
  return Number.isFinite(end) && end > nowMs && end < cap ? end : cap;
}

/** The number kept on this phone (E.164), while it's fresh. */
export function rememberedPhone(nowMs = Date.now()): string | undefined {
  const parsed = Stored.safeParse(readJson(KEY));
  if (!parsed.success) return undefined;
  const { phone, at, until = at + REMEMBER_MS } = parsed.data;
  if (nowMs > Math.min(until, at + REMEMBER_MS) || nowMs < at) return undefined;
  return bizumPhone(phone);
}

/** Keeps it until the event ends, or `REMEMBER_MS` at most (`rememberUntil`). */
export function rememberPhone(phone: string, endsAt: string | undefined, nowMs = Date.now()): void {
  writeJson(KEY, { phone, at: nowMs, until: rememberUntil(nowMs, endsAt) });
}

export function forgetPhone(): void {
  writeJson(KEY, undefined);
}

/** A number as typed, as the field shows it once it's whole: `600 00 00 01`. */
export function shownPhone(typed: string): string {
  const phone = bizumPhone(typed);
  return phone === undefined ? typed : formatBizumPhone(phone);
}

// Where a request stands -------------------------------------------------------------------------------------------

/**
 * The order's Bizum request, from the order as the stream has it:
 * - `waiting`: in the customer's bank app, within Bizum's 4 minutes;
 * - `lapsed`: still unanswered after them (the API fails it shortly, from Redsys's word or the clock);
 * - `failed`: rejected in the app, or lapsed: offer another try;
 * - `undefined`: no request, or it's done with (paid, superseded, the order closed).
 */
export type BizumState = 'waiting' | 'lapsed' | 'failed';

type PayingOrder = Pick<Order, 'status' | 'money' | 'payments'>;

export function bizumState(order: PayingOrder | undefined, nowMs: number): BizumState | undefined {
  if (order === undefined || paidUp(order) || order.status === 'cancelled' || order.status === 'expired') {
    return undefined;
  }
  const latest = latestBankPayment(order);
  if (latest?.method !== 'customerPhone' || latest.bizumRequest !== true) return undefined;
  if (latest.status === 'failed') return 'failed';
  if (latest.status !== 'pending') return undefined;
  return secondsLeft(latest.createdAt, nowMs) > 0 ? 'waiting' : 'lapsed';
}

/** Seconds left of Bizum's 4 minutes for a request made at `createdAt`. */
export function secondsLeft(createdAt: string, nowMs: number): number {
  return Math.max(0, Math.ceil((Date.parse(createdAt) + BIZUM_REQUEST_TTL_MS - nowMs) / 1000));
}

/** `3:58`. */
export function clock(seconds: number): string {
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}

/** The latest Bizum request's payment, for its time. */
export function latestRequest(order: PayingOrder): { readonly createdAt: string } | undefined {
  const latest = latestBankPayment(order);
  return latest?.method === 'customerPhone' && latest.bizumRequest === true ? latest : undefined;
}

// What to do with the answer ---------------------------------------------------------------------------------------

/** What the app does next with the API's answer (`BizumRequest`), or with its refusal. */
export type BizumNext =
  | { readonly kind: 'wait' }
  | { readonly kind: 'leave'; readonly url: string }
  | { readonly kind: 'notBizum' }
  | { readonly kind: 'tooMany' }
  | { readonly kind: 'badNumber' };

export function bizumNext(answer: BizumRequest): BizumNext {
  switch (answer.outcome) {
    case 'sent':
      return { kind: 'wait' };
    case 'redirect':
      return { kind: 'leave', url: answer.redirect.url };
    case 'notBizum':
      return { kind: 'notBizum' };
  }
}

/** A refusal the Bizum form says in place, or `undefined` for one the caller handles (a toast, Stripe's fallback). */
export function bizumRefusal(error: unknown): BizumNext | undefined {
  if (!(error instanceof ApiProblem)) return undefined;
  if (error.code === 'rateLimited') return { kind: 'tooMany' };
  if (error.code === 'validation') return { kind: 'badNumber' };
  return undefined;
}

/** What the form says under the field, for an answer that stays on the page. */
export function bizumMessage(next: BizumNext): string | undefined {
  switch (next.kind) {
    case 'notBizum':
      return "Aquest número no té Bizum. Revisa'l o paga amb targeta.";
    case 'tooMany':
      return 'Massa intents. Paga amb targeta.';
    case 'badNumber':
      return "Revisa el número: un mòbil, o amb el prefix si no és d'Espanya.";
    case 'wait':
    case 'leave':
      return undefined;
  }
}

/** The order page's big card while a Bizum request waits in the bank's app, or once it lapsed. */
export function viewWithBizum(view: OrderView, state: BizumState | undefined): OrderView {
  switch (state) {
    case 'waiting':
      return {
        ...view,
        headline: 'Accepta el Bizum',
        detail: "Obre l'app del teu banc i accepta el pagament.",
        tone: 'info',
        payment: { label: 'Pagant…', tone: 'info' },
      };
    case 'lapsed':
      return {
        ...view,
        headline: "No s'ha acceptat a temps",
        detail: "La comanda encara t'espera.",
        tone: 'warn',
        payment: { label: 'Per pagar', tone: 'warn' },
      };
    case 'failed':
    case undefined:
      return view;
  }
}
