import { z } from 'zod';

import { EventId, OrderId, PaymentId } from '@comandes/contract';
import type { Cents } from '@comandes/domain';

import { randomBytes } from '../../auth/crypto.ts';
import { seal, unseal } from '../../auth/sealed.ts';
import { first, run } from '../../db/sql.ts';

/**
 * PAYCOMET's references in D1 (`paycomet_refs`, migration 0009): which event, order and payment an attempt is, and
 * where its customer goes back to. Written in a command's `prepare` before PAYCOMET is asked for the page, read by the
 * notification and the return routes, which know only the reference.
 */

/** A reference: `CMD` and 17 random letters and digits (about 88 bits), within PAYCOMET's 20. */
export const REF_PATTERN = /^[A-Za-z0-9]{1,20}$/u;
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function newRef(): string {
  let ref = 'CMD';
  while (ref.length < 20) {
    for (const byte of randomBytes(24)) {
      // 252 = 7 × 36: the bytes above it would favour the first letters.
      if (byte < 252 && ref.length < 20) ref += ALPHABET.charAt(byte % ALPHABET.length);
    }
  }
  return ref;
}

export interface PaycometRef {
  readonly ref: string;
  readonly eventId: z.output<typeof EventId>;
  readonly orderId: z.output<typeof OrderId>;
  readonly paymentId: z.output<typeof PaymentId>;
  readonly amountCents: number;
  /** Where the customer goes back to (the client's `returnUrl`, or comandes' order or pay page). */
  readonly returnUrl: string;
  readonly createdAt: string;
}

const purpose = (ref: string): string => `paycomet-return:${ref}`;

export async function insertRef(
  db: D1Database,
  pepper: string,
  value: Omit<PaycometRef, 'amountCents'> & { readonly amountCents: Cents },
): Promise<void> {
  await run(
    db,
    `INSERT INTO paycomet_refs (ref, event_id, order_id, payment_id, amount_cents, return_url, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      value.ref,
      value.eventId,
      value.orderId,
      value.paymentId,
      value.amountCents,
      await seal(pepper, purpose(value.ref), value.returnUrl),
      value.createdAt,
    ],
  );
}

export async function deleteRef(db: D1Database, ref: string): Promise<void> {
  await run(db, 'DELETE FROM paycomet_refs WHERE ref = ?', [ref]);
}

const RefRow = z.object({
  ref: z.string(),
  event_id: EventId,
  order_id: OrderId,
  payment_id: PaymentId,
  amount_cents: z.int(),
  return_url: z.string(),
  created_at: z.string(),
});

/** The reference's row, its return URL opened. `undefined` when it isn't ours (or can't be opened). */
export async function findRef(db: D1Database, pepper: string, ref: string): Promise<PaycometRef | undefined> {
  if (!REF_PATTERN.test(ref)) return undefined;
  const row = await first(
    db,
    RefRow,
    'SELECT ref, event_id, order_id, payment_id, amount_cents, return_url, created_at FROM paycomet_refs WHERE ref = ?',
    [ref],
  );
  if (row === undefined) return undefined;
  const returnUrl = await unseal(pepper, purpose(row.ref), row.return_url);
  if (returnUrl === undefined) {
    console.error('A PAYCOMET reference’s return URL can’t be opened', { ref });
    return undefined;
  }
  return {
    ref: row.ref,
    eventId: row.event_id,
    orderId: row.order_id,
    paymentId: row.payment_id,
    amountCents: row.amount_cents,
    returnUrl,
    createdAt: row.created_at,
  };
}
