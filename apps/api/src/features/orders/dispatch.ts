import { z } from 'zod';

import { OrderId } from '@comandes/contract';
import { linesToBring, ZERO_CENTS } from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { ApiProblem } from '../../http/problem.ts';
import { alarmTasks } from '../../room/alarms.ts';
import { defineCommand } from '../../room/framework.ts';
import { deviceBox, emitCashBoxChanged } from '../cash/boxes.ts';
import { bizumInFlight } from '../payments/bizum.ts';
import { commitSucceededPayment } from '../payments/settle.ts';
import { applyCommand } from './apply.ts';
import { runOrderCommand, targetOrder } from './commands.ts';
import { commitOrder } from './emit.ts';
import { decisionMoney, findOrder, type OrderDoc, orders, orderView, type PaymentDoc } from './store.ts';
import { ms, opt } from './util.ts';

const TRAVEL_MS = 120_000;

/** Only the bar's explicit dispatch starts a timer. Never take over another runner's tray or send a partial order. */
export const dispatch = defineCommand({
  input: z.object({ orderId: OrderId, ifMatch: z.int().positive(), undo: z.literal(true).exactOptional() }),
  access: { callers: ['member'], action: 'order.take', target: (input) => input.orderId },
  idempotent: true,
  run(ctx, input) {
    if (ctx.actor.kind !== 'member' || ctx.actor.deviceId === undefined) throw new ApiProblem('forbidden');
    const before = targetOrder(ctx, input.orderId, input.ifMatch);
    if (input.undo === true) {
      if (
        before.barDispatch?.by.deviceId !== ctx.actor.deviceId ||
        before.version !== before.barDispatch.version ||
        (dueAt(before) ?? 0) <= ctx.nowMs
      ) {
        throw new ApiProblem('invalidTransition', {
          orderId: before.id,
          orderStatus: before.status,
          command: 'undoDispatch',
        });
      }
      const { taken: _carrier, barDispatch: _timer, ...rest } = before;
      const lines = before.lines.map((line) => {
        if (line.handedOver !== undefined || line.removed !== undefined) return line;
        const { taken: _taken, ...ready } = line;
        return ready;
      });
      return orderView(
        commitOrder(ctx, {
          before,
          after: { ...rest, lines },
          types: ['order.handover_changed'],
          action: 'order.undoDispatch',
        }),
        'member',
      );
    }
    if (
      before.status !== 'ready' ||
      before.handover.kind !== 'delivery' ||
      linesToBring(before).some((line) => line.taken !== undefined)
    ) {
      throw new ApiProblem('invalidTransition', {
        orderId: before.id,
        orderStatus: before.status,
        command: 'dispatch',
      });
    }
    const { memberId, deviceId } = ctx.actor;
    const applied = applyCommand(ctx, before, { kind: 'take', memberId });
    const cash = before.handoverPayment?.method === 'cash' && decisionMoney(before).balanceCents > 0;
    const barDispatch = {
      at: ctx.now,
      by: { memberId, deviceId },
      version: before.version + 1,
      ...opt('cashBoxId', cash ? deviceBox(ctx) : undefined),
    };
    const saved = commitOrder(ctx, {
      before,
      after: { ...applied.doc, barDispatch },
      types: applied.types,
      action: 'order.dispatch',
    });
    return orderView(saved, 'member');
  },
});

/** A cancellation, undo, change to pickup, new carrier or manual handover supersedes this dispatch. */
function dueAt(doc: OrderDoc): number | undefined {
  const sent = doc.barDispatch;
  if (sent === undefined || doc.status !== 'ready' || doc.handover.kind !== 'delivery') return undefined;
  const lines = linesToBring(doc);
  if (
    lines.length === 0 ||
    !lines.every((line) => line.taken?.at === sent.at && line.taken.memberId === sent.by.memberId)
  ) {
    return undefined;
  }
  return ms(sent.at) + TRAVEL_MS;
}

/** Record only the unchanged amount the bar quoted. Never infer a method, overwrite a real payment or call a gateway. */
function assumedPayment(doc: OrderDoc, now: string): PaymentDoc | undefined {
  const sent = doc.barDispatch;
  if (
    sent?.version !== doc.version ||
    doc.handoverPayment === undefined ||
    // A cancelled or failed bank attempt can still succeed late. Its real money must win.
    doc.payments.some(
      (p) =>
        p.status === 'pending' ||
        (p.status !== 'succeeded' && (p.method === 'customerPhone' || p.method === 'tapToPay')),
    ) ||
    doc.refunds.some((r) => r.status === 'pending')
  ) {
    return undefined;
  }
  const amountCents = decisionMoney(doc).balanceCents;
  if (amountCents <= 0) return undefined;
  const base = {
    id: newId('payment'),
    orderId: doc.id,
    amountCents,
    status: 'succeeded' as const,
    createdAt: now,
    succeededAt: now,
    takenBy: sent.by,
  };
  if (doc.handoverPayment.method === 'card') return { ...base, method: 'externalTerminal' };
  if (sent.cashBoxId === undefined) return undefined;
  return { ...base, method: 'cash', tenderedCents: amountCents, changeCents: ZERO_CENTS, cashBoxId: sent.cashBoxId };
}

/** Re-read inside the room's write transaction. A repeated alarm sees the closed order and does nothing. */
export const finishDispatch = defineCommand({
  input: z.object({ orderId: OrderId }),
  access: { callers: [] },
  run(ctx, input) {
    const doc = findOrder(ctx.room, input.orderId);
    if (doc === undefined || (dueAt(doc) ?? Infinity) > ctx.nowMs) return;
    const payment = bizumInFlight(ctx.room, doc.id) ? undefined : assumedPayment(doc, ctx.now);
    if (payment === undefined) {
      runOrderCommand(ctx, doc, { kind: 'handOver' }, { action: 'order.finishDispatch' });
      return;
    }
    // Settling a carried delivery hands it over in the same commit, with the usual customer and member events.
    commitSucceededPayment(
      ctx,
      doc,
      { ...doc, payments: [...doc.payments, payment] },
      payment.id,
      ['payment.created'],
      'order.assumeCollected',
    );
    if (payment.method === 'cash') emitCashBoxChanged(ctx);
  },
});

alarmTasks.dispatches = {
  name: 'dispatches',
  nextAt(host) {
    let next: number | undefined;
    for (const doc of orders(host.room).values()) {
      const due = dueAt(doc);
      if (due !== undefined && (next === undefined || due < next)) next = due;
    }
    return next;
  },
  async run(host, nowMs) {
    for (const doc of orders(host.room).values()) {
      if ((dueAt(doc) ?? Infinity) <= nowMs) await host.system('orders.finishDispatch', { orderId: doc.id });
    }
  },
};
