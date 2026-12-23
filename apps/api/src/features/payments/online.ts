import { z } from 'zod';

import { type OrderLineSummary, OrderId as OrderIdSchema, type PayLink, ReturnUrl } from '@comandes/contract';
import {
  activeLines,
  type Cents,
  ONLINE_MINIMUM_CENTS,
  type OrderId,
  type PaymentId,
  type PayToken,
} from '@comandes/domain';

import { hashToken, newId, sha256Hex, token } from '../../auth/crypto.ts';
import { sealForReplay } from '../../auth/sealed.ts';
import { ApiProblem } from '../../http/problem.ts';
import { type CommandContext, defineCommand, defineQuery, type PrepareContext } from '../../room/framework.ts';
import { customerByTokenHash, requireCustomer } from '../../room/handlers/customers.ts';
import type { RoomState } from '../../room/state.ts';
import { orderViews } from '../../room/views.ts';
import { targetOrder } from '../orders/commands.ts';
import { commitOrder } from '../orders/emit.ts';
import { decisionMoney, findOrder, type OrderDoc, orderView, type PaymentDoc } from '../orders/store.ts';
import { ms, opt } from '../orders/util.ts';
import { refuseWhileCharging } from './charging.ts';
import { eventProvider, paycometGateway, paymentsGateway, redsysAvailable } from './gateway.ts';
import { isLocked, isUnresolved, withoutCharge } from './lock.ts';
import {
  attemptDescription,
  attemptExpiry,
  attemptPayment,
  orderPageUrl,
  type PageAttempt,
  redirectView,
} from './page.ts';
import { requirePaycomet, reusableAttempt, startAttempt } from './paycomet.ts';
import { requireRedsys, startRedsysAttempt } from './redsys.ts';

/**
 * Paying on the customer's own phone (Stripe.js, the deferred-intent flow): for the order's own customer
 * (`POST …/orders/{orderId}/online-payment`), or for whoever holds a member's pay QR
 * (`POST …/pay/{payToken}/online-payment`). Either way it "creates or reuses" a PaymentIntent for what the order
 * still owes: a pending one for exactly that amount is handed out again; otherwise a new one is created (in
 * `prepare`) and any older pending one is cancelled, so a customer never pays twice by reloading.
 *
 * A pay token (`ptk_`, stored hashed in `pay_tokens`) reaches only its order, only to pay it, for 15 minutes (longer
 * once PAYCOMET's page is started from it: `PAY_LINK_RETURN_GRACE_MS`); once that balance is paid the link is spent.
 *
 * On a bank's page instead (ADR 0015, 0017): `POST …/payment-redirect`, for the order's customer or a pay token, makes
 * a try on the event's bank: PAYCOMET's "creates or reuses" (`./paycomet.ts`) the same way; Redsys's is always new,
 * since Redsys refuses an order number twice (`./redsys.ts`). Only while the event's provider is that bank; otherwise
 * `paymentProviderChanged` sends the app to Stripe. Any provider's new try supersedes any pending one of another: the
 * old one is cancelled here (and at Stripe, by the outbox; the banks can't cancel).
 */

export const PAY_LINK_TTL_MS = 15 * 60 * 1000;

/**
 * How long a pay token outlives the PAYCOMET page started from it: the customer comes back from that page to the pay
 * page, which needs the token (and so does its stream). Starting a page extends the token to its expiry plus this.
 */
export const PAY_LINK_RETURN_GRACE_MS = 10 * 60 * 1000;

interface OnlinePlan {
  readonly amountCents: Cents;
  /** A pending PaymentIntent for exactly this amount, to hand out again. */
  readonly reuse?: PaymentDoc;
}

/** What a payment on the customer's phone would be for now: what the order still owes. Every way of paying asks here. */
export function onlineAmount(
  { room, now }: { readonly room: RoomState; readonly now: string },
  doc: OrderDoc,
  command: string,
): Cents {
  if (doc.status === 'cancelled' || doc.status === 'expired') {
    throw new ApiProblem('invalidTransition', { orderId: doc.id, orderStatus: doc.status, command });
  }
  if (room.status !== 'open' && doc.status !== 'awaitingPayment') {
    throw new ApiProblem('eventNotOpen', { eventStatus: room.status });
  }
  const amountCents = decisionMoney(doc).balanceCents;
  if (amountCents === 0) {
    throw new ApiProblem('invalidTransition', { orderId: doc.id, orderStatus: doc.status, command });
  }
  if (amountCents < ONLINE_MINIMUM_CENTS) throw new ApiProblem('amountTooLow', { minimumCents: ONLINE_MINIMUM_CENTS });
  refuseWhileCharging(doc, ms(now));
  return amountCents;
}

