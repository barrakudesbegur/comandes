import { z } from 'zod';

import { type BizumRequest, OrderId as OrderIdSchema } from '@comandes/contract';
import {
  BIZUM_HISTORY_MS,
  BIZUM_REQUEST_TTL_MS,
  bizumPhone,
  type BizumRequestRecord,
  bizumRequestVerdict,
  type Cents,
} from '@comandes/domain';

import { hashToken, newId } from '../../auth/crypto.ts';
import type { Config } from '../../env.ts';
import { ApiProblem } from '../../http/problem.ts';
import { RedsysApiError } from '../../integrations/redsys/client.ts';
import type { BizumStart } from '../../integrations/redsys/payments.ts';
import { forgetExpiredBizumPhones, setBizumIdOper } from '../../integrations/redsys/refs.ts';
import { alarmTasks } from '../../room/alarms.ts';
import { type CommandContext, defineCommand, type PrepareContext } from '../../room/framework.ts';
import { customerByTokenHash, requireCustomer } from '../../room/handlers/customers.ts';
import type { RoomState } from '../../room/state.ts';
import { commitOrder } from '../orders/emit.ts';
import { findOrder, type OrderDoc, type PaymentDoc } from '../orders/store.ts';
import { ms } from '../orders/util.ts';
import { customersOrder, onlineAmount, PAY_LINK_RETURN_GRACE_MS, payLinkOrder, supersedePending } from './online.ts';
import { attemptDescription, attemptExpiry, attemptPayment, orderPageUrl, redirectView } from './page.ts';
import { type RedsysAttempt, requireRedsys, startRedsysAttempt } from './redsys.ts';

/**
 * Bizum from comandes' own page (docs/plan-bizum-rtp.md): `POST …/bizum-request` sends a request to pay for what the
 * order owes to the customer's mobile, through Redsys (`integrations/redsys/bizum.ts`), and they approve it in their
 * bank's app. The try is a Redsys try like any other: its row in D1 (`bizum` `request`), its payment with
 * `bizumRequest`, the same notification, query, polling (more often at first: `BIZUM_POLL_DELAYS_MS`) and refunds.
 *
 * What Bizum answers decides where the customer goes:
 * - sent: they approve it in their bank's app; the order's stream says when it's paid (or failed, or lapsed);
 * - Bizum wants its own confirmation (`BIZ00233`): Redsys's page, with the same order number and Bizum's id;
 * - their bank takes no requests to pay (`BIZ00202`), or requests can't be sent (refused, switched off): Redsys's page
 *   straight on Bizum, with their mobile filled in, as a new try (a refused start uses up its order number);
 * - not a Bizum number (`BIZ00009`): nothing is created, and the app offers another number or the card.
 *
 * Each request buzzes somebody's phone with the association's name on it, so they're bounded (`BIZUM_LIMITS`, the
 * domain): only for an order waiting for its payment, by its own customer or pay QR, a few per order, per customer and
 * per number. The limits read the room's `bizum_requests` (a keyed hash of the number, kept a day) and the requests on
 * their way in this isolate, reserved before any network call so two at once can't both slip through.
 */

/** The answer, as the contract has it. */
type BizumView = z.output<typeof BizumRequest>;
type RedirectReason = Extract<BizumView, { outcome: 'redirect' }>['reason'];

interface Reserved extends BizumRequestRecord {
  readonly id: string;
}

interface BizumPrepared {
  readonly amountCents: Cents;
  /** The request Bizum saw, for the limits: absent when none went out (requests switched off). */
  readonly record?: Reserved;
  readonly result:
    | { readonly kind: 'sent'; readonly attempt: RedsysAttempt }
    | { readonly kind: 'redirect'; readonly reason: RedirectReason; readonly attempt: RedsysAttempt }
    | { readonly kind: 'notBizum' };
}

// The limits' memory ------------------------------------------------------------------------------------------------

/** Requests on their way, per room: counted from before their network call until their row is written. */
const reservations = new WeakMap<RoomState, Map<string, Reserved>>();

function reserved(room: RoomState): Map<string, Reserved> {
  let map = reservations.get(room);
  if (map === undefined) {
    map = new Map();
    reservations.set(room, map);
  }
  return map;
}

