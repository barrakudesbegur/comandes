import { z } from 'zod';

import { EventId, type WebhookDelivery, WebhookDeliveryId, WebhookEndpointId, WebhookMessageId } from '@comandes/contract';
import { encodeUlid, WEBHOOK_EVENT_TYPES, type WebhookEndpointId as EndpointId } from '@comandes/domain';

import { all, batch, nullableInt, nullableText, orNull, statement } from '../../db/sql.ts';

/**
 * The delivery log behind the admin's «recent deliveries»: one D1 row per attempt (`webhook_deliveries`,
 * migrations/0002), written in one batch per outbox run and kept 7 days. Rows are pruned per endpoint by primary
 * key range, at most hourly, so the log costs about two rows written per attempt in all.
 */

export const DELIVERY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export type DeliveryView = z.output<typeof WebhookDelivery>;

const Row = z
  .object({
    endpoint_id: WebhookEndpointId,
    id: WebhookDeliveryId,
    message_id: WebhookMessageId,
    type: z.enum(WEBHOOK_EVENT_TYPES),
    event_id: EventId.nullable().transform((value) => value ?? undefined),
    seq: nullableInt,
    attempt: z.int().min(1),
    status: z.enum(['pending', 'succeeded', 'failed']),
    response_status: nullableInt,
    at: z.string(),
    next_attempt_at: nullableText,
  })
  .transform(
    (row): DeliveryView => ({
      id: row.id,
      messageId: row.message_id,
      endpointId: row.endpoint_id,
      type: row.type,
      ...(row.event_id === undefined ? {} : { eventId: row.event_id }),
      ...(row.seq === undefined || row.seq < 1 ? {} : { seq: row.seq }),
      attempt: row.attempt,
      status: row.status,
      ...(row.response_status === undefined || row.response_status < 100 || row.response_status > 599
        ? {}
        : { responseStatus: row.response_status }),
      at: row.at,
      ...(row.next_attempt_at === undefined ? {} : { nextAttemptAt: row.next_attempt_at }),
    }),
  );

/** Writes a run's attempts in one batch. Never throws: the log is for people, the delivery already happened. */
export async function recordDeliveries(db: D1Database, deliveries: readonly DeliveryView[]): Promise<void> {
  if (deliveries.length === 0) return;
  try {
    await batch(
      db,
      deliveries.map((delivery) =>
        statement(
          db,
          `INSERT INTO webhook_deliveries (endpoint_id, id, message_id, type, event_id, seq, attempt, status,
             response_status, at, next_attempt_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            delivery.endpointId,
            delivery.id,
            delivery.messageId,
            delivery.type,
            orNull(delivery.eventId),
            orNull(delivery.seq),
            delivery.attempt,
            delivery.status,
            orNull(delivery.responseStatus),
            delivery.at,
            orNull(delivery.nextAttemptAt),
          ],
        ),
      ),
    );
  } catch (error) {
    console.error('Could not record webhook deliveries', error);
  }
}

/** The smallest delivery id made at `ms`: ids are ULIDs, so `id < bound` means "made before". */
export function deliveryIdBound(ms: number): string {
  return `whd_${encodeUlid(ms, new Uint8Array(10))}`;
}

/** Deletes an endpoint's deliveries older than 7 days. */
export async function pruneDeliveries(db: D1Database, endpointIds: readonly EndpointId[], nowMs: number): Promise<void> {
  if (endpointIds.length === 0) return;
  const bound = deliveryIdBound(nowMs - DELIVERY_RETENTION_MS);
  try {
    await batch(
      db,
      endpointIds.map((endpointId) =>
        statement(db, 'DELETE FROM webhook_deliveries WHERE endpoint_id = ? AND id < ?', [endpointId, bound]),
      ),
    );
  } catch (error) {
    console.error('Could not prune webhook deliveries', error);
  }
}

/** An endpoint's deliveries of the last 7 days, newest first. The cursor is the last id of the previous page. */
export async function listDeliveries(
  db: D1Database,
  endpointId: EndpointId,
  options: { readonly limit: number; readonly cursor?: string; readonly nowMs: number },
): Promise<{ readonly items: DeliveryView[]; readonly nextCursor?: string }> {
  const bound = deliveryIdBound(options.nowMs - DELIVERY_RETENTION_MS);
  const before = options.cursor ?? 'whd_~';
  const rows = await all(
    db,
    Row,
    `SELECT * FROM webhook_deliveries WHERE endpoint_id = ? AND id >= ? AND id < ? ORDER BY id DESC LIMIT ?`,
    [endpointId, bound, before, options.limit + 1],
  );
  const items = rows.slice(0, options.limit);
  const last = items.at(-1);
  return rows.length > options.limit && last !== undefined ? { items, nextCursor: last.id } : { items };
}
