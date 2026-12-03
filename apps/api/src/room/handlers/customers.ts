import { z } from 'zod';

import { ApiClientId as ApiClientIdSchema, CustomerId as CustomerIdSchema } from '@comandes/contract';
import type { ApiClientId, CustomerId, CustomerToken } from '@comandes/domain';

import { hashToken, newId, token } from '../../auth/crypto.ts';
import { sealForReplay } from '../../auth/sealed.ts';
import { ApiProblem } from '../../http/problem.ts';
import { type CommandContext, defineCommand, defineQuery } from '../framework.ts';
import { docColumn, type RoomSql } from '../sql.ts';

/**
 * Customers: an anonymous identity for one phone at one event. The phone keeps a customer token (`ct_`, 160 bits);
 * the room keeps only its hash (keyed with SESSION_PEPPER), as the customers table's key, so finding the customer
 * of a request is one primary-key read. Blocking stops their new orders.
 */

export const CustomerDoc = z.object({
  id: CustomerIdSchema,
  apiClientId: ApiClientIdSchema.exactOptional(),
  blocked: z.boolean(),
  blockedAt: z.string().exactOptional(),
  blockedBy: z.string().exactOptional(),
  createdAt: z.string(),
});
export type CustomerDoc = z.output<typeof CustomerDoc>;

const CustomerRow = z.object({ token_hash: z.string(), doc: docColumn(CustomerDoc) });

export function customerByTokenHash(sql: RoomSql, tokenHash: string): CustomerDoc | undefined {
  return sql.one(CustomerRow, 'SELECT token_hash, doc FROM customers WHERE token_hash = ?', tokenHash)?.doc;
}

export function customerById(
  sql: RoomSql,
  id: CustomerId,
): { readonly tokenHash: string; readonly doc: CustomerDoc } | undefined {
  const row = sql.one(CustomerRow, 'SELECT token_hash, doc FROM customers WHERE id = ?', id);
  return row === undefined ? undefined : { tokenHash: row.token_hash, doc: row.doc };
}

export interface NewCustomerToken {
  readonly token: CustomerToken;
  readonly tokenHash: string;
  readonly id: CustomerId;
  /** The token sealed for the command's idempotency record, when it has one (`recordAs`). */
  readonly replayToken?: string;
}

/** Makes a token and its hash (async, so it runs in a command's `prepare`), sealed for the replay record too. */
export async function prepareCustomer(pepper: string, idempotencyKey: string | undefined): Promise<NewCustomerToken> {
  const value = token('customer');
  return {
    token: value,
    tokenHash: await hashToken(pepper, value),
    id: newId('customer'),
    ...(idempotencyKey === undefined ? {} : { replayToken: await sealForReplay(pepper, idempotencyKey, value) }),
  };
}

/** The token as an idempotency record keeps it: sealed (or left out, with no record to keep). */
export function recordedToken(prepared: NewCustomerToken): string {
  return prepared.replayToken ?? '';
}

/** Writes a new customer (one row) and makes it the command's actor. */
export function insertCustomer(
  ctx: CommandContext<unknown>,
  prepared: NewCustomerToken,
  apiClientId: ApiClientId | undefined,
): CustomerDoc {
  const doc: CustomerDoc = {
    id: prepared.id,
    ...(apiClientId === undefined ? {} : { apiClientId }),
    blocked: false,
    createdAt: ctx.now,
  };
  ctx.sql.exec(
    'INSERT INTO customers (token_hash, id, doc) VALUES (?, ?, ?)',
    prepared.tokenHash,
    prepared.id,
    JSON.stringify(doc),
  );
  ctx.setActor({ kind: 'customer', customerId: prepared.id });
  return doc;
}

/**
 * The customer behind a request with a customer token, as the command's actor. Unknown tokens are `unauthorized`.
 * W2's order commands call this first.
 */
export function requireCustomer(ctx: CommandContext<unknown>): CustomerDoc {
  if (ctx.caller.kind !== 'customer') throw new ApiProblem('unauthorized', {}, 'A customer token is needed.');
  const customer = customerByTokenHash(ctx.sql, ctx.caller.tokenHash);
  if (customer === undefined) throw new ApiProblem('unauthorized', {}, 'Unknown customer token for this event.');
  ctx.setActor({ kind: 'customer', customerId: customer.id });
  return customer;
}

