import { dehydrate, hydrate, MutationObserver, onlineManager, QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { exampleId } from '@comandes/contract';
import type { OrderId } from '@comandes/domain';

import { ApiError } from '../src/api/errors.ts';
import { registerMutation, type MutationDefinition } from '../src/api/mutation-core.ts';
import type { Order } from '../src/api/types.ts';
import { submitDelivery } from '../src/features/bar/delivery.ts';
import { demoOrders } from '../src/features/bar/fixtures.ts';

const first = { orderId: exampleId('order', 1) };
const second = { orderId: exampleId('order', 2) };
const [order] = demoOrders(Date.now());
if (order === undefined) throw new Error('Missing fixture');
const result = order;
type Change = MutationDefinition<{ readonly orderId: OrderId }, Order>;
const deps = { normalizeError: () => new ApiError('network', 'offline'), notifyError: vi.fn() };

afterEach(() => {
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

describe('concurrent tablet actions', () => {
  it('sends a different order while the first is still waiting, but keeps its dispatch behind its own ready tap', async () => {
    vi.useFakeTimers();
    const client = new QueryClient();
    const deferred = Promise.withResolvers<Order>();
    const sent: string[] = [];
    const ready: Change = {
      key: ['bar', 'ticketReady'],
      run: (input, r) => {
        sent.push(r.idempotencyKey);
        return input.orderId === first.orderId ? deferred.promise : Promise.resolve(result);
      },
    };
    const dispatch: Change = {
      key: ['bar', 'dispatch'],
      run: (_input, r) => {
        sent.push(r.idempotencyKey);
        return Promise.resolve(result);
      },
    };
    registerMutation(client, ready, deps);
    registerMutation(client, dispatch, deps);
    const pending = submitDelivery(client, ready, first, 'ready1');
    const waiting = submitDelivery(client, dispatch, first, 'dispatch1');
    const other = submitDelivery(client, ready, second, 'ready2');
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(['ready1', 'ready2']);
    deferred.resolve(result);
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all([pending, waiting, other]);
    expect(sent).toEqual(['ready1', 'ready2', 'dispatch1']);
  });

  it.each(['release', 'payment'])(
    'keeps a delivery behind a queued %s for the same order after a restart',
    async (kind) => {
      vi.useFakeTimers();
      onlineManager.setOnline(false);
      const client = new QueryClient();
      const sent: string[] = [];
      const gate = Promise.withResolvers<Order>();
      const prior: MutationDefinition<unknown, Order> = {
        key: ['orders', kind],
        run: () => {
          sent.push(kind);
          return gate.promise;
        },
      };
      const change: Change = {
        key: ['bar', 'dispatch'],
        run: (_input, r) => {
          sent.push(r.idempotencyKey);
          return Promise.resolve(result);
        },
      };
      const fresh = new QueryClient();
      for (const cache of [client, fresh]) {
        registerMutation(cache, prior, deps);
        registerMutation(cache, change, deps);
      }
      const input = kind === 'payment' ? { target: { kind: 'order', ...first } } : first;
      const observer = new MutationObserver<Order, ApiError, unknown>(client, { mutationKey: prior.key });
      void observer.mutate({ input, idempotencyKey: 'original' });
      void submitDelivery(client, change, first, 'send-first');
      void submitDelivery(client, change, second, 'send-second');
      await vi.advanceTimersByTimeAsync(0);
      hydrate(fresh, structuredClone(dehydrate(client)));
      onlineManager.setOnline(true);
      const resumed = fresh.resumePausedMutations();
      await vi.advanceTimersByTimeAsync(0);
      expect(sent).toEqual([kind, 'send-second']);
      gate.resolve(result);
      await resumed;
      expect(sent).toEqual([kind, 'send-second', 'send-first']);
    },
  );

  it('preserves order and idempotency keys through an offline restart', async () => {
    vi.useFakeTimers();
    onlineManager.setOnline(false);
    const client = new QueryClient();
    const sent: string[] = [];
    const change: Change = {
      key: ['bar', 'ticketReady'],
      run: (_input, r) => {
        sent.push(r.idempotencyKey);
        return Promise.resolve(result);
      },
    };
    registerMutation(client, change, deps);
    void submitDelivery(client, change, first, 'key-a');
    void submitDelivery(client, change, first, 'key-b');
    await vi.advanceTimersByTimeAsync(0);
    const state = structuredClone(dehydrate(client));
    expect(state.mutations.map((m) => m.scope?.id)).toEqual([`bar:${first.orderId}`, `bar:${first.orderId}`]);
    const fresh = new QueryClient();
    registerMutation(fresh, change, deps);
    hydrate(fresh, state);
    onlineManager.setOnline(true);
    await fresh.resumePausedMutations();
    expect(sent).toEqual(['key-a', 'key-b']);
  });
});
