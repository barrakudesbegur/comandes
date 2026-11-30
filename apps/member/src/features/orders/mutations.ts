// First: a dev build on the fake API patches fetch before anything calls it (dev/install.ts).
import './dev/install.ts';

import type { QueryClient } from '@tanstack/react-query';

import type { EventId, GiveAwayReason, LineId, LineRemovalReason, MemberId, OrderId } from '@comandes/domain';

import {
  api,
  defineMutation,
  errorMessage,
  isOpenOrder,
  keys,
  queryClient,
  takeSnapshot,
  upsertOrder,
  type ApiError,
  type Order,
} from '@/api';
import { haptics } from '@/platform/haptics';
import { toast } from '@/ui';

import {
  optimisticCancel,
  optimisticGiveAway,
  optimisticHandOver,
  optimisticRemoveLine,
  optimisticTake,
  owes,
} from './model.ts';
import { s } from './strings.ts';

/**
 * The orders feature's mutations (ARCHITECTURE.md › Data): handing over, taking deliveries, removing and giving away
 * lines, cancelling, and the age check. Each one is optimistic (the change shows at once, the snapshot comes back with
 * a toast if it fails), carries its Idempotency-Key, and sends `If-Match` where the contract asks for it. Manager
 * actions take a one-use `approval` from the PIN pad (approval.ts).
 *
 * A conflict (`versionConflict`: somebody changed the order first) plays the warning haptic, says so, and refetches
 * the order instead of the plain error toast.
 */

const now = (): string => new Date().toISOString();

interface OrderTarget {
  readonly eventId: EventId;
  readonly orderId: OrderId;
}

/** The order's version the member saw, for `If-Match`. */
interface Guarded extends OrderTarget {
  readonly version: number;
  /** The member doing it, recorded on the optimistic copy (the server records the real one). */
  readonly memberId: MemberId;
  readonly approval?: `apr_${string}` | undefined;
}

/** Everywhere an order is cached: the open list, its detail, and the list of orders that still owe. */
function orderKeys(eventId: EventId, orderId: OrderId) {
  return [keys.orders.open(eventId), keys.orders.detail(eventId, orderId), keys.orders.owing(eventId)] as const;
}

/** Keeps «handed over but still owing» up to date: in it while the order owes money after its handover. */
export function placeOwing(client: QueryClient, order: Order): void {
  client.setQueryData<readonly Order[]>(keys.orders.owing(order.eventId), (orders) => {
    if (orders === undefined) return undefined;
    const others = orders.filter((candidate) => candidate.id !== order.id);
    const current = orders.find((candidate) => candidate.id === order.id);
    if (current !== undefined && current.seq > order.seq) return orders;
    return order.status === 'handedOver' && owes(order) ? [order, ...others] : others;
  });
}

/** The server's (or the socket's) order, everywhere it's cached. */
export function applyOrder(client: QueryClient, order: Order): void {
  upsertOrder(client, order);
  placeOwing(client, order);
}

/**
 * The optimistic step for one order: stop fetches that would overwrite it, snapshot every place it's cached, and put
 * the changed copy there. A closed order leaves the open list (and joins «still owing» if it owes).
 */
async function changeOrder(
  client: QueryClient,
  target: OrderTarget,
  change: (order: Order) => Order,
): Promise<ReturnType<typeof takeSnapshot>> {
  const cached = orderKeys(target.eventId, target.orderId);
  await Promise.all(cached.map((queryKey) => client.cancelQueries({ queryKey })));
  const snapshot = takeSnapshot(client, ...cached);
  const source =
    client.getQueryData<Order>(keys.orders.detail(target.eventId, target.orderId)) ??
    client.getQueryData<readonly Order[]>(keys.orders.open(target.eventId))?.find((o) => o.id === target.orderId) ??
    client.getQueryData<readonly Order[]>(keys.orders.owing(target.eventId))?.find((o) => o.id === target.orderId);
  if (source === undefined) return snapshot;
  const next = change(source);
  client.setQueryData<Order>(keys.orders.detail(target.eventId, target.orderId), next);
  client.setQueryData<readonly Order[]>(keys.orders.open(target.eventId), (orders) => {
    if (orders === undefined) return undefined;
    const rest = orders.filter((order) => order.id !== next.id);
    return isOpenOrder(next) ? orders.map((order) => (order.id === next.id ? next : order)) : rest;
  });
  placeOwing(client, next);
  return snapshot;
}

