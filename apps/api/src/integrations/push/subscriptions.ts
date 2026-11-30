import { z } from 'zod';

import { CustomerId, PushSubscriptionId, PushSubscriptionInput, Timestamp, Url } from '@comandes/contract';
import type { CustomerId as CustomerIdType, PushSubscriptionId as SubscriptionId } from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { ApiProblem } from '../../http/problem.ts';
import { defineCommand } from '../../room/framework.ts';
import { docColumn, type RoomSql } from '../../room/sql.ts';
import type { RoomCaller } from '../../room/types.ts';
import { isPushServiceEndpoint, type StoredSubscription } from './web-push.ts';

/**
 * Customers' Web Push subscriptions, per customer per event, in the room (`push_subscriptions`). Saving the same
 * endpoint again returns the one saved; a browser that comes back with another customer token moves its endpoint
 * to that customer. A customer keeps at most 5 (one per browser, give or take). They're deleted when the customer's
 * orders have all closed (the push outbox), and 24 h after the event closes (W2b's closing tasks).
 */

const MAX_PER_CUSTOMER = 5;

export const SubscriptionDoc = z.object({
  id: PushSubscriptionId,
  customerId: CustomerId,
  endpoint: Url,
  keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }),
  createdAt: Timestamp,
});
export type SubscriptionDoc = z.output<typeof SubscriptionDoc>;

const Row = z.object({ id: z.string(), customer_id: z.string(), doc: docColumn(SubscriptionDoc) });

function view(doc: SubscriptionDoc) {
  return { id: doc.id, customerId: doc.customerId, createdAt: doc.createdAt };
}

function customerOf(sql: RoomSql, tokenHash: string): CustomerIdType | undefined {
  const row = sql.one(z.object({ id: CustomerId }), 'SELECT id FROM customers WHERE token_hash = ?', tokenHash);
  return row?.id;
}

function requireCustomer(sql: RoomSql, caller: RoomCaller): CustomerIdType {
  const customerId = caller.kind === 'customer' ? customerOf(sql, caller.tokenHash) : undefined;
  if (customerId === undefined) throw new ApiProblem('unauthorized', {}, 'No customer with that token at this event.');
  return customerId;
}

export const subscribe = defineCommand({
  input: z.object({ subscription: PushSubscriptionInput }),
  access: { callers: ['customer'] },
  run(ctx, input) {
    const customerId = requireCustomer(ctx.sql, ctx.caller);
    ctx.setActor({ kind: 'customer', customerId });
    const { endpoint, keys } = input.subscription;
    if (!isPushServiceEndpoint(endpoint, ctx.config.environment)) {
      throw new ApiProblem('validation', {
        issues: [{ path: ['endpoint'], message: 'Not a browser push service' }],
      });
    }
    const rows = ctx.sql.all(Row, 'SELECT id, customer_id, doc FROM push_subscriptions');
    const same = rows.find((row) => row.doc.endpoint === endpoint);
    if (same?.customer_id === customerId) {
      if (same.doc.keys.p256dh === keys.p256dh && same.doc.keys.auth === keys.auth) return view(same.doc);
      const updated = { ...same.doc, keys: { p256dh: keys.p256dh, auth: keys.auth } };
      ctx.sql.exec('UPDATE push_subscriptions SET doc = ? WHERE id = ?', JSON.stringify(updated), same.id);
      return view(updated);
    }
    if (same !== undefined) ctx.sql.exec('DELETE FROM push_subscriptions WHERE id = ?', same.id);
    const mine = rows
      .filter((row) => row.customer_id === customerId)
      .sort((a, b) => a.doc.createdAt.localeCompare(b.doc.createdAt));
    for (const old of mine.slice(0, Math.max(0, mine.length - MAX_PER_CUSTOMER + 1))) {
      ctx.sql.exec('DELETE FROM push_subscriptions WHERE id = ?', old.id);
    }
    const doc: SubscriptionDoc = {
      id: newId('pushSubscription'),
      customerId,
      endpoint,
      keys: { p256dh: keys.p256dh, auth: keys.auth },
      createdAt: ctx.now,
    };
    ctx.sql.exec(
      'INSERT INTO push_subscriptions (id, customer_id, doc) VALUES (?, ?, ?)',
      doc.id,
      doc.customerId,
      JSON.stringify(doc),
    );
    return view(doc);
  },
});

export const unsubscribe = defineCommand({
  input: z.object({ subscriptionId: PushSubscriptionId }),
  access: { callers: ['customer'] },
  run(ctx, input) {
    const customerId = requireCustomer(ctx.sql, ctx.caller);
    ctx.setActor({ kind: 'customer', customerId });
    const deleted = ctx.sql.exec(
      'DELETE FROM push_subscriptions WHERE id = ? AND customer_id = ? RETURNING id',
      input.subscriptionId,
      customerId,
    );
    if (deleted.length === 0) throw new ApiProblem('notFound');
    return null;
  },
});

// For the push outbox -----------------------------------------------------------------------------------------------

export function subscriptionsOf(
  sql: RoomSql,
  customerId: CustomerIdType,
): readonly (StoredSubscription & { readonly id: SubscriptionId })[] {
  return sql
    .all(Row, 'SELECT id, customer_id, doc FROM push_subscriptions WHERE customer_id = ?', customerId)
    .map((row) => ({ id: row.doc.id, endpoint: row.doc.endpoint, keys: row.doc.keys }));
}

export function deleteSubscription(sql: RoomSql, id: SubscriptionId): void {
  sql.exec('DELETE FROM push_subscriptions WHERE id = ?', id);
}

/** Deletes a customer's subscriptions once none of their orders is open any more. Returns how many went. */
export function forgetClosedCustomer(sql: RoomSql, customerId: CustomerIdType): number {
  const open = sql.one(
    z.object({ n: z.int() }),
    `SELECT count(*) AS n FROM orders WHERE customer_id = ? AND status IN ('awaitingPayment', 'placed', 'ready')`,
    customerId,
  );
  if ((open?.n ?? 0) > 0) return 0;
  return sql.exec('DELETE FROM push_subscriptions WHERE customer_id = ? RETURNING id', customerId).length;
}
