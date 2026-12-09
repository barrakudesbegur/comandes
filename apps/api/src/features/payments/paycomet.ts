import { z } from 'zod';

import { type Cents, cents, formatEur, type OrderId, type PaymentId } from '@comandes/domain';

import { sha256Hex } from '../../auth/crypto.ts';
import { toPaycometProblem } from '../../integrations/paycomet/client.ts';
import { outcomeOf, type PaycometPayments } from '../../integrations/paycomet/payments.ts';
import { deleteRef, insertRef, newRef } from '../../integrations/paycomet/refs.ts';
import { alarmTasks } from '../../room/alarms.ts';
import { defineCommand, type PrepareContext } from '../../room/framework.ts';
import type { RoomCaller } from '../../room/types.ts';
import { commitOrder } from '../orders/emit.ts';
import { findOrder, type OrderDoc, type PaymentDoc } from '../orders/store.ts';
import { ms } from '../orders/util.ts';
import { paycometGateway, stripeOnlineAvailable } from './gateway.ts';
import {
  applyOutcome,
  applyRefund,
  findAttempt,
  Outcome,
  type PageAttempt,
  type PageSpec,
  pollTask,
  polledExtra,
  providerChanged,
  returnedExtra,
  requirePageProvider,
  Where,
  withPayment,
} from './page.ts';

/**
 * Paying on PAYCOMET's page (ADR 0015), in the room, over the rules every bank's page shares (`./page.ts`):
 * - which provider a request for PAYCOMET gets (`requirePaycomet`);
 * - an attempt (`startAttempt`, in a command's `prepare`): a fresh reference in D1, then PAYCOMET's page for it. If
 *   PAYCOMET can't make one, nothing is created and Stripe takes it (`paymentProviderChanged`, `unavailable`), or
 *   `paymentProviderUnavailable` when Stripe is off;
 * - what PAYCOMET says (`payments.paycometUpdated`, as the system): its notification, the customer's return, and the
 *   alarm's polling (`paycometPolls`).
 *
 * PAYCOMET can't cancel a page it made. A new try supersedes the old one here only; a success still counts.
 */

/** A page about to expire isn't handed out again: a new one is made. */
export const REUSE_MARGIN_MS = 2 * 60 * 1000;

export const PAYCOMET: PageSpec = {
  provider: 'paycomet',
  label: 'PAYCOMET',
  orderField: 'paycometOrder',
  notifiedField: 'paycometNotified',
  panelNote: 'Fet al panell de PAYCOMET',
};

const PAYCOMET_COMMAND = 'payments.paycometUpdated';

/** The PAYCOMET calls for a request that asked for PAYCOMET, or the problem that sends it elsewhere. */
export function requirePaycomet(ctx: Pick<PrepareContext, 'room' | 'env' | 'config'>): PaycometPayments {
  return requirePageProvider(ctx, 'paycomet', paycometGateway(ctx.env, ctx.config));
}

function callerIp(caller: RoomCaller): string {
  switch (caller.kind) {
    case 'customer':
    case 'client':
      return caller.ip;
    case 'pay':
      return caller.ip ?? '127.0.0.1';
    case 'member':
    case 'secret':
    case 'system':
      return '127.0.0.1';
  }
}

/**
 * Makes an attempt: its reference in D1 first (so its notification always finds the event), then PAYCOMET's page.
 * A refusal deletes the reference and becomes the fallback (see the module comment).
 */
export async function startAttempt(
  ctx: PrepareContext,
  gateway: PaycometPayments,
  input: {
    readonly orderId: OrderId;
    readonly paymentId: PaymentId;
    readonly amountCents: Cents;
    readonly returnUrl: string;
    readonly description: string;
  },
): Promise<PageAttempt> {
  const ref = newRef();
  const returnHash = await sha256Hex(input.returnUrl);
  await insertRef(ctx.env.DB, ctx.config.sessionPepper, {
    ref,
    eventId: ctx.room.eventId,
    orderId: input.orderId,
    paymentId: input.paymentId,
    amountCents: input.amountCents,
    returnUrl: input.returnUrl,
    createdAt: ctx.now,
  });
  try {
    const form = await gateway.createForm({
      ref,
      amountCents: input.amountCents,
      description: input.description,
      // The event, as the customer remembers it, on their bank statement (25 plain characters).
      merchantDescriptor: ctx.room.event.name,
      originalIp: callerIp(ctx.caller),
      returnUrl: `${ctx.config.publicOrigin}/v1/paycomet/return/${ref}`,
    });
    return {
      provider: 'paycomet',
      paymentId: input.paymentId,
      order: ref,
      url: form.url,
      amountCents: input.amountCents,
      returnHash,
    };
  } catch (error) {
    await deleteRef(ctx.env.DB, ref).catch((cleanup: unknown) => {
      console.warn('A PAYCOMET reference PAYCOMET refused couldn’t be deleted', { ref, cleanup });
    });
    const problem = toPaycometProblem(error);
    if (problem.code === 'amountTooLow') throw problem;
    throw stripeOnlineAvailable(ctx.config) ? providerChanged('unavailable') : problem;
  }
}