/**
 * Marks the pending phone payments cancelled (a new attempt supersedes them); the outbox cancels Stripe's. One being
 * charged stays: a Bizum request already sent is recorded whatever happened meanwhile, and Redsys has yet to say.
 */
export function supersedePending(
  doc: OrderDoc,
  nowMs: number,
): { readonly payments: PaymentDoc[]; readonly superseded: boolean } {
  const gives = (payment: PaymentDoc) =>
    payment.method === 'customerPhone' && payment.status === 'pending' && !isLocked(payment, nowMs);
  const superseded = doc.payments.some(gives);
  const payments = doc.payments.map((payment): PaymentDoc => {
    if (!gives(payment)) return payment;
    return {
      ...(isUnresolved(payment) ? withoutCharge(payment) : payment),
      status: 'cancelled',
      ...(payment.stripePaymentIntentId === undefined ? {} : { stripeCancel: 'pending' }),
    };
  });
  return { payments, superseded };
}

/** What an online payment would be for now. */
function onlinePlan(ctx: { readonly room: RoomState; readonly now: string }, doc: OrderDoc): OnlinePlan {
  const amountCents = onlineAmount(ctx, doc, 'payment.online');
  const reuse = doc.payments.find(
    (payment) =>
      payment.method === 'customerPhone' &&
      payment.status === 'pending' &&
      payment.amountCents === amountCents &&
      payment.clientSecret !== undefined,
  );
  return { amountCents, ...opt('reuse', reuse) };
}

interface OnlinePrepared {
  readonly paymentId: PaymentId;
  readonly intent?: { readonly id: string; readonly clientSecret: string; readonly amountCents: Cents };
}

async function prepareOnline(ctx: PrepareContext, doc: OrderDoc): Promise<OnlinePrepared> {
  const plan = onlinePlan(ctx, doc);
  if (plan.reuse !== undefined) return { paymentId: plan.reuse.id };
  const gateway = paymentsGateway(ctx.env, ctx.config);
  if (gateway === undefined) {
    throw new ApiProblem('paymentProviderUnavailable', {}, 'Online payments are not set up for this environment.');
  }
  const paymentId = newId('payment');
  const intent = await gateway.createOnlineIntent({
    eventId: ctx.room.eventId,
    orderId: doc.id,
    paymentId,
    amountCents: plan.amountCents,
    ...opt('orderNumber', doc.number),
    description: `${ctx.room.event.name} · comanda${doc.number === undefined ? '' : ` ${String(doc.number)}`}`,
    idempotencyKey: paymentId,
  });
  return { paymentId, intent: { id: intent.id, clientSecret: intent.clientSecret, amountCents: plan.amountCents } };
}

/** Records the new PaymentIntent (cancelling older pending ones), or hands out the one to reuse. */
function runOnline(ctx: CommandContext<OnlinePrepared>, doc: OrderDoc, viaPayLink: boolean) {
  const plan = onlinePlan(ctx, doc);
  const { prepared } = ctx;
  const reuse = plan.reuse;
  if (reuse?.clientSecret !== undefined && (prepared.intent === undefined || reuse.id === prepared.paymentId)) {
    return {
      paymentId: reuse.id,
      clientSecret: reuse.clientSecret,
      amountCents: reuse.amountCents,
      currency: 'eur' as const,
    };
  }
  const { intent } = prepared;
  if (intent?.amountCents !== plan.amountCents) {
    throw new ApiProblem('amountChanged');
  }
  const { payments, superseded: cancelledOthers } = supersedePending(doc, ctx.nowMs);
  const payment: PaymentDoc = {
    id: prepared.paymentId,
    orderId: doc.id,
    method: 'customerPhone',
    amountCents: intent.amountCents,
    status: 'pending',
    createdAt: ctx.now,
    stripePaymentIntentId: intent.id,
    clientSecret: intent.clientSecret,
    ...(viaPayLink ? { viaPayLink: true } : {}),
  };
  commitOrder(ctx, {
    before: doc,
    after: { ...doc, payments: [...payments, payment] },
    types: cancelledOthers ? ['payment.updated', 'payment.created'] : ['payment.created'],
    action: viaPayLink ? 'payment.payLink' : 'payment.online',
  });
  return {
    paymentId: payment.id,
    clientSecret: intent.clientSecret,
    amountCents: intent.amountCents,
    currency: 'eur' as const,
  };
}

