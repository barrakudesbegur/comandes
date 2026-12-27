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
import { isLocked, isUnresolved, withoutCharge } from '../payments/lock.ts';
import { addRefunds } from '../payments/refunds.ts';
import { giveBackStock } from './stock.ts';
import { decisionContext, OrderDoc, orders, type PaymentDoc, type RefundDoc } from './store.ts';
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

/**
 * Marks the pending payments cancelled; the outbox cancels the PaymentIntents at Stripe once the command commits. A card
 * being charged (`payments/lock.ts`) can't be cancelled, only heard of:
 * - on an order that goes on (it'll be paid at handover instead) it stays as it is, still locked, until it's settled;
 * - on one that's over (cancelled, expired) nobody waits for it any more, so its lock goes. It's asked about at any
 *   payment's times, for 30 minutes, and if it was taken the money goes back (`overpaid`).
 */
function cancelPendingPayments(doc: OrderDoc, nowMs: number): { doc: OrderDoc; cancelled: boolean } {
  const goesOn = doc.status !== 'cancelled' && doc.status !== 'expired';
  const cancels = (payment: PaymentDoc) => payment.status === 'pending' && !(goesOn && isLocked(payment, nowMs));
  if (!doc.payments.some(cancels)) return { doc, cancelled: false };
  const payments = doc.payments.map((payment) =>
    !cancels(payment)
      ? payment
      : {
          ...(isUnresolved(payment) ? withoutCharge(payment) : payment),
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
  // A manual change to the journey supersedes the bar's timer, even if some taken lines survive it.
  if (
    next.barDispatch !== undefined &&
    (command.kind === 'changeHandover' ||
      command.kind === 'handOver' ||
      command.kind === 'undoTicketReady' ||
      command.kind === 'take' ||
      command.kind === 'cancel')
  ) {
    const { barDispatch: _timer, ...manual } = next;
    next = manual;
  }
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
        const outcome = cancelPendingPayments(next, ctx.nowMs);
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
