import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import { contract, Order as OrderSchema } from '@comandes/contract';

import { ApiError } from '../src/api/errors.ts';
import { keys } from '../src/api/keys.ts';
import { applySocketMessage } from '../src/api/live-apply.ts';
import { isUnreadableOrder, unreadableOrders } from '../src/api/outdated.ts';
import { strictOutput, strictSocketMessage } from '../src/api/strict.ts';
import type { Order } from '../src/api/types.ts';
import { EVENT_ID, event, menu, orders } from '../src/features/orders/dev/fixtures.ts';

/** An order as a newer API might send it: a status this version doesn't know. */
function newer(order: Order): unknown {
  return { ...order, status: 'onItsWay' };
}

describe('reading the API strictly', () => {
  it('keeps the orders of a page that parse, and notes the others as unreadable', () => {
    const [first, second] = orders();
    if (first === undefined || second === undefined) throw new Error('fixtures');
    const schema = contract.orders.list['~orpc'].outputSchema;
    if (schema === undefined) throw new Error('orders.list has an output schema');
    const page = strictOutput('orders.list', schema, { items: [first, newer(second)] });
    expect(page).toStrictEqual({ items: [OrderSchema.parse(first)] });
    expect(isUnreadableOrder(EVENT_ID, second.id)).toBe(true);
    expect(unreadableOrders(EVENT_ID).find((order) => order.id === second.id)?.number).toBe(second.number);
  });

  it('refuses a single order it can’t read as outdated', () => {
    const order = orders()[2];
    if (order === undefined) throw new Error('fixtures');
    const schema = contract.orders.get['~orpc'].outputSchema;
    if (schema === undefined) throw new Error('orders.get has an output schema');
    let thrown: unknown;
    try {
      strictOutput('orders.get', schema, newer(order));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ApiError);
    expect(thrown instanceof ApiError ? thrown.kind : undefined).toBe('outdated');
  });

  it('applies a socket message that parses as it is', () => {
    const order = orders()[0];
    if (order === undefined) throw new Error('fixtures');
    const message = {
      type: 'order.upserted',
      seq: 2000,
      prevSeq: 1999,
      at: order.updatedAt,
      order,
      change: { type: 'order.ready' },
    };
    const strict = strictSocketMessage(message);
    expect(strict.kind).toBe('message');
  });

  it('takes an order that changed into something unreadable out of the caches', () => {
    const client = new QueryClient();
    const all = orders().filter((order) => order.status === 'placed' || order.status === 'ready');
    const target = all[0];
    if (target === undefined) throw new Error('fixtures');
    client.setQueryData(keys.orders.open(EVENT_ID), all);
    client.setQueryData(keys.orders.detail(EVENT_ID, target.id), target);
    const strict = strictSocketMessage({
      type: 'order.upserted',
      seq: 3000,
      prevSeq: 2999,
      at: target.updatedAt,
      order: newer(target),
      change: { type: 'order.updated_somehow' },
    });
    expect(strict).toStrictEqual({ kind: 'unreadableOrder', seq: 3000, orderId: target.id });
    expect(applySocketMessage(client, EVENT_ID, strict)).toBeUndefined();
    expect(client.getQueryData<Order[]>(keys.orders.open(EVENT_ID))?.some((order) => order.id === target.id)).toBe(
      false,
    );
    expect(client.getQueryData(keys.orders.detail(EVENT_ID, target.id))).toBeUndefined();
    expect(client.getQueryData(keys.event.liveCursor(EVENT_ID))).toStrictEqual({ seq: 3000 });
  });

  it('applies the readable parts of a snapshot', () => {
    const client = new QueryClient();
    const [good, bad] = orders();
    if (good === undefined || bad === undefined) throw new Error('fixtures');
    const strict = strictSocketMessage({
      type: 'snapshot',
      seq: 10,
      at: good.updatedAt,
      event: event(),
      menu: menu(),
      orders: [good, newer(bad)],
    });
    expect(strict.kind).toBe('partialSnapshot');
    applySocketMessage(client, EVENT_ID, strict);
    expect(client.getQueryData<Order[]>(keys.orders.open(EVENT_ID))?.map((order) => order.id)).toStrictEqual([good.id]);
    expect(client.getQueryData(keys.event.menu(EVENT_ID))).toStrictEqual(menu());
  });

  it('reads the menu again when a category comes in a shape it can’t read', () => {
    const client = new QueryClient();
    const strict = strictSocketMessage({
      type: 'menu.category_updated',
      seq: 78,
      prevSeq: 77,
      at: '2026-12-27T20:00:00.000Z',
      category: { id: 'cat_newer', name: 'Begudes' },
    });
    expect(strict).toStrictEqual({ kind: 'skip', seq: 78, refetch: 'menu' });
    client.setQueryData(keys.event.menu(EVENT_ID), menu());
    applySocketMessage(client, EVENT_ID, strict);
    expect(client.getQueryState(keys.event.menu(EVENT_ID))?.isInvalidated).toBe(true);
    expect(client.getQueryData(keys.event.liveCursor(EVENT_ID))).toStrictEqual({ seq: 78 });
  });

  it('follows the seq of a message type it doesn’t know', () => {
    const client = new QueryClient();
    const strict = strictSocketMessage({ type: 'something.new', seq: 77, prevSeq: 76, at: '2026-12-27T20:00:00.000Z' });
    expect(strict).toStrictEqual({ kind: 'skip', seq: 77, refetch: undefined });
    applySocketMessage(client, EVENT_ID, strict);
    expect(client.getQueryData(keys.event.liveCursor(EVENT_ID))).toStrictEqual({ seq: 77 });
  });
});