export function customersOrder(room: RoomState, tokenHash: string, orderId: OrderId): OrderDoc {
  const customer = customerByTokenHash(room.sql, tokenHash);
  if (customer === undefined) throw new ApiProblem('unauthorized', {}, 'Unknown customer token for this event.');
  const doc = findOrder(room, orderId);
  if (doc?.customerId !== customer.id) throw new ApiProblem('notFound');
  return doc;
}

/** `POST /events/{eventId}/orders/{orderId}/online-payment`, by the order's customer. */
export const createOnline = defineCommand({
  input: z.object({ orderId: OrderIdSchema }),
  access: { callers: ['customer'] },
  idempotent: true,
  prepare(ctx, input) {
    if (ctx.caller.kind !== 'customer') throw new ApiProblem('unauthorized');
    return prepareOnline(ctx, customersOrder(ctx.room, ctx.caller.tokenHash, input.orderId));
  },
  run(ctx, input) {
    const customer = requireCustomer(ctx);
    const doc = findOrder(ctx.room, input.orderId);
    if (doc?.customerId !== customer.id) throw new ApiProblem('notFound');
    return runOnline(ctx, doc, false);
  },
});

// PAYCOMET's page ---------------------------------------------------------------------------------------------------

interface RedirectPrepared {
  readonly returnHash: string;
  /** The new attempt, unless `prepare` found a pending one to hand out again. */
  readonly attempt?: PageAttempt;
}

async function prepareRedirect(
  ctx: PrepareContext,
  doc: OrderDoc,
  returnUrl: string,
  /** The customer asked to keep the card they pay with (only their own order's, never a pay QR's). */
  saveCard = false,
): Promise<RedirectPrepared> {
  const amountCents = onlineAmount(ctx, doc, 'payment.redirect');
  if (eventProvider(ctx.room.event, ctx.config) === 'redsys') {
    const gateway = await requireRedsys(ctx);
    const attempt = await startRedsysAttempt(ctx, gateway, {
      orderId: doc.id,
      paymentId: newId('payment'),
      amountCents,
      returnUrl,
      description: attemptDescription(ctx.room, doc.number),
      expiresAt: attemptExpiry(doc, Date.parse(ctx.now)),
      ...(saveCard && ctx.config.redsys?.savedCards === true ? { card: { kind: 'save' } } : {}),
    });
    return { returnHash: attempt.returnHash, attempt };
  }
  // PAYCOMET, or a refusal that sends the app to Stripe.
  const gateway = requirePaycomet(ctx);
  const returnHash = await sha256Hex(returnUrl);
  const reuse = reusableAttempt(doc, amountCents, returnHash, Date.parse(ctx.now));
  if (reuse !== undefined) return { returnHash };
  const attempt = await startAttempt(ctx, gateway, {
    orderId: doc.id,
    paymentId: newId('payment'),
    amountCents,
    returnUrl,
    description: attemptDescription(ctx.room, doc.number),
  });
  return { returnHash, attempt };
}

/** Records the new attempt (superseding pending ones), or hands out the one to reuse. */
function runRedirect(ctx: CommandContext<RedirectPrepared>, doc: OrderDoc, viaPayLink: boolean) {
  const amountCents = onlineAmount(ctx, doc, 'payment.redirect');
  const { prepared } = ctx;
  const reuse = reusableAttempt(doc, amountCents, prepared.returnHash, ctx.nowMs);
  if (reuse !== undefined && (prepared.attempt === undefined || reuse.id === prepared.attempt.paymentId)) {
    return redirectView(reuse);
  }
  const { attempt } = prepared;
  if (attempt?.amountCents !== amountCents) {
    throw new ApiProblem('amountChanged');
  }
  const { payments, superseded } = supersedePending(doc, ctx.nowMs);
  const payment = attemptPayment(ctx, doc, attempt, viaPayLink);
  commitOrder(ctx, {
    before: doc,
    after: { ...doc, payments: [...payments, payment] },
    types: superseded ? ['payment.updated', 'payment.created'] : ['payment.created'],
    action: viaPayLink ? 'payment.payLink' : 'payment.online',
  });
  return redirectView(payment);
}

