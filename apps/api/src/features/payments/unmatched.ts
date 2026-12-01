import { z } from 'zod';

import { OrderId as OrderIdSchema, Timestamp, UnmatchedPayment } from '@comandes/contract';
import type { Cents } from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import type { CommandContext } from '../../room/framework.ts';
import { docColumn } from '../../room/sql.ts';
import type { RoomState } from '../../room/state.ts';
import { opt } from '../orders/util.ts';

/**
 * Card payments that reached Stripe for no order: taken in Stripe's own Terminal app with a note that matched none
 * (stripe.ts), or a Tap to Pay intent prepared ahead that a customer paid but that was never attached (card-intents.ts).
 * A manager attaches each to its order (`payments.attachUnmatched`).
 */

export const UnmatchedDoc = UnmatchedPayment.extend({
  status: z.enum(['unmatched', 'attached']),
  orderId: OrderIdSchema.exactOptional(),
  attachedAt: Timestamp.exactOptional(),
});
export type UnmatchedDoc = z.output<typeof UnmatchedDoc>;

const UnmatchedRow = z.object({ doc: docColumn(UnmatchedDoc) });

export function unmatched(room: RoomState): Map<string, UnmatchedDoc> {
  return room.memo('unmatchedPayments', () => {
    const rows = room.sql.all(UnmatchedRow, 'SELECT doc FROM unmatched_payments');
    return new Map(rows.map((row) => [row.doc.id, row.doc]));
  });
}

export function putUnmatched(room: RoomState, doc: UnmatchedDoc): void {
  room.sql.exec(
    'INSERT INTO unmatched_payments (id, doc) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc',
    doc.id,
    JSON.stringify(doc),
  );
  unmatched(room).set(doc.id, doc);
}

/** The unmatched payment of this PaymentIntent, if there's one. */
export function unmatchedByIntent(room: RoomState, paymentIntentId: string): UnmatchedDoc | undefined {
  for (const doc of unmatched(room).values()) {
    if (doc.stripePaymentIntentId === paymentIntentId) return doc;
  }
  return undefined;
}

export function unmatchedChanged(
  ctx: CommandContext<unknown>,
  type: 'unmatched_payment.created' | 'unmatched_payment.attached',
  id: string,
): void {
  ctx.emit({
    type,
    members: { type: 'changed', resource: 'unmatchedPayments', change: ctx.change(type) },
    audit: {
      action: type === 'unmatched_payment.created' ? 'payment.unmatched' : 'unmatchedPayment.attach',
      target: { kind: 'payment', id },
    },
  });
}

/** Records a card payment for no order (once per PaymentIntent), and tells the members' apps. */
export function recordUnmatched(
  ctx: CommandContext<unknown>,
  payment: {
    readonly paymentIntentId: string;
    readonly amountCents: Cents;
    readonly takenAt: string;
    readonly note?: string;
    readonly cardBrand?: string;
    readonly last4?: string;
  },
): UnmatchedDoc {
  const existing = unmatchedByIntent(ctx.room, payment.paymentIntentId);
  if (existing !== undefined) return existing;
  const doc: UnmatchedDoc = {
    id: newId('payment'),
    eventId: ctx.room.eventId,
    amountCents: payment.amountCents,
    stripePaymentIntentId: payment.paymentIntentId,
    ...opt('note', payment.note),
    ...opt('cardBrand', payment.cardBrand),
    ...opt('last4', payment.last4),
    takenAt: payment.takenAt,
    status: 'unmatched',
  };
  putUnmatched(ctx.room, doc);
  unmatchedChanged(ctx, 'unmatched_payment.created', doc.id);
  return doc;
}
