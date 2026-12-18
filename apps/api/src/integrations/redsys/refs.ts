import { z } from 'zod';

import { EventId, OrderId, PaymentId } from '@comandes/contract';
import { type Cents, cents } from '@comandes/domain';

import { randomBytes } from '../../auth/crypto.ts';
import { seal, unseal } from '../../auth/sealed.ts';
import { first, run } from '../../db/sql.ts';
import type { CardForm } from './form.ts';

/**
 * Redsys's tries in D1 (`redsys_refs`, migration 0012), written in a command's `prepare`: which event, order and payment
 * a try is, what it's for, and where its customer goes back to. comandes' page (`/v1/redsys/pay/{ref}`) and the return
 * name our `ref`; Redsys's notification names only its order number (`redsys_order`).
 *
 * Two keys on purpose: Redsys's number has at most 12 characters, the first four digits (parameters page), and shows on
 * its page and in its panel; our URLs carry `ref`, about 88 random bits like PAYCOMET's references, so nobody who knows
 * an order number can reach the return of someone else's pay link (whose return URL carries the pay token).
 */

/** Our key: `RDS` and 17 random capitals and digits. */
export const REF_PATTERN = /^RDS[0-9A-Z]{17}$/u;
/** Redsys's order number: 4 to 12 of `[0-9A-Za-z]`, the first four digits. */
export const REDSYS_ORDER_PATTERN = /^\d{4}[0-9A-Za-z]{0,8}$/u;

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function randomFrom(alphabet: string, length: number): string {
  // The largest multiple of the alphabet's size under 256: the bytes above it would favour the first characters.
  const limit = 256 - (256 % alphabet.length);
  let text = '';
  while (text.length < length) {
    for (const byte of randomBytes(length * 2)) {
      if (byte < limit && text.length < length) text += alphabet.charAt(byte % alphabet.length);
    }
  }
  return text;
}

export function newRedsysRef(): string {
  return `RDS${randomFrom(ALPHABET, 17)}`;
}

/** A new order number: 4 random digits, then 8 random capitals and digits (about 2^54). */
export function newRedsysOrder(): string {
  return `${randomFrom('0123456789', 4)}${randomFrom(ALPHABET, 8)}`;
}

export interface RedsysRef {
  readonly ref: string;
  readonly redsysOrder: string;
  readonly eventId: z.output<typeof EventId>;
  readonly orderId: z.output<typeof OrderId>;
  readonly paymentId: z.output<typeof PaymentId>;
  readonly amountCents: Cents;
  readonly description: string;
  /** Where the customer goes back to (the client's `returnUrl`, or comandes' order or pay page). */
  readonly returnUrl: string;
  readonly expiresAt: string;
  /** When comandes' page posted the form: it posts it once. */
  readonly openedAt?: string;
  readonly createdAt: string;
  /**
   * Bizum's (migration 0013): `page`, Redsys's page straight on Bizum, with `bizumPhone` filled in; `request`, a request
   * to pay sent to the customer's bank app, whose page posts only to back it up (`bizumIdOper`).
   */
  readonly bizum?: 'page' | 'request';
  /** The customer's mobile, for a `page` try, until its page opens. */
  readonly bizumPhone?: string;
  /** Bizum's id for a request to pay it asked to back up (`BIZ00233`). */
  readonly bizumIdOper?: string;
  /** A kept card's part (migration 0015): keep the card paid with, or pay with one kept. */
  readonly card?: CardForm;
}

const purpose = (ref: string): string => `redsys-return:${ref}`;
const phonePurpose = (ref: string): string => `redsys-bizum-phone:${ref}`;
const cardPurpose = (ref: string): string => `redsys-card:${ref}`;

const SealedCard = z.object({ reference: z.string().min(1).max(40), cofTxnid: z.string().max(15).optional() });

/** The `card` column: `save`, or the kept card to pay with, sealed. */
async function cardColumn(pepper: string, ref: string, card: CardForm | undefined): Promise<string | null> {
  if (card === undefined) return null;
  if (card.kind === 'save') return 'save';
  const kept = { reference: card.reference, ...(card.cofTxnid === undefined ? {} : { cofTxnid: card.cofTxnid }) };
  return seal(pepper, cardPurpose(ref), JSON.stringify(kept));
}

async function cardOf(pepper: string, ref: string, column: string | null): Promise<CardForm | undefined> {
  if (column === null) return undefined;
  if (column === 'save') return { kind: 'save' };
  const opened = await unseal(pepper, cardPurpose(ref), column);
  if (opened === undefined) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(opened);
  } catch {
    return undefined;
  }
  const parsed = SealedCard.safeParse(json);
  return parsed.success ? { kind: 'use', ...parsed.data } : undefined;
}

