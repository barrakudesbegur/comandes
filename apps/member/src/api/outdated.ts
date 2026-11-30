import { useSyncExternalStore } from 'react';

/**
 * Orders this app can't read: the API is newer and sent a status, a handover or a payment method this version
 * doesn't know. They're kept out of the strict caches (so no rule and no action ever runs on them), and listed here
 * so screens can still show them, read-only, with «Actualitza l'app». A later version of the order that parses takes
 * it off the list.
 */
export interface UnreadableOrder {
  readonly id: string;
  readonly eventId: string;
  /** The number to call out, when the raw order has a readable one. */
  readonly number?: number;
}

const byEvent = new Map<string, readonly UnreadableOrder[]>();
const listeners = new Set<() => void>();
const EMPTY: readonly UnreadableOrder[] = [];

function emit(): void {
  for (const listener of listeners) listener();
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What can be read off a raw order that doesn't parse: its id and event, and its number. */
export function unreadableOrderOf(raw: unknown): UnreadableOrder | undefined {
  if (!isRecord(raw)) return undefined;
  const { id, eventId, number } = raw;
  if (typeof id !== 'string' || !id.startsWith('ord_') || typeof eventId !== 'string') return undefined;
  return typeof number === 'number' && Number.isInteger(number) ? { id, eventId, number } : { id, eventId };
}

export function noteUnreadableOrder(raw: unknown): UnreadableOrder | undefined {
  const order = unreadableOrderOf(raw);
  if (order === undefined) return undefined;
  const current = byEvent.get(order.eventId) ?? EMPTY;
  byEvent.set(order.eventId, [...current.filter((candidate) => candidate.id !== order.id), order]);
  emit();
  return order;
}

export function forgetUnreadableOrder(eventId: string, orderId: string): void {
  const current = byEvent.get(eventId);
  if (current?.some((candidate) => candidate.id === orderId) !== true) return;
  byEvent.set(
    eventId,
    current.filter((candidate) => candidate.id !== orderId),
  );
  emit();
}

export function unreadableOrders(eventId: string): readonly UnreadableOrder[] {
  return byEvent.get(eventId) ?? EMPTY;
}

export function isUnreadableOrder(eventId: string, orderId: string): boolean {
  return unreadableOrders(eventId).some((candidate) => candidate.id === orderId);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The event's orders this app can't read, for a read-only row with «Actualitza l'app». */
export function useUnreadableOrders(eventId: string): readonly UnreadableOrder[] {
  return useSyncExternalStore(
    subscribe,
    () => unreadableOrders(eventId),
    () => unreadableOrders(eventId),
  );
}
