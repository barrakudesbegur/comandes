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

// Retain only the time of a deletion until close. A signed return can be repeated after DELETE,
// and can arrive before or after a separate notification or a successful status query.
const SavedCardRow = z.object({
  doc: z
    .string()
    .transform((text): unknown => JSON.parse(text))
    .pipe(z.union([SavedCardDoc, z.object({ forgottenAt: z.string() })])),
});

function lastChange(sql: RoomSql, customerId: CustomerId) {
  return sql.one(SavedCardRow, 'SELECT doc FROM saved_cards WHERE customer_id = ?', customerId)?.doc;
}

/** Forgetting must also clear an expired card. */
export function storedCard(sql: RoomSql, customerId: CustomerId): SavedCardDoc | undefined {
  const card = lastChange(sql, customerId);
  return card === undefined || 'forgottenAt' in card ? undefined : card;
}

/** The customer's kept card, unless it has expired. */
export function savedCardOf(sql: RoomSql, customerId: CustomerId, nowMs: number): SavedCardDoc | undefined {
  const card = storedCard(sql, customerId);
  return card === undefined || cardExpired(card.expiry, nowMs) ? undefined : card;
}

/** Only an opt-in started after the last save, deletion and event close can replace the card. */
export function keepCard(
  ctx: CommandContext<unknown>,
  customerId: CustomerId,
  card: KeptCard,
  startedAt: string,
): void {
  if (ctx.config.redsys?.savedCards !== true || ctx.room.status !== 'open') return;
  if (cardExpired(card.expiry, ctx.nowMs)) return;
  const closedAt = ctx.room.event.closedAt;
  if (closedAt !== undefined && startedAt <= closedAt) return;
  const previous = lastChange(ctx.sql, customerId);
  if (previous !== undefined) {
    const changedAt = 'forgottenAt' in previous ? previous.forgottenAt : previous.savedAt;
    if (startedAt <= changedAt) return;
  }
  const doc: SavedCardDoc = { ...card, savedAt: ctx.now };
  ctx.sql.exec('INSERT OR REPLACE INTO saved_cards (customer_id, doc) VALUES (?, ?)', customerId, JSON.stringify(doc));
}

export function forgetCard(ctx: CommandContext<unknown>, customerId: CustomerId, savedAt: string | undefined): void {
  if (ctx.room.status !== 'open') return;
  // The issuer may have been slow to respond. Don't delete a different card saved in the meantime.
  const previous = lastChange(ctx.sql, customerId);
  if (previous !== undefined && ('forgottenAt' in previous || previous.savedAt !== savedAt)) return;
  ctx.sql.exec(
    'INSERT OR REPLACE INTO saved_cards (customer_id, doc) VALUES (?, ?)',
    customerId,
    JSON.stringify({ forgottenAt: ctx.now }),
  );
}