// Between starting the request and writing its pending payment, an automatic collection must wait.
export function bizumInFlight(room: RoomState, orderId: string): boolean {
  return [...reserved(room).values()].some((record) => record.orderId === orderId);
}

const StoredRequest = z.object({
  id: z.string(),
  at: z.number(),
  doc: z
    .string()
    .transform((text): unknown => JSON.parse(text))
    .pipe(z.object({ orderId: z.string(), customerKey: z.string(), phoneKey: z.string(), sent: z.boolean() })),
});

/** The requests the limits read: the last day's, stored and on their way. */
function history(room: RoomState, nowMs: number): BizumRequestRecord[] {
  const stored = room.sql
    .all(StoredRequest, 'SELECT id, at, doc FROM bizum_requests WHERE at > ?', nowMs - BIZUM_HISTORY_MS)
    .map((row): BizumRequestRecord => ({ atMs: row.at, ...row.doc }));
  return [...stored, ...reserved(room).values()];
}

/** The oldest stored request's time, per room, for the sweep: read once, then kept up to date. */
const oldest = new WeakMap<RoomState, number | null>();

function oldestRequest(room: RoomState): number | null {
  const known = oldest.get(room);
  if (known !== undefined) return known;
  const row = room.sql.one(z.object({ at: z.number().nullable() }), 'SELECT min(at) AS at FROM bizum_requests');
  const at = row?.at ?? null;
  oldest.set(room, at);
  return at;
}

alarmTasks.bizumRequests = {
  name: 'bizumRequests',
  nextAt(host) {
    const at = oldestRequest(host.room);
    return at === null ? undefined : at + BIZUM_HISTORY_MS;
  },
  run(host, nowMs) {
    host.sql.exec('DELETE FROM bizum_requests WHERE at <= ?', nowMs - BIZUM_HISTORY_MS);
    oldest.delete(host.room);
    return Promise.resolve();
  },
};

// A terminal that refuses requests to pay -------------------------------------------------------------------------

/** How long a terminal that refused a request itself (`SIS0xxx`) is left alone: Bizum goes on Redsys's page. */
const REFUSAL_TTL_MS = 10 * 60_000;
const refusals = new Map<string, number>();

function terminalKey(config: Config): string {
  const redsys = config.redsys;
  return redsys === undefined ? '' : `${redsys.merchantCode}:${redsys.terminal}:${String(redsys.livemode)}`;
}

/** Whether Bizum requests can go out now: switched on, and the terminal hasn't just refused one. */
function requestsOn(config: Config, nowMs: number): boolean {
  if (config.redsys?.bizumRequest !== true) return false;
  return (refusals.get(terminalKey(config)) ?? 0) <= nowMs;
}

/** Forgets every terminal's refusal (tests). */
export function forgetBizumRefusals(): void {
  refusals.clear();
}

// A request ---------------------------------------------------------------------------------------------------------

const NOTIFICATIONS_PATH = '/v1/redsys/notifications';

