import { z } from 'zod';

import type { Cents, OrderId, PaymentId } from '@comandes/domain';

import { sha256Hex } from '../../auth/crypto.ts';
import { ApiProblem } from '../../http/problem.ts';
import { outcomeOf, type RedsysPayments } from '../../integrations/redsys/payments.ts';
import {
  type CardIntent,
  findByRedsysOrder,
  insertRedsysRef,
  newRedsysOrder,
  newRedsysRef,
} from '../../integrations/redsys/refs.ts';
import { alarmTasks } from '../../room/alarms.ts';
import { type CommandContext, defineCommand, defineQuery, type PrepareContext } from '../../room/framework.ts';
import { findOrder, type OrderDoc, type PaymentDoc } from '../orders/store.ts';
import { refusalIsFinal, stillToPay } from './charging.ts';
import { redsysGateway, redsysWorks, stripeOnlineAvailable } from './gateway.ts';
import { KeptCard, keepCard, savedCardOf } from './kept-cards.ts';
import { CHARGING_MS, chargingFor, HOLD_MS, isUnresolved, withoutCharge } from './lock.ts';
import {
  applyOutcome,
  applyRefund,
  BIZUM_LAPSED_MS,
  changePayment,
  findAttempt,
  Outcome,
  type PageAttempt,
  pageFallback,
  type PageSpec,
  pollTask,
  polledExtra,
  providerChanged,
  requirePageProvider,
  returnedExtra,
  Where,
} from './page.ts';

/**
 * Paying on Redsys's page (ADR 0017), in the room, over the rules every bank's page shares (`./page.ts`):
 * - which provider a request for Redsys gets (`requireRedsys`): the event's must be Redsys, it must be set up, and
 *   Redsys must take our key (the probe, at most every 10 minutes); otherwise Stripe takes it;
 * - a try (`startRedsysAttempt`, in a command's `prepare`): a new row in D1 with our key and a new Redsys order number.
 *   Nothing is asked of Redsys: comandes' page (`/v1/redsys/pay/{ref}`) signs the form and the customer's browser
 *   posts it. A try is never handed out again: Redsys refuses an order number twice, so each call makes a new one;
 * - what Redsys says (`payments.redsysUpdated`, as the system): its notification, the customer's return (with the
 *   signed fields, or the query's answer), and the alarm's polling (`redsysPolls`).
 */

export const REDSYS: PageSpec = {
  provider: 'redsys',
  label: 'Redsys',
  orderField: 'redsysOrder',
  notifiedField: 'redsysNotified',
  panelNote: 'Fet al portal de Redsys',
};

const REDSYS_COMMAND = 'payments.redsysUpdated';

/**
 * The Redsys calls for a request that asked for Redsys, or the problem that sends it elsewhere. A key Redsys refuses
 * counts as Redsys being unavailable, so Stripe takes the payment.
 */
export async function requireRedsys(
  ctx: Pick<PrepareContext, 'room' | 'env' | 'config' | 'now'>,
): Promise<RedsysPayments> {
  const gateway = requirePageProvider(ctx, 'redsys', redsysGateway(ctx.env, ctx.config));
  if (!(await redsysWorks(ctx.config, gateway, Date.parse(ctx.now)))) throw pageFallback(ctx.config, 'unavailable');
  return gateway;
}

/**
 * Makes a try: its row in D1 (our key, a new Redsys order number, the amount, where to come back to), so comandes'
 * page can sign its form and Redsys's notification finds the event. If it can't be written, nothing is created and
 * Stripe takes the payment (`paymentProviderChanged`, `unavailable`), or `paymentProviderUnavailable` with Stripe off.
 */