/** `POST /events/{eventId}/customers`: a customer and its token. Only while the event takes orders. */
export const create = defineCommand({
  input: z.object({}),
  access: { callers: ['client'] },
  prepare: (ctx) => prepareCustomer(ctx.config.sessionPepper, ctx.idempotencyKey),
  run(ctx) {
    if (ctx.room.status !== 'open') throw new ApiProblem('eventNotOpen', { eventStatus: ctx.room.status });
    const prepared = ctx.prepared;
    const apiClientId = ctx.caller.kind === 'client' ? ctx.caller.apiClientId : undefined;
    insertCustomer(ctx, prepared, apiClientId);
    return { customerId: prepared.id, token: prepared.token };
  },
  // The new token is kept sealed in the idempotency record (S7).
  recordAs: (output, prepared) => ({ ...output, token: recordedToken(prepared) }),
});

/** `GET …/customers/me`: who this token is, and the app that made it (the Worker signs its proof). */
export const me = defineQuery({
  input: z.object({}),
  access: { callers: ['customer'] },
  run(ctx) {
    if (ctx.caller.kind !== 'customer') throw new ApiProblem('unauthorized');
    const doc = customerByTokenHash(ctx.sql, ctx.caller.tokenHash);
    if (doc === undefined) throw new ApiProblem('unauthorized', {}, 'Unknown customer token for this event.');
    return { customerId: doc.id, ...(doc.apiClientId === undefined ? {} : { apiClientId: doc.apiClientId }) };
  },
});

export const CustomerView = z.object({
  id: CustomerIdSchema,
  blocked: z.boolean(),
  createdAt: z.string(),
  orderCount: z.int().min(0),
});

function orderCounts(sql: RoomSql): Map<string, number> {
  const rows = sql.all(
    z.object({ customer_id: z.string(), n: z.int() }),
    'SELECT customer_id, count(*) AS n FROM orders WHERE customer_id IS NOT NULL GROUP BY customer_id',
  );
  return new Map(rows.map((row) => [row.customer_id, row.n]));
}

function view(doc: CustomerDoc, counts: ReadonlyMap<string, number>): z.output<typeof CustomerView> {
  return { id: doc.id, blocked: doc.blocked, createdAt: doc.createdAt, orderCount: counts.get(doc.id) ?? 0 };
}

export const list = defineQuery({
  input: z.object({
    blocked: z.boolean().exactOptional(),
    cursor: z.string().exactOptional(),
    limit: z.int().min(1).max(200),
  }),
  access: { callers: ['member'], action: 'customer.block' },
  run(ctx, input) {
    const rows = ctx.sql.all(CustomerRow, 'SELECT token_hash, doc FROM customers');
    const counts = orderCounts(ctx.sql);
    const all = rows
      .map((row) => row.doc)
      .filter((doc) => input.blocked === undefined || doc.blocked === input.blocked)
      .filter((doc) => input.cursor === undefined || doc.id > input.cursor)
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    const items = all.slice(0, input.limit).map((doc) => view(doc, counts));
    const last = items.at(-1);
    return all.length > input.limit && last !== undefined ? { items, nextCursor: last.id } : { items };
  },
});

function setBlocked(blocked: boolean) {
  return defineCommand({
    input: z.object({ customerId: CustomerIdSchema }),
    access: { callers: ['member'], action: 'customer.block', target: (input) => input.customerId },
    run(ctx, input) {
      const found = customerById(ctx.sql, input.customerId);
      if (found === undefined) throw new ApiProblem('notFound');
      const by = ctx.actor.kind === 'member' ? ctx.actor.memberId : undefined;
      const doc: CustomerDoc = blocked
        ? { ...found.doc, blocked: true, blockedAt: ctx.now, ...(by === undefined ? {} : { blockedBy: by }) }
        : {
            id: found.doc.id,
            ...(found.doc.apiClientId === undefined ? {} : { apiClientId: found.doc.apiClientId }),
            blocked: false,
            createdAt: found.doc.createdAt,
          };
      if (found.doc.blocked !== blocked) {
        ctx.sql.exec('UPDATE customers SET doc = ? WHERE token_hash = ?', JSON.stringify(doc), found.tokenHash);
        const type = blocked ? 'customer.blocked' : 'customer.unblocked';
        ctx.emit({
          type,
          members: { type: 'changed', resource: 'customers', change: ctx.change(type) },
          audit: { action: 'customer.block', target: { kind: 'customer', id: input.customerId }, after: { blocked } },
        });
      }
      return view(doc, orderCounts(ctx.sql));
    },
  });
}

export const block = setBlocked(true);
export const unblock = setBlocked(false);