/** `POST /events/{eventId}/orders/{orderId}/payment-redirect`, by the order's customer. */
export const createRedirect = defineCommand({
  input: z.object({
    orderId: OrderIdSchema,
    /** Already checked against the caller's app's origins by the Worker. */
    returnUrl: ReturnUrl.exactOptional(),
    saveCard: z.boolean().exactOptional(),
  }),
  access: { callers: ['customer'] },
  idempotent: true,
  prepare(ctx, input) {
    if (ctx.caller.kind !== 'customer') throw new ApiProblem('unauthorized');
    const doc = customersOrder(ctx.room, ctx.caller.tokenHash, input.orderId);
    const returnUrl = input.returnUrl ?? orderPageUrl(ctx.config.publicOrigin, ctx.room.event.slug, doc.id);
    return prepareRedirect(ctx, doc, returnUrl, input.saveCard === true);
  },
  run(ctx, input) {
    const customer = requireCustomer(ctx);
    const doc = findOrder(ctx.room, input.orderId);
    if (doc?.customerId !== customer.id) throw new ApiProblem('notFound');
    return runRedirect(ctx, doc, false);
  },
});

// Pay links --------------------------------------------------------------------------------------------------------

const PayTokenRow = z.object({ order_id: OrderIdSchema, expires_at: z.string() });

/** The order a pay token reaches while it's valid, or `undefined`. */
function validPayLink(
  room: RoomState,
  tokenHash: string,
  nowMs: number,
): { doc: OrderDoc; expiresAt: string } | undefined {
  const row = room.sql.one(PayTokenRow, 'SELECT order_id, expires_at FROM pay_tokens WHERE token_hash = ?', tokenHash);
  if (row === undefined || ms(row.expires_at) <= nowMs) return undefined;
  const doc = findOrder(room, row.order_id);
  return doc === undefined ? undefined : { doc, expiresAt: row.expires_at };
}

/** The order a pay token reaches, while it's valid. */
export function payLinkOrder(room: RoomState, tokenHash: string, nowMs: number): { doc: OrderDoc; expiresAt: string } {
  const link = validPayLink(room, tokenHash, nowMs);
  if (link === undefined) throw new ApiProblem('notFound', {}, 'This pay link has expired.');
  return link;
}

// The pay page's stream (`GET …/customers/me/stream` with the pay token): just this order, as its customer sees it.
orderViews.payLinkOrder = (room, tokenHash, nowMs) => {
  const link = validPayLink(room, tokenHash, nowMs);
  return link === undefined ? undefined : orderView(link.doc, 'customer');
};

/** «QR per pagar»: a pay token for what the order still owes. */
export const createPayLink = defineCommand({
  input: z.object({ orderId: OrderIdSchema }),
  access: { callers: ['member'], action: 'payment.take', target: (input) => input.orderId },
  async prepare(ctx) {
    // The pay page pays with Stripe, or on the event's bank's page while it's set up.
    const provider = eventProvider(ctx.room.event, ctx.config);
    const bankPage =
      (provider === 'paycomet' && paycometGateway(ctx.env, ctx.config) !== undefined) ||
      (provider === 'redsys' && redsysAvailable(ctx.config));
    if (paymentsGateway(ctx.env, ctx.config) === undefined && !bankPage) {
      throw new ApiProblem('featureDisabled', { feature: 'onlinePayments' });
    }
    const value: PayToken = token('pay');
    const pepper = ctx.config.sessionPepper;
    const url = `${ctx.config.publicOrigin}/${ctx.room.event.slug}/pagar/${value}`;
    const key = ctx.idempotencyKey;
    return {
      token: value,
      tokenHash: await hashToken(pepper, value),
      url,
      // For the idempotency record (S7): the token, and the link that carries it, kept sealed.
      ...(key === undefined
        ? {}
        : {
            replay: {
              payToken: await sealForReplay(pepper, key, value),
              url: await sealForReplay(pepper, key, url),
            },
          }),
    };
  },
  run(ctx, input) {
    const doc = targetOrder(ctx, input.orderId);
    if (doc.status === 'cancelled' || doc.status === 'expired' || decisionMoney(doc).balanceCents === 0) {
      throw new ApiProblem('invalidTransition', {
        orderId: doc.id,
        orderStatus: doc.status,
        command: 'payLink.create',
      });
    }
    // Neither provider takes less than 0,50 €: say so now, not on the customer's phone.
    if (decisionMoney(doc).balanceCents < ONLINE_MINIMUM_CENTS) {
      throw new ApiProblem('amountTooLow', { minimumCents: ONLINE_MINIMUM_CENTS });
    }
    const expiresAt = new Date(ctx.nowMs + PAY_LINK_TTL_MS).toISOString();
    ctx.sql.exec(
      'INSERT INTO pay_tokens (token_hash, order_id, expires_at) VALUES (?, ?, ?)',
      ctx.prepared.tokenHash,
      doc.id,
      expiresAt,
    );
    return { payToken: ctx.prepared.token, url: ctx.prepared.url, expiresAt };
  },
  recordAs: (output, prepared) => ({
    ...output,
    payToken: prepared.replay?.payToken ?? '',
    url: prepared.replay?.url ?? '',
  }),
});

