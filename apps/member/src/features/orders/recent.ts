import { useSyncExternalStore } from 'react';
import { z } from 'zod';

import { OrderId } from '@comandes/contract';
import type { EventId, OrderId as OrderIdValue } from '@comandes/domain';

import { readJson, storageKeys, writeJson } from '@/platform/storage';

import { RECENT_ORDERS, withRecent } from './find.ts';

/**
 * «Vistes fa poc»: the orders last opened on this device at an event, newest first, so «Cercar» can offer them before
 * anything is typed (Apple's search guidance: recent items, removable). Kept in the device's storage, checked with
 * Zod on every read; on a shared tablet it's the bar's own memory, whoever is using it.
 */
const RecentSchema = z.array(OrderId).max(RECENT_ORDERS * 2);

const listeners = new Set<() => void>();
const cache = new Map<EventId, readonly OrderIdValue[]>();
const EMPTY: readonly OrderIdValue[] = [];

function read(eventId: EventId): readonly OrderIdValue[] {
  const cached = cache.get(eventId);
  if (cached !== undefined) return cached;
  const stored = readJson(storageKeys.ordersRecent(eventId), RecentSchema) ?? EMPTY;
  cache.set(eventId, stored);
  return stored;
}

function write(eventId: EventId, list: readonly OrderIdValue[]): void {
  cache.set(eventId, list);
  writeJson(storageKeys.ordersRecent(eventId), list);
  for (const listener of listeners) listener();
}

/** An order's detail was opened on this device. */
export function rememberOrder(eventId: EventId, orderId: OrderIdValue): void {
  const current = read(eventId);
  if (current[0] === orderId) return;
  write(eventId, withRecent(current, orderId));
}

export function forgetRecentOrders(eventId: EventId): void {
  write(eventId, EMPTY);
}

export function useRecentOrders(eventId: EventId): readonly OrderIdValue[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => read(eventId),
  );
}