/** The toast for an order command's failure. A conflict refetches and warns; the rest get the usual message. */
function orderError(target: OrderTarget) {
  return (error: ApiError): string | null => {
    if (error.is('versionConflict') || error.is('invalidTransition')) {
      haptics.warning();
      toast.show({ message: s.conflict, tone: 'info' });
      for (const queryKey of orderKeys(target.eventId, target.orderId)) {
        void queryClient.invalidateQueries({ queryKey });
      }
      return null;
    }
    return errorMessage(error);
  };
}

// Handing over ------------------------------------------------------------------------------------------------------

/**
 * «Lliurar» / «Lliurat». No `If-Match`: handing over is safe whatever changed meanwhile (a payment, a line), and a
 * payment queued just before it would otherwise make it conflict.
 */
export const handOver = defineMutation({
  key: ['orders', 'handOver'],
  run: (input: OrderTarget, { idempotencyKey }) =>
    api.orders.handOver({ params: { eventId: input.eventId, orderId: input.orderId } }, { idempotencyKey }),
  optimistic: (client, input) => changeOrder(client, input, (order) => optimisticHandOver(order, now())),
  onSuccess: applyOrder,
  errorMessage: (error, input) => orderError(input)(error),
});

/** «M'ho emporto»: they show as taken for everyone, at once. All or nothing, like the API. */
export const takeOrders = defineMutation({
  key: ['orders', 'take'],
  run: (input: { readonly eventId: EventId; readonly orderIds: readonly OrderId[]; readonly memberId: MemberId }, r) =>
    api.orders.take(
      { params: { eventId: input.eventId }, body: { orderIds: [...input.orderIds] } },
      { idempotencyKey: r.idempotencyKey },
    ),
  optimistic: async (client, input) => {
    const at = now();
    const ids = new Set<string>(input.orderIds);
    const cached = [
      keys.orders.open(input.eventId),
      ...input.orderIds.map((id) => keys.orders.detail(input.eventId, id)),
    ];
    await Promise.all(cached.map((queryKey) => client.cancelQueries({ queryKey })));
    const snapshot = takeSnapshot(client, ...cached);
    client.setQueryData<readonly Order[]>(keys.orders.open(input.eventId), (orders) =>
      orders?.map((order) => (ids.has(order.id) ? optimisticTake(order, input.memberId, at) : order)),
    );
    for (const id of input.orderIds) {
      client.setQueryData<Order>(keys.orders.detail(input.eventId, id), (order) =>
        order === undefined ? undefined : optimisticTake(order, input.memberId, at),
      );
    }
    return snapshot;
  },
  onSuccess: (client, result) => {
    for (const order of result.orders) applyOrder(client, order);
  },
  errorMessage: (error, input) => {
    if (error.is('invalidTransition')) {
      haptics.warning();
      toast.show({ message: s.conflict, tone: 'info' });
      void queryClient.invalidateQueries({ queryKey: keys.orders.open(input.eventId) });
      return null;
    }
    return errorMessage(error);
  },
});

// The age check -----------------------------------------------------------------------------------------------------

/**
 * «No ha passat el DNI»: removes each alcohol line with `idCheckFailed` (no PIN needed; what was paid for them goes
 * back by the method it was paid with). One request per line, each with the version the last one returned, and its
 * own Idempotency-Key derived from the mutation's, so a replay after a drop removes nothing twice.
 */