async function prepareBizum(
  ctx: PrepareContext,
  doc: OrderDoc,
  input: { readonly phone: string; readonly returnUrl: string; readonly customerKey: string },
): Promise<BizumPrepared> {
  const amountCents = onlineAmount(ctx, doc, 'payment.bizum');
  const gateway = await requireRedsys(ctx);
  const phone = bizumPhone(input.phone);
  if (phone === undefined) {
    throw new ApiProblem('validation', {
      issues: [{ path: ['phone'], message: 'Not a mobile number Bizum takes.' }],
    });
  }
  const nowMs = Date.parse(ctx.now);
  // Mobiles kept for Bizum's page are cleared once their try expires; a failure here only delays it.
  await forgetExpiredBizumPhones(ctx.env.DB, ctx.now).catch((error: unknown) => {
    console.warn('Couldn’t clear expired Bizum mobiles', error);
  });
  const description = attemptDescription(ctx.room, doc.number);
  const attempt = (bizum: { readonly kind: 'page' | 'request'; readonly phone?: string }) =>
    startRedsysAttempt(ctx, gateway, {
      orderId: doc.id,
      paymentId: newId('payment'),
      amountCents,
      returnUrl: input.returnUrl,
      description,
      expiresAt: attemptExpiry(doc, nowMs),
      bizum,
    });
  const onPage = async (reason: RedirectReason): Promise<BizumPrepared['result']> => ({
    kind: 'redirect',
    reason,
    attempt: await attempt({ kind: 'page', phone }),
  });

  if (!requestsOn(ctx.config, nowMs)) return { amountCents, result: await onPage('unavailable') };

  const phoneKey = await hashToken(ctx.config.sessionPepper, `bizum-phone:${phone}`);
  // From here to the reservation nothing awaits, so two requests at once can't both pass the limits.
  const current = findOrder(ctx.room, doc.id);
  if (current?.version !== doc.version) throw new ApiProblem('conflict');
  const waiting = doc.payments.some((payment) => payment.bizumRequest === true && payment.status === 'pending');
  const next = { orderId: doc.id, customerKey: input.customerKey, phoneKey };
  const verdict = bizumRequestVerdict(history(ctx.room, nowMs), { ...next, waiting }, nowMs);
  if (!verdict.ok) {
    const seconds = Math.min(BIZUM_HISTORY_MS / 1000, Math.max(1, Math.ceil(verdict.retryAfterMs / 1000)));
    throw new ApiProblem('rateLimited', { retryAfterSeconds: seconds }, `Too many Bizum requests (${verdict.limit}).`);
  }
  const id = crypto.randomUUID();
  const record: Reserved = { id, atMs: nowMs, ...next, sent: false };
  reserved(ctx.room).set(id, record);

  const request = await attempt({ kind: 'request' });
  let start: BizumStart;
  try {
    start = await gateway.bizumRequest({
      order: request.order,
      amountCents,
      phone,
      merchantUrl: `${ctx.config.publicOrigin}${NOTIFICATIONS_PATH}`,
      merchantData: request.paymentId,
      description,
    });
  } catch (error) {
    if (error instanceof RedsysApiError && !error.unclear) throw error;
    // It may have gone out, whatever the error: the customer may get it, so the try waits for Redsys's word like a sent
    // one. Thrown, the app's own retry would send another.
    console.warn('A Bizum request may have gone out: waiting for Redsys’s word', { order: request.order, error });
    start = { kind: 'sent' };
  }
  const sent = { ...record, sent: start.kind === 'sent' };
  reserved(ctx.room).set(id, sent);
  switch (start.kind) {
    case 'sent':
      return { amountCents, record: sent, result: { kind: 'sent', attempt: request } };
    case 'backup':
      await setBizumIdOper(ctx.env.DB, request.ref, start.idOper);
      return { amountCents, record: sent, result: { kind: 'redirect', reason: 'backup', attempt: request } };
    case 'noRequestToPay':
      return { amountCents, record: sent, result: await onPage('noRequestToPay') };
    case 'notBizum':
      return { amountCents, record: sent, result: { kind: 'notBizum' } };
    case 'refused':
      console.warn('Bizum refused a request to pay: Redsys’s page instead', { order: request.order, code: start.code });
      if (start.terminal) refusals.set(terminalKey(ctx.config), nowMs + REFUSAL_TTL_MS);
      return { amountCents, record: sent, result: await onPage('unavailable') };
  }
}

/**
 * Records what the request made: the limits' row, and the try. A request that went out is recorded whatever happened
 * to the order meanwhile, since the customer may approve it: if it's paid, the order's rules settle it (a success on
 * an order that expired, or beyond what it owes, goes back as `overpaid`). A try on Redsys's page is the customer's
 * next step, so it's only recorded while the order still owes the same.
 */
