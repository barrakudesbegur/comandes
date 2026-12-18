import { z } from 'zod';

import { CARD_BRANDS, cardExpired, type CustomerId } from '@comandes/domain';

import type { CommandContext } from '../../room/framework.ts';
import type { RoomSql } from '../../room/sql.ts';

/**
 * Kept cards' storage in the room (`saved_cards`, one row per customer): Redsys's reference and what the bank says of
 * the card. The commands are in ./saved-cards.ts; this module is apart so the Redsys command can keep a card without
 * importing them.
 */

/** What a notification says of a card the customer asked to keep. */
export const KeptCard = z.object({
  reference: z.string().regex(/^[0-9A-Za-z]{1,40}$/u),
  /** `YYYY-MM`. */
  expiry: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/u),
  brand: z.enum(CARD_BRANDS).exactOptional(),
  last4: z
    .string()
    .regex(/^\d{4}$/u)
    .exactOptional(),
  cofTxnid: z.string().max(15).exactOptional(),
});
export type KeptCard = z.output<typeof KeptCard>;

export const SavedCardDoc = KeptCard.extend({ savedAt: z.string() });
export type SavedCardDoc = z.output<typeof SavedCardDoc>;

export const SavedCardRow = z.object({
  doc: z
    .string()
    .transform((text): unknown => JSON.parse(text))
    .pipe(SavedCardDoc),
});

/** The customer's kept card, unless it has expired. */
export function savedCardOf(sql: RoomSql, customerId: CustomerId, nowMs: number): SavedCardDoc | undefined {
  const card = sql.one(SavedCardRow, 'SELECT doc FROM saved_cards WHERE customer_id = ?', customerId)?.doc;
  return card === undefined || cardExpired(card.expiry, nowMs) ? undefined : card;
}

/** Keeps a card for the customer, in place of any before. One row written. */
export function keepCard(ctx: CommandContext<unknown>, customerId: CustomerId, card: KeptCard): void {
  const doc: SavedCardDoc = { ...card, savedAt: ctx.now };
  ctx.sql.exec('INSERT OR REPLACE INTO saved_cards (customer_id, doc) VALUES (?, ?)', customerId, JSON.stringify(doc));
}

export function forgetCard(sql: RoomSql, customerId: CustomerId): void {
  sql.exec('DELETE FROM saved_cards WHERE customer_id = ?', customerId);
}