type LineSummary = z.output<typeof OrderLineSummary>;

/** `GET /events/{eventId}/pay/{payToken}`: what the pay QR shows. */
export const getPayLink = defineQuery({
  input: z.object({}),
  access: { callers: ['pay'] },
  run(ctx): z.output<typeof PayLink> {
    if (ctx.caller.kind !== 'pay') throw new ApiProblem('unauthorized');
    const { doc, expiresAt } = payLinkOrder(ctx.room, ctx.caller.tokenHash, Date.parse(ctx.now));
    const lines = activeLines(doc).map((line): LineSummary =>
      line.kind === 'customAmount'
        ? {
            id: line.id,
            name: line.description,
            optionNames: [],
            lineName: { one: line.description, other: line.description },
            otherPicks: [],
            quantity: line.quantity,
            totalCents: line.totalCents,
            giveAway: line.giveAway !== undefined,
          }
        : {
            id: line.id,
            name: line.productName,
            ...opt('variantName', line.variantName),
            optionNames: line.options.map((option) => option.name),
            lineName: line.lineName,
            otherPicks: [...line.otherPicks],
            ...opt('priceLabel', line.priceLabel),
            quantity: line.quantity,
            totalCents: line.totalCents,
            giveAway: line.giveAway !== undefined,
            ...opt('illustration', line.illustration),
          },
    );
    return {
      eventId: ctx.room.eventId,
      orderId: doc.id,
      ...opt('number', doc.number),
      status: doc.status,
      balanceCents: decisionMoney(doc).balanceCents,
      currency: 'eur',
      lines,
      expiresAt,
      ...(doc.payments.some((payment) => isLocked(payment, ms(ctx.now))) ? { confirming: true } : {}),
    };
  },
});

/** `POST /events/{eventId}/pay/{payToken}/online-payment`. */
export const payPayLink = defineCommand({
  input: z.object({}),
  access: { callers: ['pay'] },
  idempotent: true,
  prepare(ctx) {
    if (ctx.caller.kind !== 'pay') throw new ApiProblem('unauthorized');
    return prepareOnline(ctx, payLinkOrder(ctx.room, ctx.caller.tokenHash, Date.parse(ctx.now)).doc);
  },
  run(ctx) {
    if (ctx.caller.kind !== 'pay') throw new ApiProblem('unauthorized');
    const { doc } = payLinkOrder(ctx.room, ctx.caller.tokenHash, ctx.nowMs);
    return runOnline(ctx, doc, true);
  },
});

/** A page may outlive the token (made up to 15 minutes ago): keeps the token until after it, never shortens it. */
export function extendPayLink(
  ctx: Pick<CommandContext<unknown>, 'sql'>,
  tokenHash: string,
  pageExpiresAt: string,
): void {
  const until = new Date(ms(pageExpiresAt) + PAY_LINK_RETURN_GRACE_MS).toISOString();
  ctx.sql.exec('UPDATE pay_tokens SET expires_at = ? WHERE token_hash = ? AND expires_at < ?', until, tokenHash, until);
}

/** `POST /events/{eventId}/pay/{payToken}/payment-redirect`: back to the customer app's pay page. */
export const payLinkRedirect = defineCommand({
  input: z.object({
    /** The pay page of this pay token, made by the Worker (it alone has the token). */
    returnUrl: z.url({ protocol: /^https?$/u }).max(2000),
  }),
  access: { callers: ['pay'] },
  idempotent: true,
  prepare(ctx, input) {
    if (ctx.caller.kind !== 'pay') throw new ApiProblem('unauthorized');
    return prepareRedirect(ctx, payLinkOrder(ctx.room, ctx.caller.tokenHash, Date.parse(ctx.now)).doc, input.returnUrl);
  },
  run(ctx) {
    if (ctx.caller.kind !== 'pay') throw new ApiProblem('unauthorized');
    const { doc } = payLinkOrder(ctx.room, ctx.caller.tokenHash, ctx.nowMs);
    const view = runRedirect(ctx, doc, true);
    extendPayLink(ctx, ctx.caller.tokenHash, view.expiresAt);
    return view;
  },
});
