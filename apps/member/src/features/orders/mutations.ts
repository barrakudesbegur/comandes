// First: a dev build on the fake API patches fetch before anything calls it (dev/install.ts).
import './dev/install.ts';

import type { QueryClient } from '@tanstack/react-query';
import { getRandomBytes } from 'expo-crypto';

import {
  cents,
  createIdFactory,
  type DeliveryDestination,
  type EventId,
  type GiveAwayReason,
  type LineId,
  type LineRemovalReason,
  type MemberId,
  type OrderId,
  type StationId,
} from '@comandes/domain';

import {
  api,
  defineMutation,
  errorMessage,
  isOpenOrder,
  keys,
  placeInOrderLists,
  queryClient,
  takeSnapshot,
  upsertOrder,
  type ApiError,
  type Order,
} from '@/api';
import { haptics } from '@/platform/haptics';
import { toast } from '@/ui';

import { sendAs, type Acted } from './acting.ts';
import {
  optimisticBring,
  optimisticCancel,
  optimisticChangeHandover,
  optimisticGiveAway,
  optimisticGoCollect,
  optimisticHandOver,
  optimisticHold,
  optimisticReject,
  optimisticRelease,
  optimisticRemoveLine,
  optimisticTake,
  optimisticTicketReady,
  optimisticTicketUnready,
  type RefundRouteTotal,
} from './model.ts';
import type { CashBox } from './queries.ts';
import { bodyCents, cashOut, optimisticRefund, refundRoutesFor, type RefundBody } from './refund.ts';
import { s } from './strings.ts';

/**
 * The orders feature's mutations (ARCHITECTURE.md › Data): handing over, taking deliveries, removing and giving away
 * lines, cancelling, and the age check. Each one is optimistic (the change shows at once, the snapshot comes back with
 * a toast if it fails), carries its Idempotency-Key, and sends `If-Match` where the contract asks for it. Manager
 * actions take a one-use `approval` from the PIN pad (approval.ts).
 *
 * A conflict (`versionConflict`: somebody changed the order first) plays the warning haptic, says so, and refetches
 * the order instead of the plain error toast.
 *
 * On a shared device each input keeps its acting member (`actingMember`, acting.ts), picked at the tap, so a change
 * replayed after a drop or a restart is still in that member's name. Inputs persisted without one still run.
 */

const now = (): string => new Date().toISOString();

