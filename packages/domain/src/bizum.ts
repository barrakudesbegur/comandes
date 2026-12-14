/**
 * Bizum from comandes' own page (docs/plan-bizum-rtp.md): the customer types their mobile, comandes asks Redsys to
 * send a request to pay to it («request to pay», RTP), and they approve it in their bank's app. The rules that don't
 * need Redsys: what counts as a Bizum number, how it's shown, how long Bizum waits, and how many requests comandes
 * sends, since each one buzzes somebody's phone.
 */

/** How long Bizum waits for the customer to approve a request in their bank's app, then drops it (Bizum: 4 minutes). */
export const BIZUM_REQUEST_TTL_MS = 4 * 60_000;

/**
 * A Bizum number as typed, in E.164 (`+34600000001`), or `undefined` when it can't be one. Spaces, dashes, dots and
 * brackets are ignored, as is a `+34`, `0034` or `34` before a Spanish number. A Spanish number is 9 digits starting
 * with 6 or 7 (mobiles, and the test environment's 700 000 000). Bizum also takes numbers from abroad, typed with `+`
 * (or `00`) and their country code (Bizum's rules, §2.2.2).
 */
export function bizumPhone(typed: string): string | undefined {
  const compact = typed.trim().replace(/[\s.\-()/]/gu, '');
  const international = compact.startsWith('+') ? compact.slice(1) : compact.startsWith('00') ? compact.slice(2) : '';
  if (international !== '') {
    if (!/^[1-9]\d{6,14}$/u.test(international)) return undefined;
    if (international.startsWith('34')) return spanish(international.slice(2));
    return `+${international}`;
  }
  if (/^34\d{9}$/u.test(compact)) return spanish(compact.slice(2));
  return spanish(compact);
}

function spanish(national: string): string | undefined {
  return /^[67]\d{8}$/u.test(national) ? `+34${national}` : undefined;
}

/** A Bizum number as people read it: `600 00 00 01` for Spain, `+44 7700 900123` as typed for the rest. */
export function formatBizumPhone(e164: string): string {
  const national = /^\+34(\d{9})$/u.exec(e164)?.[1];
  if (national === undefined) return e164;
  return `${national.slice(0, 3)} ${national.slice(3, 5)} ${national.slice(5, 7)} ${national.slice(7)}`;
}

/** The last three digits, for «al ···· 678»: enough to recognise one's number, without showing it. */
export function bizumPhoneEnding(e164: string): string {
  return e164.slice(-3);
}

// How many requests --------------------------------------------------------------------------------------------------

/**
 * The bounds on Bizum requests, per event. Each request pushes a payment request to whatever number was typed, with
 * the association's name on it, so comandes sends few, and only for an order that's waiting for its payment:
 * - per order: a typo, the right number, and once more if the first never showed;
 * - per customer (their token, or a pay QR): a night's rounds, with room for a resend each;
 * - per number: a few in a quarter of an hour, and a night's worth in a day, whoever asks;
 * - a resend for the same order only after a moment, while the last one may still be waiting in the bank's app.
 * Every request counts, whatever came of it: asking also tells whether a number has Bizum.
 */
export const BIZUM_LIMITS = {
  perOrder: 3,
  perCustomer: { count: 8, windowMs: 60 * 60_000 },
  perPhone: [
    { count: 4, windowMs: 15 * 60_000 },
    { count: 15, windowMs: 24 * 60 * 60_000 },
  ],
  resendAfterMs: 20_000,
} as const;

/** How long comandes keeps what the limits read: the longest window. */
export const BIZUM_HISTORY_MS = 24 * 60 * 60_000;

/** A request comandes sent, as the limits see it. `phoneKey` is a keyed hash of the number, never the number. */
export interface BizumRequestRecord {
  readonly atMs: number;
  readonly orderId: string;
  /** Who asked: a customer's id, or a pay QR's token hash. */
  readonly customerKey: string;
  readonly phoneKey: string;
  /** Whether Bizum took it to the customer's bank (a push may be on its way). */
  readonly sent: boolean;
}

export type BizumLimit = 'order' | 'customer' | 'phone' | 'resend';

export type BizumVerdict =
  { readonly ok: true } | { readonly ok: false; readonly limit: BizumLimit; readonly retryAfterMs: number };

/**
 * Whether one more request may go out now, given the event's requests (`history`, any order). When it may not, which
 * bound it hits and how long until it may: for a whole order's quota, never (`retryAfterMs` is the history's span).
 */
export function bizumRequestVerdict(
  history: readonly BizumRequestRecord[],
  next: Pick<BizumRequestRecord, 'orderId' | 'customerKey' | 'phoneKey'> & {
    /** Whether the order's last request is still waiting in the bank's app (not paid, rejected or lapsed). */
    readonly waiting: boolean;
  },
  nowMs: number,
): BizumVerdict {
  const recent = history.filter((record) => record.atMs <= nowMs && nowMs - record.atMs < BIZUM_HISTORY_MS);
  const forOrder = recent.filter((record) => record.orderId === next.orderId);
  if (forOrder.length >= BIZUM_LIMITS.perOrder) return { ok: false, limit: 'order', retryAfterMs: BIZUM_HISTORY_MS };
  const lastSent = forOrder.filter((record) => record.sent).reduce((last, record) => Math.max(last, record.atMs), 0);
  if (next.waiting && lastSent > 0 && nowMs - lastSent < BIZUM_LIMITS.resendAfterMs) {
    return { ok: false, limit: 'resend', retryAfterMs: lastSent + BIZUM_LIMITS.resendAfterMs - nowMs };
  }
  const customer = windowVerdict(
    recent.filter((record) => record.customerKey === next.customerKey),
    BIZUM_LIMITS.perCustomer,
    nowMs,
  );
  if (customer !== undefined) return { ok: false, limit: 'customer', retryAfterMs: customer };
  const forPhone = recent.filter((record) => record.phoneKey === next.phoneKey);
  for (const bound of BIZUM_LIMITS.perPhone) {
    const wait = windowVerdict(forPhone, bound, nowMs);
    if (wait !== undefined) return { ok: false, limit: 'phone', retryAfterMs: wait };
  }
  return { ok: true };
}

/** How long until one more fits in the window, or `undefined` if it fits now. */
function windowVerdict(
  records: readonly BizumRequestRecord[],
  bound: { readonly count: number; readonly windowMs: number },
  nowMs: number,
): number | undefined {
  const inWindow = records
    .filter((record) => nowMs - record.atMs < bound.windowMs)
    .map((record) => record.atMs)
    .sort((a, b) => a - b);
  if (inWindow.length < bound.count) return undefined;
  // The oldest that must leave the window for one more to fit.
  const leaving = inWindow[inWindow.length - bound.count] ?? nowMs;
  return Math.max(1, leaving + bound.windowMs - nowMs);
}