export async function startRedsysAttempt(
  ctx: PrepareContext,
  gateway: RedsysPayments,
  input: {
    readonly orderId: OrderId;
    readonly paymentId: PaymentId;
    readonly amountCents: Cents;
    readonly returnUrl: string;
    readonly description: string;
    /** Until when comandes' page posts the form (`attemptExpiry`). */
    readonly expiresAt: string;
    /** A Bizum try (migration 0013): Redsys's page on Bizum with the mobile filled in, or a request to pay. */
    readonly bizum?: { readonly kind: 'page' | 'request'; readonly phone?: string };
    /** A kept card's part (migration 0015): keep the card paid with, or pay with one kept. */
    readonly card?: CardIntent;
    /** The order number the card form was opened with (ADR 0021): it must be this one, and never used before. */
    readonly redsysOrder?: string;
  },
): Promise<RedsysAttempt> {
  const ref = newRedsysRef();
  const returnHash = await sha256Hex(input.returnUrl);
  const row = {
    ref,
    eventId: ctx.room.eventId,
    orderId: input.orderId,
    paymentId: input.paymentId,
    amountCents: input.amountCents,
    description: input.description,
    returnUrl: input.returnUrl,
    expiresAt: input.expiresAt,
    createdAt: ctx.now,
    ...(input.bizum === undefined
      ? {}
      : {
          bizum: input.bizum.kind,
          ...(input.bizum.kind === 'page' && input.bizum.phone !== undefined ? { bizumPhone: input.bizum.phone } : {}),
        }),
    ...(input.card === undefined ? {} : { card: input.card }),
  };
  let redsysOrder = input.redsysOrder ?? newRedsysOrder();
  let url: string;
  try {
    url = gateway.pageUrl(ref);
    try {
      await insertRedsysRef(ctx.env.DB, ctx.config.sessionPepper, { ...row, redsysOrder });
    } catch (clash) {
      if (input.redsysOrder !== undefined) {
        const used = await findByRedsysOrder(ctx.env.DB, ctx.config.sessionPepper, redsysOrder);
        if (used !== undefined) {
          throw new ApiProblem('validation', {
            issues: [{ path: ['body', 'form'], message: 'This card form was used already' }],
          });
        }
        throw clash;
      }
      // An order number already used (one in 2^54) breaks UNIQUE: once more with another.
      console.warn('A Redsys try couldn’t be written; trying another order number', { ref, clash });
      redsysOrder = newRedsysOrder();
      await insertRedsysRef(ctx.env.DB, ctx.config.sessionPepper, { ...row, redsysOrder });
    }
  } catch (error) {
    if (error instanceof ApiProblem) throw error;
    console.error('A Redsys try couldn’t be written', { ref, error });
    if (stripeOnlineAvailable(ctx.config)) throw providerChanged('unavailable');
    throw new ApiProblem(
      'paymentProviderUnavailable',
      { retryAfterSeconds: 5 },
      'Redsys can’t take payments right now.',
    );
  }
  return {
    provider: 'redsys',
    paymentId: input.paymentId,
    order: redsysOrder,
    url,
    amountCents: input.amountCents,
    returnHash,
    ref,
  };
}

/** A Redsys try, with our key for it (its row in D1). */
export interface RedsysAttempt extends PageAttempt {
  readonly ref: string;
}

// What Redsys says -------------------------------------------------------------------------------------------------

const RedsysWhere = {
  ...Where,
  /** Redsys's order number: it must be the payment's own, so nothing else can name our payment. */
  redsysOrder: z.string().min(4).max(12),
};

export const redsysUpdated = defineCommand({
  input: z.discriminatedUnion('kind', [
    /** A payment's result (`Ds_TransactionType` 0), from Redsys's notification. */
    z.object({
      kind: z.literal('authorization'),
      ...RedsysWhere,
      ...Outcome.shape,
      /** How it was paid on the page (`Ds_ProcessedPayMethod`). */
      payMethod: z.string().max(10).exactOptional(),
      /** The card the try asked to keep (`saveCard`), when it was paid. */
      card: KeptCard.exactOptional(),
    }),
    /** A refund Redsys notified (`Ds_TransactionType` 3, `Ds_Response` 0900). */
    z.object({
      kind: z.literal('refund'),
      ...RedsysWhere,
      response: z.enum(['OK', 'KO']),
      amountCents: z.int().min(0),
    }),
    /**
     * The customer came back from the page; with its final state when there was one: the return's signed fields, or
     * the query's answer.
     */
    z.object({
      kind: z.literal('returned'),
      ...RedsysWhere,
      result: z.enum(['ok', 'ko']),
      outcome: Outcome.exactOptional(),
      card: KeptCard.exactOptional(),
    }),
    /** The alarm asked the query; with its answer when it was final. */
    z.object({ kind: z.literal('polled'), ...RedsysWhere, outcome: Outcome.exactOptional() }),
    /** Redsys's answer to the call that ends a bank's check (`integrations/redsys/check.ts`): the last word on it. */
    z.object({ kind: z.literal('checked'), ...RedsysWhere, outcome: Outcome, card: KeptCard.exactOptional() }),
  ]),
  access: { callers: [] },
  run(ctx, input) {
    const { doc, payment } = findAttempt(
      REDSYS,
      findOrder(ctx.room, input.orderId),
      input.paymentId,
      input.redsysOrder,
    );
    /** What Redsys told us, unless it's a refusal that isn't its last word (`refusalIsFinal`). */
    const heard = (outcome: Outcome | undefined): Outcome | undefined =>
      outcome?.response === 'KO' && !refusalIsFinal(payment, ctx.nowMs) ? undefined : outcome;
    switch (input.kind) {
      case 'authorization': {
        const {
          kind: _kind,
          orderId: _orderId,
          paymentId: _paymentId,
          redsysOrder: _order,
          payMethod,
          card,
          ...outcome
        } = input;
        const extra = payMethod === undefined ? {} : { payMethod };
        const changed = applyOutcome(ctx, REDSYS, doc, payment, heard(outcome), extra, 'notification');
        keepPaidCard(ctx, doc, payment.id, card);
        return { changed };
      }
      case 'returned': {
        const changed = applyOutcome(
          ctx,
          REDSYS,
          doc,
          payment,
          heard(input.outcome),
          returnedExtra(payment, input.result),
          'return',
        );
        keepPaidCard(ctx, doc, payment.id, input.card);
        return { changed };
      }
      case 'checked': {
        const changed = applyOutcome(ctx, REDSYS, doc, payment, input.outcome, { payMethod: '3' }, 'return');
        keepPaidCard(ctx, doc, payment.id, input.card);
        return { changed };
      }
      case 'polled': {
        const outcome = heard(input.outcome);
        // Redsys's query can't say anything, and the customer has waited long enough: they may pay another way. The try
        // keeps being asked about, at the usual times.
        if (outcome === undefined && (chargingFor(payment, ctx.nowMs) ?? 0) >= HOLD_MS) {
          changePayment(ctx, doc, withoutCharge(payment), 'payment.redsys.released');
          return { changed: false };
        }
        // Settled: what comes next is asked at any payment's times, not a charge's (`withoutCharge`).
        const extra = outcome !== undefined && isUnresolved(payment) ? {} : polledExtra(payment, ctx.nowMs);
        return { changed: applyOutcome(ctx, REDSYS, doc, payment, outcome, extra, 'poll') };
      }
      case 'refund':
        return { changed: applyRefund(ctx, REDSYS, doc, payment, input) };
    }
  },
});

