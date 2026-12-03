import { z } from 'zod';

import {
  OrderId as OrderIdSchema,
  OrderStatus,
  PaymentState,
  StationId as StationIdSchema,
  TableId as TableIdSchema,
  Timestamp,
} from '@comandes/contract';
import { mayReadOrders, stationTickets } from '@comandes/domain';

import { ApiProblem } from '../../http/problem.ts';
import { defineQuery, type QueryContext } from '../../room/framework.ts';
import { customerByTokenHash } from '../../room/handlers/customers.ts';
import { moneyOf, type OrderDoc, orders, orderView } from './store.ts';
import { byKey } from './util.ts';

/**
 * Reading orders. A customer token reaches its own orders; a member the event's (never one still waiting for its
 * payment); a secret key with the `orders` scope the orders placed through its own API client (`apiClientId`), the
 * same ones its webhooks tell it about (integrations/webhooks/outbox.ts › `wants`), and with `updatedSince` the ones
 * changed since then, oldest change first, to catch up on missed webhooks. So quina's server never reads the bar's or
 * the customer app's orders. Served from memory.
 */

const ListInput = z.object({
  status: z.array(OrderStatus).exactOptional(),
  paymentState: z.array(PaymentState).exactOptional(),
  stationId: StationIdSchema.exactOptional(),
  tableId: TableIdSchema.exactOptional(),
  mine: z.boolean().exactOptional(),
  updatedSince: Timestamp.exactOptional(),
  cursor: z.string().max(512).exactOptional(),
  limit: z.int().min(1).max(200),
});
type ListInput = z.output<typeof ListInput>;

function customerOf(ctx: QueryContext) {
  if (ctx.caller.kind !== 'customer') return undefined;
  const customer = customerByTokenHash(ctx.sql, ctx.caller.tokenHash);
  if (customer === undefined) throw new ApiProblem('unauthorized', {}, 'Unknown customer token for this event.');
  return customer;
}

function requireOrdersScope(ctx: QueryContext): void {
  if (ctx.caller.kind === 'secret' && !mayReadOrders(ctx.caller.scopes, ctx.room.eventId)) {
    throw new ApiProblem('forbidden', { action: 'order.read' }, 'This key has no `orders` scope for this event.');
  }
}

/** A secret key reads only the orders placed through its own API client, like its webhooks. */
function placedThrough(doc: OrderDoc, apiClientId: string): boolean {
  return doc.apiClientId === apiClientId;
}

function matches(doc: OrderDoc, input: ListInput, me: string | undefined): boolean {
  if (input.status !== undefined && !input.status.includes(doc.status)) return false;
  if (input.paymentState !== undefined && !input.paymentState.includes(moneyOf(doc).paymentState)) return false;
  if (input.stationId !== undefined && !stationTickets(doc).some((ticket) => ticket.stationId === input.stationId)) {
    return false;
  }
  if (input.tableId !== undefined) {
    const { handover } = doc;
    if (handover.kind !== 'delivery' || handover.destination.kind !== 'table') return false;
    if (handover.destination.tableId !== input.tableId) return false;
  }
  // Mine: placed by me, or I carry some of it (ADR 0012).
  const carrying =
    me !== undefined && doc.lines.some((line) => line.handedOver === undefined && line.taken?.memberId === me);
  if (input.mine === true && doc.placedBy?.memberId !== me && !carrying) return false;
  if (input.updatedSince !== undefined && doc.updatedAt <= input.updatedSince) return false;
  return true;
}

/** A page of orders. The cursor is the last item's sort key. */
function paginate(docs: readonly OrderDoc[], key: (doc: OrderDoc) => string, input: ListInput, descending: boolean) {
  const sorted = [...docs].sort(byKey(key));
  if (descending) sorted.reverse();
  const after =
    input.cursor === undefined
      ? sorted
      : sorted.filter((doc) => (descending ? key(doc) < (input.cursor ?? '') : key(doc) > (input.cursor ?? '')));
  const page = after.slice(0, input.limit);
  const last = page.at(-1);
  return { page, ...(after.length > input.limit && last !== undefined ? { nextCursor: key(last) } : {}) };
}

/** The change order: the seq of the last change, zero-padded so it sorts as a string. */
const changeKey = (doc: OrderDoc): string => String(doc.seq).padStart(12, '0');

export const list = defineQuery({
  input: ListInput,
  access: { callers: ['member', 'customer', 'secret'], action: 'order.read' },
  run(ctx, input) {
    const all = [...orders(ctx.room).values()];
    switch (ctx.caller.kind) {
      case 'customer': {
        const customer = customerOf(ctx);
        const own = all.filter((doc) => doc.customerId === customer?.id && matches(doc, input, undefined));
        const { page, ...rest } = paginate(own, (doc) => doc.id, input, true);
        return { items: page.map((doc) => orderView(doc, 'customer')), ...rest };
      }
      case 'secret': {
        requireOrdersScope(ctx);
        const { apiClientId } = ctx.caller;
        const changed = all.filter((doc) => placedThrough(doc, apiClientId) && matches(doc, input, undefined));
        const { page, ...rest } = paginate(changed, changeKey, input, false);
        return { items: page.map((doc) => orderView(doc, 'customer')), ...rest };
      }
      default: {
        const me = ctx.caller.kind === 'member' ? ctx.caller.member.id : undefined;
        const visible = all.filter((doc) => doc.placedAt !== undefined && matches(doc, input, me));
        const { page, ...rest } =
          input.updatedSince === undefined
            ? paginate(visible, (doc) => doc.id, input, true)
            : paginate(visible, changeKey, input, false);
        return { items: page.map((doc) => orderView(doc, 'member')), ...rest };
      }
    }
  },
});

export const get = defineQuery({
  input: z.object({ orderId: OrderIdSchema }),
  access: { callers: ['member', 'customer', 'secret'], action: 'order.read' },
  run(ctx, input) {
    const doc = orders(ctx.room).get(input.orderId);
    switch (ctx.caller.kind) {
      case 'customer': {
        const customer = customerOf(ctx);
        if (doc === undefined || doc.customerId !== customer?.id) throw new ApiProblem('notFound');
        return orderView(doc, 'customer');
      }
      case 'secret':
        requireOrdersScope(ctx);
        // Another app's order, or the bar's, is no business of this key: the same answer as an order that isn't there.
        if (doc === undefined || !placedThrough(doc, ctx.caller.apiClientId)) throw new ApiProblem('notFound');
        return orderView(doc, 'customer');
      default:
        if (doc?.placedAt === undefined) throw new ApiProblem('notFound');
        return orderView(doc, 'member');
    }
  },
});