/** A pending PAYCOMET attempt to hand out again: same amount and return place, not expiring, nobody came back from it. */
export function reusableAttempt(
  doc: OrderDoc,
  amountCents: Cents,
  returnHash: string,
  nowMs: number,
): PaymentDoc | undefined {
  return doc.payments.find(
    (payment) =>
      payment.method === 'customerPhone' &&
      payment.provider === 'paycomet' &&
      payment.status === 'pending' &&
      payment.amountCents === amountCents &&
      payment.redirectUrl !== undefined &&
      payment.expiresAt !== undefined &&
      ms(payment.expiresAt) - nowMs > REUSE_MARGIN_MS &&
      payment.returned === undefined &&
      payment.returnHash === returnHash,
  );
}

// What PAYCOMET says -------------------------------------------------------------------------------------------------

const PaycometWhere = {
  ...Where,
  /** The reference: it must be the payment's own, so nothing else can name our payment. */
  paycometOrder: z.string().min(1).max(20),
};

export const paycometUpdated = defineCommand({
  input: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('authorization'), ...PaycometWhere, ...Outcome.shape }),
    z.object({
      kind: z.literal('refund'),
      ...PaycometWhere,
      response: z.enum(['OK', 'KO']),
      amountCents: z.int().min(0),
    }),
    z.object({
      kind: z.literal('chargeback'),
      ...PaycometWhere,
      amountCents: z.int().min(0),
      /** PAYCOMET's `BankDateTime`, as it sent it. */
      at: z.string().max(40).exactOptional(),
    }),
    /** The customer came back from the page; with `/info`'s answer when it was final. */
    z.object({
      kind: z.literal('returned'),
      ...PaycometWhere,
      result: z.enum(['ok', 'ko']),
      outcome: Outcome.exactOptional(),
    }),
    /** The alarm asked `/info`; with its answer when it was final. */
    z.object({ kind: z.literal('polled'), ...PaycometWhere, outcome: Outcome.exactOptional() }),
  ]),
  access: { callers: [] },
  run(ctx, input) {
    const { doc, payment } = findAttempt(
      PAYCOMET,
      findOrder(ctx.room, input.orderId),
      input.paymentId,
      input.paycometOrder,
    );
    switch (input.kind) {
      case 'authorization': {
        const { kind: _kind, orderId: _orderId, paymentId: _paymentId, paycometOrder: _ref, ...outcome } = input;
        return { changed: applyOutcome(ctx, PAYCOMET, doc, payment, outcome, {}, 'notification') };
      }
      case 'returned':
        return {
          changed: applyOutcome(
            ctx,
            PAYCOMET,
            doc,
            payment,
            input.outcome,
            returnedExtra(payment, input.result),
            'return',
          ),
        };
      case 'polled':
        return {
          changed: applyOutcome(ctx, PAYCOMET, doc, payment, input.outcome, polledExtra(payment, ctx.nowMs), 'poll'),
        };
      case 'refund':
        return { changed: applyRefund(ctx, PAYCOMET, doc, payment, input) };
      case 'chargeback': {
        const at = input.at ?? ctx.now;
        if (payment.chargebacks?.some((chargeback) => chargeback.at === at) === true) return { changed: false };
        console.warn('PAYCOMET chargeback', {
          eventId: ctx.room.eventId,
          orderId: doc.id,
          paymentId: payment.id,
          amountCents: input.amountCents,
        });
        const after = withPayment(doc, {
          ...payment,
          chargebacks: [...(payment.chargebacks ?? []), { amountCents: input.amountCents, at }],
        });
        commitOrder(ctx, {
          before: doc,
          after,
          types: ['payment.updated'],
          action: 'payment.paycomet.chargeback',
          reason:
            `Retrocessió (chargeback) de ${formatEur(cents(input.amountCents))} al banc: ` +
            'revisa-la al panell de PAYCOMET.',
        });
        return { changed: true };
      }
    }
  },
});

// Polling -----------------------------------------------------------------------------------------------------------

alarmTasks.paycometPolls = pollTask(PAYCOMET, 'paycometPolls', PAYCOMET_COMMAND, async (host, ref) => {
  const gateway = paycometGateway(host.env, host.config);
  if (gateway === undefined) return undefined;
  try {
    return outcomeOf(await gateway.info(ref));
  } catch (error) {
    console.warn('PAYCOMET /info failed while polling', { ref, error });
    return undefined;
  }
});