/** Keeps the card a paid try asked to keep, for the order's customer. */
export function keepPaidCard(
  ctx: CommandContext<unknown>,
  before: OrderDoc,
  paymentId: PaymentId,
  card: KeptCard | undefined,
): void {
  if (card === undefined || before.customerId === undefined) return;
  const paid = findOrder(ctx.room, before.id)?.payments.find((candidate) => candidate.id === paymentId);
  if (paid?.status === 'succeeded') keepCard(ctx, before.customerId, card, paid.createdAt);
}

/**
 * Whether a try is still the one to pay: its payment pending, not superseded by a newer try (any provider's), not
 * cancelled with an expired order, and the order still owing it (`stillToPay`: a member may have taken cash meanwhile).
 * comandes' page asks before it posts a form, so a page left open in an old tab can't send the customer to pay a try
 * that's no longer current (it'd be refunded as `overpaid` if they did).
 */
export const redsysTryCurrent = defineQuery({
  input: z.object({ ...RedsysWhere, savedAt: z.string().exactOptional() }),
  access: { callers: [] },
  run(ctx, input) {
    const order = findOrder(ctx.room, input.orderId);
    const payment = order?.payments.find(
      (candidate) => candidate.id === input.paymentId && candidate.redsysOrder === input.redsysOrder,
    );
    if (order === undefined || payment === undefined || !stillToPay(order, payment) || isUnresolved(payment)) {
      return { current: false };
    }
    if (input.savedAt === undefined) return { current: true };
    if (ctx.room.status !== 'open' || ctx.config.redsys?.savedCards !== true || order.customerId === undefined) {
      return { current: false };
    }
    const kept = savedCardOf(ctx.sql, order.customerId, Date.parse(ctx.now));
    if (kept?.savedAt !== input.savedAt) return { current: false };
    return { current: true, card: { kind: 'use' as const, reference: kept.reference, cofTxnid: kept.cofTxnid } };
  },
});

/** Where a try stands for a customer coming back: `confirming` goes to «Confirmant…», never to «No s'ha pogut pagar». */
export const redsysTryState = defineQuery({
  input: z.object(RedsysWhere),
  access: { callers: [] },
  run(ctx, input): { readonly state: 'paid' | 'confirming' | 'open' } {
    const payment = findOrder(ctx.room, input.orderId)?.payments.find((candidate) => candidate.id === input.paymentId);
    if (payment?.status === 'succeeded') return { state: 'paid' };
    return { state: payment !== undefined && isUnresolved(payment) ? 'confirming' : 'open' };
  },
});

// Polling -----------------------------------------------------------------------------------------------------------

alarmTasks.redsysPolls = pollTask(REDSYS, 'redsysPolls', REDSYS_COMMAND, async (host, order, { payment, nowMs }) => {
  const gateway = redsysGateway(host.env, host.config);
  if (gateway === undefined) return undefined;
  try {
    return outcomeOf(await gateway.status(order), payment.amountCents) ?? lapsed(payment, nowMs);
  } catch (error) {
    console.warn('The Redsys query failed while polling', { order, error });
    return undefined;
  }
});

/**
 * A Bizum request to pay that Redsys still calls unfinished once Bizum has stopped waiting (4 minutes, and some
 * slack): the customer didn't approve it in time. It fails here, so the order page offers another try; if Redsys
 * says it was paid after all, that still counts (an OK wins over a KO).
 */
function lapsed(payment: PaymentDoc, nowMs: number): Outcome | undefined {
  // A charge Redsys still knows nothing of, or has left unfinished, long after we asked: it never got it, or its answer
  // (a check we never saw) was lost. Nothing was taken, and nothing will be.
  if ((chargingFor(payment, nowMs) ?? 0) >= CHARGING_MS) {
    return { response: 'KO', lapsed: true, failureReason: 'Redsys no ha arribat a fer el cobrament' };
  }
  if (payment.bizumRequest !== true || payment.status !== 'pending') return undefined;
  if (nowMs - Date.parse(payment.createdAt) < BIZUM_LAPSED_MS) return undefined;
  return { response: 'KO', lapsed: true, failureReason: "Bizum: no s'ha acceptat a temps" };
}