export const failIdCheck = defineMutation({
  key: ['orders', 'failIdCheck'],
  run: async (input: Guarded & { readonly lineIds: readonly LineId[] }, { idempotencyKey }) => {
    let version = input.version;
    let order: Order | undefined;
    const refunds: Order['refunds'][number][] = [];
    for (const [index, lineId] of input.lineIds.entries()) {
      const result = await api.orders.removeLine(
        { params: { eventId: input.eventId, orderId: input.orderId, lineId }, body: { reason: 'idCheckFailed' } },
        { idempotencyKey: `${idempotencyKey}.${String(index)}`, ifMatch: version },
      );
      order = result.order;
      version = result.order.version;
      refunds.push(...result.refunds);
    }
    return { order, refunds };
  },
  optimistic: (client, input) =>
    changeOrder(client, input, (order) =>
      input.lineIds.reduce(
        (current, lineId) => optimisticRemoveLine(current, { lineId, reason: 'idCheckFailed' }, input.memberId, now()),
        order,
      ),
    ),
  onSuccess: (client, result) => {
    if (result.order !== undefined) applyOrder(client, result.order);
  },
  errorMessage: (error, input) => orderError(input)(error),
});

// Lines and cancelling --------------------------------------------------------------------------------------------

export type RemoveLineInput = Guarded & {
  readonly lineId: LineId;
  readonly reason: LineRemovalReason;
  readonly note?: string | undefined;
};

/** «Treure línia». A paid line needs a manager (the approval); what was paid for it goes back. */
export const removeLine = defineMutation({
  key: ['orders', 'removeLine'],
  run: (input: RemoveLineInput, { idempotencyKey }) =>
    api.orders.removeLine(
      {
        params: { eventId: input.eventId, orderId: input.orderId, lineId: input.lineId },
        body: { reason: input.reason, ...(input.note === undefined ? {} : { note: input.note }) },
      },
      { idempotencyKey, ifMatch: input.version, ...(input.approval === undefined ? {} : { approval: input.approval }) },
    ),
  optimistic: (client, input) =>
    changeOrder(client, input, (order) =>
      optimisticRemoveLine(
        order,
        { lineId: input.lineId, reason: input.reason, ...(input.note === undefined ? {} : { note: input.note }) },
        input.memberId,
        now(),
      ),
    ),
  onSuccess: (client, result) => {
    applyOrder(client, result.order);
  },
  errorMessage: (error, input) => orderError(input)(error),
});

export type GiveAwayLineInput = Guarded & {
  readonly lineId: LineId;
  readonly reason: GiveAwayReason;
  readonly note?: string | undefined;
};

/** «Invitar línia»: free, with a reason. A paid line needs a manager, and is refunded. */
export const giveAwayLine = defineMutation({
  key: ['orders', 'giveAwayLine'],
  run: (input: GiveAwayLineInput, { idempotencyKey }) =>
    api.orders.giveAwayLine(
      {
        params: { eventId: input.eventId, orderId: input.orderId, lineId: input.lineId },
        body: { reason: input.reason, ...(input.note === undefined ? {} : { note: input.note }) },
      },
      { idempotencyKey, ifMatch: input.version, ...(input.approval === undefined ? {} : { approval: input.approval }) },
    ),
  optimistic: (client, input) =>
    changeOrder(client, input, (order) =>
      optimisticGiveAway(
        order,
        { lineId: input.lineId, reason: input.reason, ...(input.note === undefined ? {} : { note: input.note }) },
        input.memberId,
        now(),
      ),
    ),
  onSuccess: (client, result) => {
    applyOrder(client, result.order);
  },
  errorMessage: (error, input) => orderError(input)(error),
});

export type CancelInput = Guarded & { readonly reason?: string | undefined };

/** «Cancel·lar». Unpaid and not ready: any member. Paid or ready: a manager, and its payments are refunded. */
export const cancelOrder = defineMutation({
  key: ['orders', 'cancel'],
  run: (input: CancelInput, { idempotencyKey }) =>
    api.orders.cancel(
      {
        params: { eventId: input.eventId, orderId: input.orderId },
        ...(input.reason === undefined ? {} : { body: { reason: input.reason } }),
      },
      { idempotencyKey, ifMatch: input.version, ...(input.approval === undefined ? {} : { approval: input.approval }) },
    ),
  optimistic: (client, input) =>
    changeOrder(client, input, (order) => optimisticCancel(order, input.reason, input.memberId, now())),
  onSuccess: applyOrder,
  errorMessage: (error, input) => orderError(input)(error),
});