function runBizum(ctx: CommandContext<BizumPrepared>, doc: OrderDoc, viaPayLink: boolean): BizumView {
  const { prepared } = ctx;
  const { result } = prepared;
  if (result.kind === 'redirect' && onlineAmount(ctx, doc, 'payment.bizum') !== result.attempt.amountCents) {
    throw new ApiProblem('amountChanged');
  }
  const { record } = prepared;
  if (record !== undefined) {
    const { id, atMs, orderId, customerKey, phoneKey, sent } = record;
    ctx.sql.exec(
      'INSERT OR REPLACE INTO bizum_requests (id, at, doc) VALUES (?, ?, ?)',
      id,
      atMs,
      JSON.stringify({ orderId, customerKey, phoneKey, sent }),
    );
    reserved(ctx.room).delete(id);
    const known = oldestRequest(ctx.room);
    oldest.set(ctx.room, known === null ? atMs : Math.min(known, atMs));
  }
  if (result.kind === 'notBizum') return { outcome: 'notBizum' };
  const { payments, superseded } = supersedePending(doc, ctx.nowMs);
  const tried = attemptPayment(ctx, doc, result.attempt, viaPayLink);
  const payment: PaymentDoc =
    result.kind === 'sent'
      ? { ...tried, bizumRequest: true, expiresAt: new Date(ctx.nowMs + BIZUM_REQUEST_TTL_MS).toISOString() }
      : tried;
  commitOrder(ctx, {
    before: doc,
    after: { ...doc, payments: [...payments, payment] },
    types: superseded ? ['payment.updated', 'payment.created'] : ['payment.created'],
    action: viaPayLink ? 'payment.payLink' : 'payment.online',
  });
  if (result.kind === 'redirect') {
    return { outcome: 'redirect', reason: result.reason, redirect: redirectView(payment) };
  }
  return {
    outcome: 'sent',
    paymentId: payment.id,
    amountCents: payment.amountCents,
    currency: 'eur',
    expiresAt: payment.expiresAt ?? new Date(ctx.nowMs + BIZUM_REQUEST_TTL_MS).toISOString(),
  };
}

const Phone = z.string().min(1).max(30);

/** `POST /events/{eventId}/orders/{orderId}/bizum-request`, by the order's customer. */
export const requestBizum = defineCommand({
  input: z.object({
    orderId: OrderIdSchema,
    phone: Phone,
    /** Already checked against the caller's app's origins by the Worker. */
    returnUrl: z
      .url({ protocol: /^https?$/u })
      .max(2000)
      .exactOptional(),
  }),
  access: { callers: ['customer'] },
  idempotent: true,
  prepare(ctx, input) {
    if (ctx.caller.kind !== 'customer') throw new ApiProblem('unauthorized');
    const doc = customersOrder(ctx.room, ctx.caller.tokenHash, input.orderId);
    const customer = customerByTokenHash(ctx.room.sql, ctx.caller.tokenHash);
    if (customer === undefined) throw new ApiProblem('unauthorized');
    const returnUrl = input.returnUrl ?? orderPageUrl(ctx.config.publicOrigin, ctx.room.event.slug, doc.id);
    return prepareBizum(ctx, doc, { phone: input.phone, returnUrl, customerKey: customer.id });
  },
  run(ctx, input) {
    const customer = requireCustomer(ctx);
    const doc = findOrder(ctx.room, input.orderId);
    if (doc?.customerId !== customer.id) throw new ApiProblem('notFound');
    return runBizum(ctx, doc, false);
  },
});

/** `POST /events/{eventId}/pay/{payToken}/bizum-request`: back to the customer app's pay page. */
export const payLinkBizum = defineCommand({
  input: z.object({
    phone: Phone,
    /** The pay page of this pay token, made by the Worker (it alone has the token). */
    returnUrl: z.url({ protocol: /^https?$/u }).max(2000),
  }),
  access: { callers: ['pay'] },
  idempotent: true,
  prepare(ctx, input) {
    if (ctx.caller.kind !== 'pay') throw new ApiProblem('unauthorized');
    const { doc } = payLinkOrder(ctx.room, ctx.caller.tokenHash, Date.parse(ctx.now));
    return prepareBizum(ctx, doc, {
      phone: input.phone,
      returnUrl: input.returnUrl,
      customerKey: `pay:${ctx.caller.tokenHash}`,
    });
  },
  run(ctx) {
    if (ctx.caller.kind !== 'pay') throw new ApiProblem('unauthorized');
    const { doc } = payLinkOrder(ctx.room, ctx.caller.tokenHash, ctx.nowMs);
    const view = runBizum(ctx, doc, true);
    // The pay page streams with the token while the customer approves, or comes back from Redsys's page to it: keep
    // the token until after either, never shorten it.
    const ends =
      view.outcome === 'sent' ? view.expiresAt : view.outcome === 'redirect' ? view.redirect.expiresAt : undefined;
    if (ends !== undefined) {
      const until = new Date(ms(ends) + PAY_LINK_RETURN_GRACE_MS).toISOString();
      ctx.sql.exec(
        'UPDATE pay_tokens SET expires_at = ? WHERE token_hash = ? AND expires_at < ?',
        until,
        ctx.caller.tokenHash,
        until,
      );
    }
    return view;
  },
});
