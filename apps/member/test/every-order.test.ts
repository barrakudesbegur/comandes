import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import {
  CATCH_UP_OVERLAP_MS,
  catchUpSince,
  fetchEveryOrder,
  mergeOrders,
  newestUpdate,
  type ListSync,
} from '../src/api/every-order.ts';
import { keys } from '../src/api/keys.ts';
import { restoreSnapshot, takeSnapshot } from '../src/api/mutation-core.ts';
import type { Order } from '../src/api/types.ts';
import { EVENT_ID, orders } from '../src/features/orders/dev/fixtures.ts';

const all = orders();

function first(): Order {
  const order = all[0];
  if (order === undefined) throw new Error('No fixture orders');
  return order;
}

const byIdDescending = (list: readonly Order[]): string[] => list.map((order) => order.id);

describe('catching up on every order', () => {
  it('fetches everything until a fetch has said how far it got', () => {
    expect(catchUpSince(undefined, all)).toBeUndefined();
    expect(catchUpSince({ through: '2026-12-27T21:00:00.000Z', count: 0 }, undefined)).toBeUndefined();
    expect(catchUpSince({ through: 'not a time', count: 0 }, all)).toBeUndefined();
  });

  it('fetches everything again when the list holds fewer orders than the last fetch left (it was put back)', () => {
    expect(catchUpSince({ through: '2026-12-27T21:00:00.000Z', count: all.length + 1 }, all)).toBeUndefined();
  });

  it('then asks for what changed, reaching a minute back', () => {
    expect(CATCH_UP_OVERLAP_MS).toBe(60_000);
    expect(catchUpSince({ through: '2026-12-27T21:00:00.000Z', count: all.length }, all)).toBe(
      '2026-12-27T20:59:00.000Z',
    );
  });

  it('knows the newest change among what came', () => {
    const newest = all
      .map((order) => order.updatedAt)
      .sort()
      .at(-1);
    expect(newestUpdate(all)).toBe(newest);
    expect(newestUpdate([], '2026-12-27T21:00:00.000Z')).toBe('2026-12-27T21:00:00.000Z');
    expect(newestUpdate(all, '2099-01-01T00:00:00.000Z')).toBe('2099-01-01T00:00:00.000Z');
  });
});

describe('merging orders', () => {
  it('keeps the newest copy of each order, newest order first', () => {
    const order = first();
    const newer = { ...order, seq: order.seq + 5, status: 'handedOver' as const };
    const merged = mergeOrders(all, [newer]);
    expect(merged).toHaveLength(all.length);
    expect(merged.find((candidate) => candidate.id === order.id)?.status).toBe('handedOver');
    expect(byIdDescending(merged)).toEqual(byIdDescending(all).sort().reverse());
  });

  it('never lets an older copy undo a newer one, nor an older version an optimistic change', () => {
    const order = first();
    const optimistic = { ...order, version: order.version + 1, status: 'handedOver' as const };
    expect(mergeOrders([optimistic], [order])[0]?.status).toBe('handedOver');
    const older = { ...order, seq: order.seq - 1, status: 'cancelled' as const };
    expect(mergeOrders([order], [older])[0]?.status).toBe(order.status);
  });
});

describe('fetching every order', () => {
  it('fetches all of it first, then only what changed, merged into what the cache holds', async () => {
    const client = new QueryClient();
    const listKey = keys.orders.list(EVENT_ID, {});
    const fetch = vi.fn(async (since: string | undefined) => {
      await Promise.resolve();
      return since === undefined ? all : [{ ...first(), seq: first().seq + 1, updatedAt: '2099-01-01T00:00:00.000Z' }];
    });

    const whole = await fetchEveryOrder(client, EVENT_ID, fetch);
    expect(fetch).toHaveBeenLastCalledWith(undefined);
    expect(whole).toHaveLength(all.length);
    client.setQueryData(listKey, whole);
    const sync = client.getQueryData<ListSync>(keys.orders.listSync(EVENT_ID));
    expect(sync?.through).toBe(newestUpdate(all));

    const caughtUp = await fetchEveryOrder(client, EVENT_ID, fetch);
    expect(fetch).toHaveBeenLastCalledWith(catchUpSince(sync, whole));
    expect(caughtUp).toHaveLength(all.length);
    expect(caughtUp.find((order) => order.id === first().id)?.seq).toBe(first().seq + 1);
    expect(client.getQueryData<ListSync>(keys.orders.listSync(EVENT_ID))?.through).toBe('2099-01-01T00:00:00.000Z');
  });

  it('leaves the sync where it was when the fetch was cancelled', async () => {
    const client = new QueryClient();
    const controller = new AbortController();
    const fetch = async (): Promise<readonly Order[]> => {
      await Promise.resolve();
      controller.abort();
      return all;
    };
    await fetchEveryOrder(client, EVENT_ID, fetch, controller.signal);
    expect(client.getQueryData(keys.orders.listSync(EVENT_ID))).toBeUndefined();
  });

  it('is put back with the list by a mutation’s rollback', () => {
    const client = new QueryClient();
    const listKey = keys.orders.list(EVENT_ID, {});
    client.setQueryData(listKey, all.slice(1));
    client.setQueryData<ListSync>(keys.orders.listSync(EVENT_ID), { through: '2026-12-27T21:00:00.000Z', count: 1 });
    const snapshot = takeSnapshot(client, listKey);
    client.setQueryData(listKey, all);
    client.setQueryData<ListSync>(keys.orders.listSync(EVENT_ID), { through: '2099-01-01T00:00:00.000Z', count: 9 });
    restoreSnapshot(client, snapshot);
    expect(client.getQueryData(listKey)).toEqual(all.slice(1));
    expect(client.getQueryData<ListSync>(keys.orders.listSync(EVENT_ID))?.through).toBe('2026-12-27T21:00:00.000Z');
  });
});