interface OrderTarget extends Acted {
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

/**
 * Everywhere an order is cached: the open list, its detail, the list of orders that still owe, and the list of every
 * order («Tancades», the bar's «Cobrades»).
 */
function orderKeys(eventId: EventId, orderId: OrderId) {
  return [
    keys.orders.open(eventId),
    keys.orders.detail(eventId, orderId),
    keys.orders.owing(eventId),
    keys.orders.list(eventId, {}),
  ] as const;
}

/** Keeps the list of every order and the «still owing» list up to date (the socket does it too: live-apply.ts). */
export function placeInRecent(client: QueryClient, order: Order): void {
  placeInOrderLists(client, order);
}

/** Keeps «handed over but still owing» up to date: in it while the order owes money after its handover. */
export function placeOwing(client: QueryClient, order: Order): void {
  placeInOrderLists(client, order);
}

/** The server's (or the socket's) order, everywhere it's cached. */
export function applyOrder(client: QueryClient, order: Order): void {
  upsertOrder(client, order);
  placeOwing(client, order);
  placeInRecent(client, order);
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
    client.getQueryData<readonly Order[]>(keys.orders.owing(target.eventId))?.find((o) => o.id === target.orderId) ??
    client.getQueryData<readonly Order[]>(keys.orders.list(target.eventId, {}))?.find((o) => o.id === target.orderId);
  if (source === undefined) return snapshot;
  const next = change(source);
  client.setQueryData<Order>(keys.orders.detail(target.eventId, target.orderId), next);
  client.setQueryData<readonly Order[]>(keys.orders.open(target.eventId), (orders) => {
    if (orders === undefined) return undefined;
    const rest = orders.filter((order) => order.id !== next.id);
    return isOpenOrder(next) ? orders.map((order) => (order.id === next.id ? next : order)) : rest;
  });
  placeOwing(client, next);
  client.setQueryData<readonly Order[]>(keys.orders.list(target.eventId, {}), (orders) =>
    orders?.map((order) => (order.id === next.id ? next : order)),
  );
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

/** Some of the order's lines (ADR 0010), as the body the API takes; nothing for «all of them». */
function linesBody(lineIds: readonly LineId[] | undefined) {
  return lineIds === undefined ? {} : { body: { lineIds: [...lineIds] } };
}

export interface HandOverInput extends OrderTarget {
  /** What the member carries (ADR 0010). Left out, everything that's ready. */
  readonly lineIds?: readonly LineId[] | undefined;
  /** Who hands it over, on the optimistic copy (the server records the real one). */
  readonly memberId?: MemberId | undefined;
}

/**
 * «Lliurar» / «Lliurat», the whole order or the part the member carries. No `If-Match`: handing over is safe whatever
 * changed meanwhile (a payment, a line), and a payment queued just before it would otherwise make it conflict.
 */
export const handOver = defineMutation({
  key: ['orders', 'handOver'],
  run: (input: HandOverInput, { idempotencyKey }) =>
    api.orders.handOver(
      { params: { eventId: input.eventId, orderId: input.orderId }, ...linesBody(input.lineIds) },
      sendAs(idempotencyKey, input, {}),
    ),
  optimistic: (client, input) =>
    changeOrder(client, input, (order) => optimisticHandOver(order, now(), input.lineIds, input.memberId)),
  onSuccess: applyOrder,
  errorMessage: (error, input) => orderError(input)(error),
});

export interface TicketTarget extends OrderTarget {
  readonly version?: number;
  readonly stationId: StationId;
  /** Only these lines: part of the ticket. Left out, all of it. */
  readonly lineIds?: readonly LineId[] | undefined;
}

/**
 * «Llest» on one station's ticket, from any device (the order's detail on a phone, as on the bar's tablet): the bar
 * view follows at once through the open orders this changes, and every other device through the socket. Marking a
 * ready ticket again is harmless, so no `If-Match`.
 */
export const markTicketReady = defineMutation({
  key: ['orders', 'ticketReady'],
  run: (input: TicketTarget, { idempotencyKey }) =>
    api.orders.markTicketReady(
      {
        params: { eventId: input.eventId, orderId: input.orderId, stationId: input.stationId },
        ...linesBody(input.lineIds),
      },
      sendAs(idempotencyKey, input, {}),
    ),
  optimistic: (client, input) =>
    changeOrder(client, input, (order) => optimisticTicketReady(order, input.stationId, now(), input.lineIds)),
  onSuccess: applyOrder,
  errorMessage: (error, input) => orderError(input)(error),
});

/** «Desfer» on one station's ticket: its ready part that isn't handed over goes back to preparing. */
export const undoTicketReady = defineMutation({
  key: ['orders', 'ticketUnready'],
  run: (input: TicketTarget, { idempotencyKey }) =>
    input.version === undefined
      ? api.orders.get({ params: { eventId: input.eventId, orderId: input.orderId } })
      : api.orders.undoTicketReady(
          {
            params: { eventId: input.eventId, orderId: input.orderId, stationId: input.stationId },
            ...linesBody(input.lineIds),
          },
          sendAs(idempotencyKey, input, { ifMatch: input.version }),
        ),
  optimistic: (client, input) =>
    changeOrder(client, input, (order) => optimisticTicketUnready(order, input.stationId, now(), input.lineIds)),
  onSuccess: applyOrder,
  errorMessage: (error, input) => orderError(input)(error),
});

export interface TakeInput extends Acted {
  readonly eventId: EventId;
  readonly orderIds: readonly OrderId[];
  /** Who takes them, on the optimistic copies (the server records the real one). */
  readonly memberId: MemberId;
}

/** «M'ho emporto»: they show as taken for everyone, at once. All or nothing, like the API. */
export const takeOrders = defineMutation({
  key: ['orders', 'take'],
  run: (input: TakeInput, r) =>
    api.orders.take(
      { params: { eventId: input.eventId }, body: { orderIds: [...input.orderIds] } },
      sendAs(r.idempotencyKey, input, {}),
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

/** Where to bring a pickup that didn't say, as the API's body takes it: a table, or a place in words. */
function destinationBody(destination: DeliveryDestination | undefined) {
  if (destination === undefined) return {};
  return destination.kind === 'table' ? { tableId: destination.tableId } : { place: destination.place };
}

export interface BringInput extends OrderTarget {
  /** Who brings it: on the optimistic copy (the server records the real one). */
  readonly memberId: MemberId;
  /** Where, when the pickup didn't say (or somewhere else now). Left out, where the customer said they'd be. */
  readonly destination?: DeliveryDestination | undefined;
}

/**
 * «Portar-la» (ADR 0014): the pickup becomes a delivery, and the member takes what's ready in the same step, so it
 * moves to «Les que portes» at once. No `If-Match`: bringing one already brought changes nothing, and nothing else
 * that changed meanwhile (a part ready, a payment) makes it wrong.
 */
export const bringOrder = defineMutation({
  key: ['orders', 'bring'],
  run: (input: BringInput, { idempotencyKey }) =>
    api.orders.bring(
      {
        params: { eventId: input.eventId, orderId: input.orderId },
        body: { take: true, ...destinationBody(input.destination) },
      },
      sendAs(idempotencyKey, input, {}),
    ),
  optimistic: (client, input) =>
    changeOrder(client, input, (order) => optimisticBring(order, input.memberId, now(), input.destination)),
  onSuccess: applyOrder,
  errorMessage: (error, input) => orderError(input)(error),
});

// Collecting before preparing (ADR 0018) -----------------------------------------------------------------------------

export interface HoldInput extends OrderTarget {
  /** Who does it: on the optimistic copy (the server records the real one). */
  readonly memberId?: MemberId | undefined;
}

/** «Cobrar abans»: it leaves the queue until it's paid or let through. No `If-Match`: holding it again is harmless. */
export const holdOrder = defineMutation({
  key: ['orders', 'hold'],
  run: (input: HoldInput, { idempotencyKey }) =>
    api.orders.hold({ params: { eventId: input.eventId, orderId: input.orderId } }, sendAs(idempotencyKey, input, {})),
  optimistic: (client, input) => changeOrder(client, input, (order) => optimisticHold(order, input.memberId, now())),
  onSuccess: applyOrder,
  errorMessage: (error, input) => orderError(input)(error),
});

/** «Hi vaig»: the others see who goes, so two don't walk to the same table. */
export const goCollectOrder = defineMutation({
  key: ['orders', 'goCollect'],
  run: (input: HoldInput & { readonly memberId: MemberId }, { idempotencyKey }) =>
    api.orders.goCollect(
      { params: { eventId: input.eventId, orderId: input.orderId } },
      sendAs(idempotencyKey, input, {}),
    ),
  optimistic: (client, input) =>
    changeOrder(client, input, (order) => optimisticGoCollect(order, input.memberId, now())),
  onSuccess: applyOrder,
  errorMessage: (error, input) => orderError(input)(error),
});

/** «Preparar igualment»: its stations get it now, unpaid. */
export const releaseOrder = defineMutation({
  key: ['orders', 'release'],
  run: (input: HoldInput, { idempotencyKey }) =>
    api.orders.release(
      { params: { eventId: input.eventId, orderId: input.orderId } },
      sendAs(idempotencyKey, input, {}),
    ),
  optimistic: (client, input) => changeOrder(client, input, (order) => optimisticRelease(order, input.memberId, now())),
  onSuccess: applyOrder,
  errorMessage: (error, input) => orderError(input)(error),
});

export interface ChangeHandoverInput extends HoldInput {
  readonly handover:
    { readonly kind: 'pickup' } | { readonly kind: 'delivery'; readonly destination: DeliveryDestination };
}

/** «Canviar destí»: the customer sat down, changed tables, or will collect it. The same one again is harmless. */
export const changeHandover = defineMutation({
  key: ['orders', 'changeHandover'],
  run: (input: ChangeHandoverInput, { idempotencyKey }) =>
    api.orders.changeHandover(
      {
        params: { eventId: input.eventId, orderId: input.orderId },
        body: {
          handover:
            input.handover.kind === 'pickup'
              ? { kind: 'pickup' }
              : {
                  kind: 'delivery',
                  destination:
                    input.handover.destination.kind === 'table'
                      ? { kind: 'table', tableId: input.handover.destination.tableId }
                      : { kind: 'place', place: input.handover.destination.place },
                },
        },
      },
      sendAs(idempotencyKey, input, {}),
    ),
  optimistic: (client, input) =>
    changeOrder(client, input, (order) => optimisticChangeHandover(order, input.handover, input.memberId, now())),
  onSuccess: applyOrder,
  errorMessage: (error, input) => orderError(input)(error),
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
        sendAs(`${idempotencyKey}.${String(index)}`, input, { ifMatch: version }),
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
      sendAs(idempotencyKey, input, {
        ifMatch: input.version,
        ...(input.approval === undefined ? {} : { approval: input.approval }),
      }),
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
      sendAs(idempotencyKey, input, {
        ifMatch: input.version,
        ...(input.approval === undefined ? {} : { approval: input.approval }),
      }),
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
      sendAs(idempotencyKey, input, {
        ifMatch: input.version,
        ...(input.approval === undefined ? {} : { approval: input.approval }),
      }),
    ),
  optimistic: (client, input) =>
    changeOrder(client, input, (order) => optimisticCancel(order, input.reason, input.memberId, now())),
  onSuccess: applyOrder,
  errorMessage: (error, input) => orderError(input)(error),
});

export type RejectInput = Guarded & { readonly reason: string };

/**
 * «Rebutjar»: the bar can't make it, with a reason the customer sees. Unpaid and not ready: any member. Paid, ready
 * or partly handed over: a manager, and its payments are refunded.
 */
export const rejectOrder = defineMutation({
  key: ['orders', 'reject'],
  run: (input: RejectInput, { idempotencyKey }) =>
    api.orders.reject(
      { params: { eventId: input.eventId, orderId: input.orderId }, body: { reason: input.reason } },
      sendAs(idempotencyKey, input, {
        ifMatch: input.version,
        ...(input.approval === undefined ? {} : { approval: input.approval }),
      }),
    ),
  optimistic: (client, input) =>
    changeOrder(client, input, (order) => optimisticReject(order, input.reason, input.memberId, now())),
  onSuccess: applyOrder,
  errorMessage: (error, input) => orderError(input)(error),
});

// Refunds ---------------------------------------------------------------------------------------------------------

const newId = createIdFactory({ now: () => Date.now(), randomBytes: (length) => getRandomBytes(length) });

/** Which box this device's cash comes out of (domain.md › Cash boxes): a shared device's station's, or the member's. */
export type DeviceBox =
  | { readonly kind: 'station'; readonly stationId: StationId }
  | { readonly kind: 'member'; readonly memberId: MemberId };

export type RefundOrderInput = Guarded & {
  readonly body: RefundBody;
  /** The manager whose PIN approved it, shown on the optimistic copy until the server's comes back. */
  readonly approverId?: MemberId | undefined;
  readonly box?: DeviceBox | undefined;
};

function isBox(box: CashBox, device: DeviceBox): boolean {
  return device.kind === 'station'
    ? box.kind === 'station' && box.stationId === device.stationId
    : box.kind === 'member' && box.memberId === device.memberId;
}

/**
 * «Retornar» (refund.ts): some lines or an amount, by the methods they were paid with. Optimistic: the refund shows on
 * the order at once (cash and the datàfon as done, a card refund as pending until Stripe's webhook confirms it), and
 * the cash leaves this device's box. A manager's action: a PIN's approval on a shared device, `If-Match` always.
 */
export const refundOrder = defineMutation({
  key: ['orders', 'refund'],
  run: (input: RefundOrderInput, { idempotencyKey }) =>
    api.payments.refund(
      { params: { eventId: input.eventId, orderId: input.orderId }, body: input.body },
      sendAs(idempotencyKey, input, {
        ifMatch: input.version,
        ...(input.approval === undefined ? {} : { approval: input.approval }),
      }),
    ),
  optimistic: async (client, input) => {
    let routes: readonly RefundRouteTotal[] = [];
    const snapshot = await changeOrder(client, input, (order) => {
      const amount = bodyCents(order, input.body);
      routes = amount === undefined ? [] : refundRoutesFor(order, amount);
      return optimisticRefund(order, {
        body: input.body,
        memberId: input.memberId,
        approverId: input.approverId,
        now: now(),
        newId: () => newId('refund'),
      });
    });
    const cash = cashOut(routes);
    const { box } = input;
    if (cash <= 0 || box === undefined) return snapshot;
    const boxesKey = keys.event.resource(input.eventId, 'cashBoxes');
    await client.cancelQueries({ queryKey: boxesKey });
    const boxes = takeSnapshot(client, boxesKey);
    client.setQueryData<readonly CashBox[]>(boxesKey, (list) =>
      list?.map((candidate) =>
        isBox(candidate, box)
          ? {
              ...candidate,
              refundsCents: cents(candidate.refundsCents + cash),
              expectedCents: cents(candidate.expectedCents - cash),
            }
          : candidate,
      ),
    );
    return { entries: [...snapshot.entries, ...boxes.entries] };
  },
  onSuccess: (client, result) => {
    applyOrder(client, result.order);
  },
  invalidate: (input) => [keys.event.resource(input.eventId, 'cashBoxes')],
  errorMessage: (error, input) => {
    const { problem } = error;
    if (problem?.code === 'refundTooHigh') return s.refund.tooHigh(problem.refundableCents);
    if (problem?.code === 'paymentProviderUnavailable') return s.refund.providerDown;
    return orderError(input)(error);
  },
});
