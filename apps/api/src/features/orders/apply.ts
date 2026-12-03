import {
  allocateOrderNumber,
  applyOrderCommand,
  type EventLogEntryType,
  type Order,
  type OrderActor,
  type OrderCommand,
  type OrderId,
} from '@comandes/domain';

import { fromDomainProblem } from '../../http/problem.ts';
import type { CommandContext } from '../../room/framework.ts';
import type { RoomState } from '../../room/state.ts';
import { addRefunds } from '../payments/refunds.ts';
import { giveBackStock } from './stock.ts';
import { decisionContext, OrderDoc, orders, type RefundDoc } from './store.ts';
import { opt } from './util.ts';

/**
 * Running one of the domain's order commands (`applyOrderCommand`) on a stored order, and carrying out the effects it
 * returns in the same transaction: the next order number, stock back, refunds by the original methods, pending
 * PaymentIntents cancelled (by the outbox, after commit), and the log entry types. The caller commits the order.
 */

export interface Applied {
  readonly doc: OrderDoc;
  readonly types: readonly EventLogEntryType[];
  readonly refunds: readonly RefundDoc[];
  /** Whether anything changed (marking a ready ticket ready again changes nothing). */
  readonly changed: boolean;
}

/** The domain's view of who is acting. Manager authority was already settled by the access check. */
export function orderActor(ctx: CommandContext<unknown>): OrderActor {
  const { actor } = ctx;
  switch (actor.kind) {
    case 'member':
      return {
        kind: 'member',
        memberId: actor.memberId,
        managerAuthority: actor.approverId !== undefined,
        ...opt('deviceId', actor.deviceId),
      };
    case 'customer':
      return { kind: 'customer', customerId: actor.customerId };
    case 'apiClient':
    case 'system':
      return { kind: 'system' };
  }
}

/** A domain order back as a stored one (parsed: it's what we write, and it brands the fields again). */
export function toDoc(
  order: Order,
  from: Pick<OrderDoc, 'payments' | 'refunds' | 'history' | 'updatedAt' | 'seq' | 'placedSeq'>,
): OrderDoc {
  return OrderDoc.parse({
    ...order,
    payments: from.payments,
    refunds: from.refunds,
    history: from.history,
    updatedAt: from.updatedAt,
    seq: from.seq,
    ...opt('placedSeq', from.placedSeq),
  });
}

/**
 * The next order number (domain › allocateOrderNumber): the first after the last one issued that no placed or ready
 * order holds. The last one issued is the order that got its number most recently.
 */
export function nextOrderNumber(room: RoomState, except: OrderId): number {
  const held = new Set<number>();
  let last: { readonly seq: number; readonly number: number } | undefined;
  for (const doc of orders(room).values()) {
    if (doc.id === except || doc.number === undefined) continue;
    if (doc.status === 'placed' || doc.status === 'ready') held.add(doc.number);
    if (doc.placedSeq !== undefined && (last === undefined || doc.placedSeq > last.seq)) {
      last = { seq: doc.placedSeq, number: doc.number };
    }
  }
  return allocateOrderNumber(last?.number, held);
}

/** Marks the pending PaymentIntents cancelled; the outbox cancels them at Stripe once the command commits. */
export function cancelPendingPayments(doc: OrderDoc): { doc: OrderDoc; cancelled: boolean } {
  if (!doc.payments.some((payment) => payment.status === 'pending')) return { doc, cancelled: false };
  const payments = doc.payments.map((payment) =>
    payment.status !== 'pending'
      ? payment
      : {
          ...payment,
          status: 'cancelled' as const,
          ...(payment.stripePaymentIntentId === undefined ? {} : { stripeCancel: 'pending' as const }),
        },
  );
  return { doc: { ...doc, payments }, cancelled: true };
}

/**
 * Applies a domain command and its effects. Throws the domain's problem (`invalidTransition`, `validation`…).
 * `automaticRefunds`: the refunds it makes record no member (a customer's own cancellation, the system).
 */
export function applyCommand(
  ctx: CommandContext<unknown>,
  doc: OrderDoc,
  command: OrderCommand,
  options: { readonly automaticRefunds?: boolean } = {},
): Applied {
  const result = applyOrderCommand(doc, command, { now: ctx.now, actor: orderActor(ctx), ...decisionContext(doc) });
  if (!result.ok) throw fromDomainProblem(result.error);
  const { order, effects } = result.value;
  if (effects.length === 0) return { doc, types: [], refunds: [], changed: false };
  let next = toDoc(order, doc);
  const types: EventLogEntryType[] = [];
  const refunds: RefundDoc[] = [];
  for (const effect of effects) {
    switch (effect.kind) {
      case 'assignNumber':
        next = { ...next, number: nextOrderNumber(ctx.room, next.id), placedSeq: ctx.nextSeq() };
        break;
      case 'restoreStock':
        giveBackStock(ctx, effect.items);
        break;
      case 'refund': {
        const outcome = addRefunds(ctx, next, {
          amountCents: effect.amountCents,
          reason: effect.reason,
          lineIds: effect.lineIds,
          ...(options.automaticRefunds === true ? { automatic: true } : {}),
        });
        next = outcome.doc;
        refunds.push(...outcome.refunds);
        if (outcome.refunds.length > 0) types.push('refund.created');
        break;
      }
      case 'cancelPendingPayments': {
        const outcome = cancelPendingPayments(next);
        next = outcome.doc;
        if (outcome.cancelled) types.push('payment.updated');
        break;
      }
      case 'log':
        types.push(effect.type);
        break;
    }
  }
  return { doc: next, types, refunds, changed: true };
}