/** Writes a try's row. A clash on the order number (one in 2^54) throws: the caller tries once more. */
export async function insertRedsysRef(
  db: D1Database,
  pepper: string,
  value: Omit<RedsysRef, 'openedAt' | 'bizumIdOper'>,
): Promise<void> {
  await run(
    db,
    `INSERT INTO redsys_refs
       (ref, redsys_order, event_id, order_id, payment_id, amount_cents, description, return_url, expires_at, created_at,
        bizum, bizum_phone, card)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      value.ref,
      value.redsysOrder,
      value.eventId,
      value.orderId,
      value.paymentId,
      value.amountCents,
      value.description,
      await seal(pepper, purpose(value.ref), value.returnUrl),
      value.expiresAt,
      value.createdAt,
      value.bizum ?? null,
      value.bizumPhone === undefined ? null : await seal(pepper, phonePurpose(value.ref), value.bizumPhone),
      await cardColumn(pepper, value.ref, value.card),
    ],
  );
}

/** Bizum asked to back up a request to pay (`BIZ00233`): the try's page posts it, with this id. */
export async function setBizumIdOper(db: D1Database, ref: string, idOper: string): Promise<void> {
  await run(db, "UPDATE redsys_refs SET bizum_id_oper = ? WHERE ref = ? AND bizum = 'request'", [idOper, ref]);
}

/**
 * Marks comandes' page opened, once: `true` the first time, `false` after. A second open would post the same order
 * number, which Redsys refuses (`SIS0051`), so the page sends the customer back to their order instead. The mobile
 * kept for Bizum's page goes with it: the form has it now.
 */
export async function markOpened(db: D1Database, ref: string, at: string): Promise<boolean> {
  const changed = await run(
    db,
    'UPDATE redsys_refs SET opened_at = ?, bizum_phone = NULL WHERE ref = ? AND opened_at IS NULL',
    [at, ref],
  );
  return changed > 0;
}

/** Clears the mobiles of Bizum tries whose page was never opened before they expired: kept no longer than needed. */
export async function forgetExpiredBizumPhones(db: D1Database, now: string): Promise<void> {
  await run(db, 'UPDATE redsys_refs SET bizum_phone = NULL WHERE bizum_phone IS NOT NULL AND expires_at <= ?', [now]);
}

const RefRow = z.object({
  ref: z.string(),
  redsys_order: z.string(),
  event_id: EventId,
  order_id: OrderId,
  payment_id: PaymentId,
  amount_cents: z
    .int()
    .positive()
    .transform((value) => cents(value)),
  description: z.string(),
  return_url: z.string(),
  expires_at: z.string(),
  opened_at: z.string().nullable(),
  created_at: z.string(),
  bizum: z.enum(['page', 'request']).nullable(),
  bizum_phone: z.string().nullable(),
  bizum_id_oper: z.string().nullable(),
  card: z.string().nullable(),
});

const COLUMNS =
  'ref, redsys_order, event_id, order_id, payment_id, amount_cents, description, return_url, expires_at, opened_at, ' +
  'created_at, bizum, bizum_phone, bizum_id_oper, card';

async function open(pepper: string, row: z.output<typeof RefRow>): Promise<RedsysRef | undefined> {
  const returnUrl = await unseal(pepper, purpose(row.ref), row.return_url);
  if (returnUrl === undefined) {
    console.error('A Redsys try’s return URL can’t be opened', { ref: row.ref });
    return undefined;
  }
  // A mobile that can't be opened only means Bizum's page asks for it again.
  const bizumPhone =
    row.bizum_phone === null ? undefined : await unseal(pepper, phonePurpose(row.ref), row.bizum_phone);
  const card = await cardOf(pepper, row.ref, row.card);
  return {
    ref: row.ref,
    redsysOrder: row.redsys_order,
    eventId: row.event_id,
    orderId: row.order_id,
    paymentId: row.payment_id,
    amountCents: row.amount_cents,
    description: row.description,
    returnUrl,
    expiresAt: row.expires_at,
    ...(row.opened_at === null ? {} : { openedAt: row.opened_at }),
    createdAt: row.created_at,
    ...(row.bizum === null ? {} : { bizum: row.bizum }),
    ...(bizumPhone === undefined ? {} : { bizumPhone }),
    ...(row.bizum_id_oper === null ? {} : { bizumIdOper: row.bizum_id_oper }),
    ...(card === undefined ? {} : { card }),
  };
}

/** A try by our key, its return URL opened. `undefined` when it isn't ours (or can't be opened). */
export async function findRedsysRef(db: D1Database, pepper: string, ref: string): Promise<RedsysRef | undefined> {
  if (!REF_PATTERN.test(ref)) return undefined;
  const row = await first(db, RefRow, `SELECT ${COLUMNS} FROM redsys_refs WHERE ref = ?`, [ref]);
  return row === undefined ? undefined : open(pepper, row);
}

/** A try by Redsys's order number: what its notification names. */
export async function findByRedsysOrder(
  db: D1Database,
  pepper: string,
  redsysOrder: string,
): Promise<RedsysRef | undefined> {
  if (!REDSYS_ORDER_PATTERN.test(redsysOrder)) return undefined;
  const row = await first(db, RefRow, `SELECT ${COLUMNS} FROM redsys_refs WHERE redsys_order = ?`, [redsysOrder]);
  return row === undefined ? undefined : open(pepper, row);
}
