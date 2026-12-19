/**
 * The manager tools' mutations (W9), registered at startup (src/features/mutations.ts imports this file). Each one
 * changes the cache at once, rolls back with a toast if the API refuses, and carries its Idempotency-Key and, on a
 * shared device, the manager's one-use approval (./guard.tsx).
 */
import type { QueryClient } from '@tanstack/react-query';

import {
  type AskCashAmount,
  cents,
  type CashBoxId,
  type CustomerId,
  type DeviceId,
  type EventId,
  type InvitationId,
  type MemberId,
  type MenuEntryId,
  type OrderId,
  type PaymentId,
  type PaymentProvider,
  type ProductId,
  type StationId,
  type TableId,
} from '@comandes/domain';

import {
  defineMutation,
  errorMessage,
  keys,
  optimisticUpdate,
  takeSnapshot,
  type Event,
  type Me,
  type Menu,
  type MenuEntry,
  type StockItem,
} from '@/api';
import { barClient } from '@/features/bar/source';
import { sellingApi } from '@/features/selling/data/source';
import type { Grid } from '@/features/selling/menu/grid';

import { withAskCashAmount } from './cash-amount/model.ts';
import { backend } from './data/backend.ts';
import { w9Keys } from './data/queries.ts';
import type {
  Assignments,
  CashBox,
  Customer,
  Device,
  Invitation,
  KnownMember,
  Station,
  UnmatchedPayment,
  VenueMap,
  VenueMapInput,
} from './data/types.ts';
import { guarded, type Guard } from './guard.tsx';
import { applyEntryPatch, type MenuEntryPatch } from './menu/model.ts';
import type { Position } from './menu/order.ts';
import { withPayFirst, type PayFirst } from './pay-first/model.ts';
import { switchErrorMessage, withOnlineProvider } from './payments/model.ts';

interface InEvent extends Guard {
  readonly eventId: EventId;
}

function writeEvent(client: QueryClient, event: Event): void {
  client.setQueryData(keys.event.detail(event.id), event);
  void client.invalidateQueries({ queryKey: keys.me() });
  void client.invalidateQueries({ queryKey: w9Keys.events() });
}

function upsertById<T extends { readonly id: string }>(list: readonly T[] | undefined, item: T): T[] | undefined {
  if (list === undefined) return undefined;
  const index = list.findIndex((candidate) => candidate.id === item.id);
  return index < 0 ? [...list, item] : list.map((candidate) => (candidate.id === item.id ? item : candidate));
}

/** Writes an entry into the editor's list and into the members' menu (the one the live socket keeps). */
function writeEntry(client: QueryClient, eventId: EventId, entry: MenuEntry): void {
  client.setQueryData<MenuEntry[]>(w9Keys.entries(eventId), (entries) => upsertById(entries, entry));
  client.setQueryData<Menu>(keys.event.menu(eventId), (menu) =>
    menu === undefined ? undefined : { ...menu, entries: upsertById(menu.entries, entry) ?? menu.entries },
  );
}

// The event -------------------------------------------------------------------------------------------------------

export const openEvent = defineMutation({
  key: ['manage', 'event', 'open'],
  run: async (input: InEvent, { idempotencyKey }) =>
    await backend.events.open({ params: { eventId: input.eventId } }, guarded(idempotencyKey, input)),
  optimistic: (client, input) =>
    optimisticUpdate<Event>(client, keys.event.detail(input.eventId), (event) =>
      event === undefined ? undefined : { ...event, status: 'open' },
    ),
  onSuccess: (client, event) => {
    writeEvent(client, event);
  },
  scope: null,
});

export const closeEvent = defineMutation({
  key: ['manage', 'event', 'close'],
  run: async (input: InEvent, { idempotencyKey }) =>
    await backend.events.close({ params: { eventId: input.eventId } }, guarded(idempotencyKey, input)),
  optimistic: (client, input) =>
    optimisticUpdate<Event>(client, keys.event.detail(input.eventId), (event) =>
      event === undefined ? undefined : { ...event, status: 'closed' },
    ),
  onSuccess: (client, event) => {
    writeEvent(client, event);
  },
  invalidate: (input) => [
    keys.orders.all(input.eventId),
    w9Keys.report(input.eventId),
    w9Keys.cashBoxes(input.eventId),
  ],
  scope: null,
});

export const reopenEvent = defineMutation({
  key: ['manage', 'event', 'reopen'],
  run: async (input: InEvent, { idempotencyKey }) =>
    await backend.events.reopen({ params: { eventId: input.eventId } }, guarded(idempotencyKey, input)),
  optimistic: (client, input) =>
    optimisticUpdate<Event>(client, keys.event.detail(input.eventId), (event) =>
      event === undefined ? undefined : { ...event, status: 'open' },
    ),
  onSuccess: (client, event) => {
    writeEvent(client, event);
  },
  scope: null,
});

type CustomerOrdering = Event['customerOrdering'];

function customerOrderingOf({ paused, message }: CustomerOrdering): CustomerOrdering {
  return message === undefined ? { paused } : { paused, message };
}

export const setCustomerOrdering = defineMutation({
  key: ['manage', 'event', 'customer-ordering'],
  run: async (input: InEvent & CustomerOrdering, { idempotencyKey }) =>
    await backend.events.setCustomerOrdering(
      { params: { eventId: input.eventId }, body: customerOrderingOf(input) },
      guarded(idempotencyKey, input),
    ),
  optimistic: (client, input) =>
    optimisticUpdate<Event>(client, keys.event.detail(input.eventId), (event) =>
      event === undefined ? undefined : { ...event, customerOrdering: customerOrderingOf(input) },
    ),
  onSuccess: (client, event) => {
    writeEvent(client, event);
  },
  scope: null,
});

/**
 * «Pagaments en línia» (ADR 0015): who customers pay with on their phone, through the event's PATCH
 * (`onlinePaymentProvider`), as the admin's event edits. The next «Pagar ara» uses it, with no reload. The choice
 * moves at once, here and in the admin's list; a provider that isn't set up comes back as `featureDisabled`, rolled
 * back with its name in the toast.
 */
export const setOnlinePaymentProvider = defineMutation({
  key: ['manage', 'event', 'online-payments'],
  run: async (input: InEvent & { readonly provider: PaymentProvider }, { idempotencyKey }) =>
    await backend.events.update(
      { params: { eventId: input.eventId }, body: { onlinePaymentProvider: input.provider } },
      guarded(idempotencyKey, input),
    ),
  optimistic: async (client, input) => {
    const detail = await optimisticUpdate<Event>(client, keys.event.detail(input.eventId), (event) =>
      event === undefined ? undefined : withOnlineProvider(event, input.provider),
    );
    const list = await optimisticUpdate<Event[]>(client, w9Keys.events(), (events) =>
      events?.map((event) => (event.id === input.eventId ? withOnlineProvider(event, input.provider) : event)),
    );
    return { entries: [...detail.entries, ...list.entries] };
  },
  onSuccess: (client, event) => {
    writeEvent(client, event);
  },
  errorMessage: (error, input) => switchErrorMessage(error, input.provider) ?? errorMessage(error),
  scope: null,
});

/**
 * «Cobrar abans de preparar» (ADR 0018), through the event's PATCH (`payFirst`). It counts for the orders placed from
 * then on: those already there stay as they are.
 */
export const setPayFirst = defineMutation({
  key: ['manage', 'event', 'pay-first'],
  run: async (input: InEvent & { readonly payFirst: PayFirst }, { idempotencyKey }) =>
    await backend.events.update(
      { params: { eventId: input.eventId }, body: { payFirst: input.payFirst } },
      guarded(idempotencyKey, input),
    ),
  optimistic: async (client, input) => {
    const detail = await optimisticUpdate<Event>(client, keys.event.detail(input.eventId), (event) =>
      event === undefined ? undefined : withPayFirst(event, input.payFirst),
    );
    const list = await optimisticUpdate<Event[]>(client, w9Keys.events(), (events) =>
      events?.map((event) => (event.id === input.eventId ? withPayFirst(event, input.payFirst) : event)),
    );
    return { entries: [...detail.entries, ...list.entries] };
  },
  onSuccess: (client, event) => {
    writeEvent(client, event);
  },
  scope: null,
});

/**
 * «Amb què pagaran en efectiu?», through the event's PATCH (`askCashAmount`): the customer apps follow it at once
 * (`event.updated`).
 */
export const setAskCashAmount = defineMutation({
  key: ['manage', 'event', 'ask-cash-amount'],
  run: async (input: InEvent & { readonly askCashAmount: AskCashAmount }, { idempotencyKey }) =>
    await backend.events.update(
      { params: { eventId: input.eventId }, body: { askCashAmount: input.askCashAmount } },
      guarded(idempotencyKey, input),
    ),
  optimistic: async (client, input) => {
    const detail = await optimisticUpdate<Event>(client, keys.event.detail(input.eventId), (event) =>
      event === undefined ? undefined : withAskCashAmount(event, input.askCashAmount),
    );
    const list = await optimisticUpdate<Event[]>(client, w9Keys.events(), (events) =>
      events?.map((event) => (event.id === input.eventId ? withAskCashAmount(event, input.askCashAmount) : event)),
    );
    return { entries: [...detail.entries, ...list.entries] };
  },
  onSuccess: (client, event) => {
    writeEvent(client, event);
  },
  scope: null,
});

export const putManager = defineMutation({
  key: ['manage', 'managers', 'put'],
  run: async (input: InEvent & { readonly memberId: MemberId }, { idempotencyKey }) =>
    await backend.events.putManager(
      { params: { eventId: input.eventId, memberId: input.memberId } },
      guarded(idempotencyKey, input),
    ),
  optimistic: (client, input) =>
    optimisticUpdate<Event>(client, keys.event.detail(input.eventId), (event) =>
      event === undefined || event.managerIds.includes(input.memberId)
        ? event
        : { ...event, managerIds: [...event.managerIds, input.memberId] },
    ),
  onSuccess: (client, event) => {
    writeEvent(client, event);
  },
  invalidate: (input) => [w9Keys.roster(input.eventId), w9Keys.knownMembers(input.eventId)],
});

export const deleteManager = defineMutation({
  key: ['manage', 'managers', 'delete'],
  run: async (input: InEvent & { readonly memberId: MemberId }, { idempotencyKey }) =>
    await backend.events.deleteManager(
      { params: { eventId: input.eventId, memberId: input.memberId } },
      guarded(idempotencyKey, input),
    ),
  optimistic: (client, input) =>
    optimisticUpdate<Event>(client, keys.event.detail(input.eventId), (event) =>
      event === undefined
        ? undefined
        : { ...event, managerIds: event.managerIds.filter((id) => id !== input.memberId) },
    ),
  onSuccess: (client, event) => {
    writeEvent(client, event);
  },
  invalidate: (input) => [w9Keys.roster(input.eventId), w9Keys.knownMembers(input.eventId)],
});

// The menu ------------------------------------------------------------------------------------------------------------

interface BoardInput extends InEvent {
  readonly device: 'phone' | 'tablet';
  readonly source: 'selling' | 'bar';
  readonly version: number;
  readonly rows: Grid | null;
}
export const saveBoard = defineMutation({
  key: ['manage', 'menu', 'board'],
  run: async (input: BoardInput, { idempotencyKey }) => {
    const { eventId, device, version, rows } = input;
    const client = input.source === 'bar' ? barClient() : sellingApi();
    return await client.menu.setBoard(
      { params: { eventId }, body: { device, version, rows } },
      guarded(idempotencyKey, input),
    );
  },
  optimistic: async (client, input) =>
    await optimisticUpdate<Menu>(client, keys.event.menu(input.eventId), (menu) =>
      menu === undefined
        ? undefined
        : {
            ...menu,
            boards: { ...menu.boards, [input.device]: { version: input.version + 1, rows: input.rows } },
          },
    ),
  onSuccess: (client, layout, input) => {
    client.setQueryData<Menu>(keys.event.menu(input.eventId), (menu) =>
      menu === undefined || (menu.boards?.[input.device]?.version ?? 0) > layout.version
        ? menu
        : {
            ...menu,
            boards: { ...menu.boards, [input.device]: layout },
          },
    );
  },
});

// One optimistic snapshot for the whole move. On a partial failure the mutation core rolls it
// back and refetches both lists. A retry replays each PATCH with its own original key.
export const orderMenu = defineMutation({
  key: ['manage', 'menu', 'order'],
  run: async (
    input: {
      readonly eventId: EventId;
      readonly source: 'selling' | 'bar' | 'manage';
      readonly positions: readonly (Position & Guard)[];
    },
    { idempotencyKey },
  ) => {
    const menu =
      input.source === 'bar' ? barClient().menu : input.source === 'selling' ? sellingApi().menu : backend.menu;
    for (const position of input.positions) {
      await menu.updateEntry(
        {
          params: { eventId: input.eventId, entryId: position.entryId },
          body: { sortOrder: position.sortOrder },
        },
        guarded(`${idempotencyKey}:${position.entryId}`, position),
      );
    }
  },
  optimistic: async (client, input) => {
    const list = w9Keys.entries(input.eventId);
    const board = keys.event.menu(input.eventId);
    await Promise.all([list, board].map((queryKey) => client.cancelQueries({ queryKey, exact: true })));
    const snapshot = takeSnapshot(client, list, board);
    const ranks = new Map(input.positions.map((position) => [position.entryId, position.sortOrder]));
    const reorder = (entries: readonly MenuEntry[]) =>
      entries.map((entry) => {
        const sortOrder = ranks.get(entry.id);
        return sortOrder === undefined ? entry : { ...entry, sortOrder };
      });
    client.setQueryData<MenuEntry[]>(list, (entries) => (entries === undefined ? undefined : reorder(entries)));
    client.setQueryData<Menu>(board, (menu) =>
      menu === undefined ? undefined : { ...menu, entries: reorder(menu.entries) },
    );
    return snapshot;
  },
});

export const updateMenuEntry = defineMutation({
  key: ['manage', 'menu', 'update'],
  run: async (input: InEvent & { readonly entryId: MenuEntryId; readonly patch: MenuEntryPatch }, { idempotencyKey }) =>
    await backend.menu.updateEntry(
      { params: { eventId: input.eventId, entryId: input.entryId }, body: input.patch },
      guarded(idempotencyKey, input),
    ),
  optimistic: async (client, input) => {
    await client.cancelQueries({ queryKey: w9Keys.entries(input.eventId) });
    const snapshot = takeSnapshot(client, w9Keys.entries(input.eventId), keys.event.menu(input.eventId));
    const entry = client.getQueryData<MenuEntry[]>(w9Keys.entries(input.eventId))?.find((e) => e.id === input.entryId);
    // With the stock items at hand, a new link shows what its item says at once («Esgotat», «Queden 3»).
    const items = client.getQueryData<StockItem[]>(keys.event.stockItems(input.eventId));
    const itemOf = items === undefined ? undefined : (id: StockItem['id']) => items.find((item) => item.id === id);
    if (entry !== undefined) writeEntry(client, input.eventId, applyEntryPatch(entry, input.patch, itemOf));
    return snapshot;
  },
  onSuccess: (client, entry, input) => {
    writeEntry(client, input.eventId, entry);
  },
  invalidate: (input) => [w9Keys.priceHistory(input.eventId, input.entryId), w9Keys.metrics(input.eventId)],
});

export const createMenuEntry = defineMutation({
  key: ['manage', 'menu', 'create'],
  run: async (input: InEvent & { readonly productId: ProductId; readonly stationId: StationId }, { idempotencyKey }) =>
    await backend.menu.createEntry(
      { params: { eventId: input.eventId }, body: { productId: input.productId, stationId: input.stationId } },
      guarded(idempotencyKey, input),
    ),
  onSuccess: (client, entry, input) => {
    writeEntry(client, input.eventId, entry);
  },
  invalidate: (input) => [w9Keys.entries(input.eventId), keys.event.menu(input.eventId)],
});

export const deleteMenuEntry = defineMutation({
  key: ['manage', 'menu', 'delete'],
  run: async (input: InEvent & { readonly entryId: MenuEntryId }, { idempotencyKey }) => {
    await backend.menu.deleteEntry(
      { params: { eventId: input.eventId, entryId: input.entryId } },
      guarded(idempotencyKey, input),
    );
  },
  optimistic: async (client, input) => {
    await client.cancelQueries({ queryKey: w9Keys.entries(input.eventId) });
    const snapshot = takeSnapshot(client, w9Keys.entries(input.eventId), keys.event.menu(input.eventId));
    client.setQueryData<MenuEntry[]>(w9Keys.entries(input.eventId), (entries) =>
      entries?.filter((entry) => entry.id !== input.entryId),
    );
    client.setQueryData<Menu>(keys.event.menu(input.eventId), (menu) =>
      menu === undefined ? undefined : { ...menu, entries: menu.entries.filter((entry) => entry.id !== input.entryId) },
    );
    return snapshot;
  },
  invalidate: (input) => [w9Keys.entries(input.eventId)],
});

// Stations ----------------------------------------------------------------------------------------------------------

export const createStation = defineMutation({
  key: ['manage', 'stations', 'create'],
  run: async (
    input: InEvent & { readonly name: string; readonly sortOrder: number; readonly prepares: boolean },
    { idempotencyKey },
  ) =>
    await backend.stations.create(
      {
        params: { eventId: input.eventId },
        body: { name: input.name, sortOrder: input.sortOrder, prepares: input.prepares },
      },
      guarded(idempotencyKey, input),
    ),
  onSuccess: (client, station, input) => {
    client.setQueryData<Station[]>(w9Keys.stations(input.eventId), (list) => upsertById(list, station));
  },
  invalidate: (input) => [w9Keys.stations(input.eventId), w9Keys.cashBoxes(input.eventId)],
});

export const updateStation = defineMutation({
  key: ['manage', 'stations', 'update'],
  run: async (
    input: InEvent & {
      readonly stationId: StationId;
      readonly name?: string;
      readonly sortOrder?: number;
      readonly prepares?: boolean;
    },
    { idempotencyKey },
  ) =>
    await backend.stations.update(
      {
        params: { eventId: input.eventId, stationId: input.stationId },
        body: {
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.sortOrder === undefined ? {} : { sortOrder: input.sortOrder }),
          ...(input.prepares === undefined ? {} : { prepares: input.prepares }),
        },
      },
      guarded(idempotencyKey, input),
    ),
  optimistic: (client, input) =>
    optimisticUpdate<Station[]>(client, w9Keys.stations(input.eventId), (list) =>
      list?.map((station) =>
        station.id === input.stationId
          ? {
              ...station,
              name: input.name ?? station.name,
              sortOrder: input.sortOrder ?? station.sortOrder,
              prepares: input.prepares ?? station.prepares,
            }
          : station,
      ),
    ),
  onSuccess: (client, station, input) => {
    client.setQueryData<Station[]>(w9Keys.stations(input.eventId), (list) => upsertById(list, station));
  },
});

export const deleteStation = defineMutation({
  key: ['manage', 'stations', 'delete'],
  run: async (input: InEvent & { readonly stationId: StationId }, { idempotencyKey }) => {
    await backend.stations.delete(
      { params: { eventId: input.eventId, stationId: input.stationId } },
      guarded(idempotencyKey, input),
    );
  },
  optimistic: (client, input) =>
    optimisticUpdate<Station[]>(client, w9Keys.stations(input.eventId), (list) =>
      list?.filter((station) => station.id !== input.stationId),
    ),
  invalidate: (input) => [w9Keys.stations(input.eventId)],
});

// The venue map ------------------------------------------------------------------------------------------------------

/**
 * Saves the whole map with `If-Match` (its version). A stale version gets `versionConflict`: the screen offers to
 * reload, so two editors never overwrite each other. Not retried blindly: a conflict needs a person.
 */
export const saveVenueMap = defineMutation({
  key: ['manage', 'venue', 'save'],
  run: async (input: InEvent & { readonly version: number; readonly map: VenueMapInput }, { idempotencyKey }) =>
    (
      await backend.venue.putMap(
        { params: { eventId: input.eventId }, body: input.map },
        { ...guarded(idempotencyKey, input), ifMatch: input.version },
      )
    ).body,
  optimistic: (client, input) =>
    optimisticUpdate<VenueMap>(client, w9Keys.venueMap(input.eventId), () => ({
      ...input.map,
      version: input.version,
    })),
  onSuccess: (client, map, input) => {
    client.setQueryData<VenueMap>(w9Keys.venueMap(input.eventId), map);
    void client.invalidateQueries({ queryKey: keys.event.tables(input.eventId) });
  },
  errorMessage: (error) => (error.is('versionConflict') ? null : errorMessage(error)),
  invalidate: (input) => [w9Keys.assignments(input.eventId)],
});

export const putAssignment = defineMutation({
  key: ['manage', 'venue', 'assign'],
  run: async (
    input: InEvent & { readonly memberId: MemberId; readonly tableIds: readonly TableId[] },
    { idempotencyKey },
  ) =>
    await backend.venue.putAssignment(
      { params: { eventId: input.eventId }, body: { memberId: input.memberId, tableIds: [...input.tableIds] } },
      guarded(idempotencyKey, input),
    ),
  optimistic: (client, input) =>
    optimisticUpdate<Assignments>(client, w9Keys.assignments(input.eventId), (current) => {
      if (current === undefined) return undefined;
      const taken = new Set<string>(input.tableIds);
      const others = current.assignments
        .filter((row) => row.memberId !== input.memberId)
        .map((row) => ({ ...row, tableIds: row.tableIds.filter((id) => !taken.has(id)) }));
      return {
        assignments:
          input.tableIds.length === 0
            ? others
            : [...others, { memberId: input.memberId, tableIds: [...input.tableIds] }],
      };
    }),
  onSuccess: (client, assignments, input) => {
    client.setQueryData<Assignments>(w9Keys.assignments(input.eventId), assignments);
  },
});

// People and devices --------------------------------------------------------------------------------------------------

export const inviteToEvent = defineMutation({
  key: ['manage', 'invitations', 'create'],
  run: async (input: InEvent & { readonly email: string; readonly name?: string }, { idempotencyKey }) =>
    await backend.invitations.create(
      {
        body: {
          email: input.email,
          ...(input.name === undefined || input.name === '' ? {} : { name: input.name }),
          access: { kind: 'events', eventIds: [input.eventId] },
        },
      },
      guarded(idempotencyKey, input),
    ),
  // Someone the picker knows can work here at once (the API accepts their invitation straight away).
  optimistic: (client, input) =>
    optimisticUpdate<KnownMember[]>(client, w9Keys.knownMembers(input.eventId), (list) =>
      list?.map((member) =>
        member.email.toLowerCase() === input.email.trim().toLowerCase() ? { ...member, canWork: true } : member,
      ),
    ),
  onSuccess: (client, invitation, input) => {
    client.setQueryData<Invitation[]>(w9Keys.invitations(input.eventId), (list) =>
      list === undefined ? undefined : [invitation, ...list],
    );
  },
  invalidate: (input) => [
    w9Keys.invitations(input.eventId),
    w9Keys.invitations(),
    w9Keys.knownMembers(input.eventId),
    w9Keys.roster(input.eventId),
  ],
});

export const revokeInvitation = defineMutation({
  key: ['manage', 'invitations', 'revoke'],
  run: async (input: Guard & { readonly eventId?: EventId; readonly invitationId: InvitationId }, { idempotencyKey }) =>
    await backend.invitations.revoke({ params: { invitationId: input.invitationId } }, guarded(idempotencyKey, input)),
  optimistic: (client, input) =>
    optimisticUpdate<Invitation[]>(client, w9Keys.invitations(input.eventId), (list) =>
      list?.map((invitation) =>
        invitation.id === input.invitationId ? { ...invitation, status: 'revoked' } : invitation,
      ),
    ),
  invalidate: () => [['admin', 'invitations']],
});

export const revokeDevice = defineMutation({
  key: ['manage', 'devices', 'revoke'],
  run: async (input: Guard & { readonly eventId?: EventId; readonly deviceId: DeviceId }, { idempotencyKey }) => {
    await backend.devices.revoke({ params: { deviceId: input.deviceId } }, guarded(idempotencyKey, input));
  },
  optimistic: async (client, input) =>
    input.eventId === undefined
      ? optimisticUpdate<Device[]>(client, w9Keys.allDevices(), (list) =>
          list?.filter((device) => device.id !== input.deviceId),
        )
      : optimisticUpdate<Device[]>(client, w9Keys.devices(input.eventId), (list) =>
          list?.filter((device) => device.id !== input.deviceId),
        ),
  invalidate: (input) => (input.eventId === undefined ? [w9Keys.allDevices()] : [w9Keys.devices(input.eventId)]),
});

// Customers -----------------------------------------------------------------------------------------------------------

export const blockCustomer = defineMutation({
  key: ['manage', 'customers', 'block'],
  run: async (input: InEvent & { readonly customerId: CustomerId; readonly blocked: boolean }, { idempotencyKey }) => {
    const params = { eventId: input.eventId, customerId: input.customerId };
    const options = guarded(idempotencyKey, input);
    return input.blocked
      ? await backend.customers.block({ params }, options)
      : await backend.customers.unblock({ params }, options);
  },
  optimistic: (client, input) =>
    optimisticUpdate<Customer[]>(client, w9Keys.customers(input.eventId), (list) =>
      list?.map((customer) => (customer.id === input.customerId ? { ...customer, blocked: input.blocked } : customer)),
    ),
  onSuccess: (client, customer, input) => {
    client.setQueryData<Customer[]>(w9Keys.customers(input.eventId), (list) => upsertById(list, customer));
  },
});

// Card payments taken in Stripe's own app ---------------------------------------------------------------------------

export const attachUnmatchedPayment = defineMutation({
  key: ['manage', 'payments', 'attach'],
  run: async (input: InEvent & { readonly paymentId: PaymentId; readonly orderId: OrderId }, { idempotencyKey }) =>
    await backend.payments.attachUnmatched(
      { params: { eventId: input.eventId, paymentId: input.paymentId }, body: { orderId: input.orderId } },
      guarded(idempotencyKey, input),
    ),
  optimistic: (client, input) =>
    optimisticUpdate<UnmatchedPayment[]>(client, w9Keys.unmatched(input.eventId), (list) =>
      list?.filter((payment) => payment.id !== input.paymentId),
    ),
  invalidate: (input) => [w9Keys.unmatched(input.eventId), keys.orders.all(input.eventId)],
});

// Cash boxes ---------------------------------------------------------------------------------------------------------

export const setCashBoxFloat = defineMutation({
  key: ['manage', 'cash', 'float'],
  run: async (input: InEvent & { readonly boxId: CashBoxId; readonly floatCents: number }, { idempotencyKey }) =>
    await backend.cash.setFloat(
      { params: { eventId: input.eventId, boxId: input.boxId }, body: { floatCents: input.floatCents } },
      guarded(idempotencyKey, input),
    ),
  optimistic: (client, input) =>
    optimisticUpdate<CashBox[]>(client, w9Keys.cashBoxes(input.eventId), (list) =>
      list?.map((box) =>
        box.id === input.boxId
          ? {
              ...box,
              floatCents: cents(input.floatCents),
              expectedCents: cents(input.floatCents + box.paymentsCents - box.refundsCents),
            }
          : box,
      ),
    ),
  onSuccess: (client, box, input) => {
    client.setQueryData<CashBox[]>(w9Keys.cashBoxes(input.eventId), (list) => upsertById(list, box));
  },
});

export const countCashBox = defineMutation({
  key: ['manage', 'cash', 'count'],
  run: async (
    input: InEvent & { readonly boxId: CashBoxId; readonly countedCents: number; readonly note?: string },
    { idempotencyKey },
  ) =>
    await backend.cash.count(
      {
        params: { eventId: input.eventId, boxId: input.boxId },
        body: {
          countedCents: input.countedCents,
          ...(input.note === undefined || input.note.trim() === '' ? {} : { note: input.note.trim() }),
        },
      },
      guarded(idempotencyKey, input),
    ),
  optimistic: (client, input) => {
    const counter = client.getQueryData<Me>(keys.me())?.member.id;
    return optimisticUpdate<CashBox[]>(client, w9Keys.cashBoxes(input.eventId), (list) =>
      counter === undefined
        ? list
        : list?.map((box) =>
            box.id === input.boxId
              ? {
                  ...box,
                  count: {
                    countedCents: cents(input.countedCents),
                    differenceCents: cents(input.countedCents - box.expectedCents),
                    ...(input.note === undefined || input.note.trim() === '' ? {} : { note: input.note.trim() }),
                    countedBy: counter,
                    at: new Date().toISOString(),
                  },
                }
              : box,
          ),
    );
  },
  onSuccess: (client, box, input) => {
    client.setQueryData<CashBox[]>(w9Keys.cashBoxes(input.eventId), (list) => upsertById(list, box));
  },
  invalidate: (input) => [w9Keys.report(input.eventId)],
});

// Reports ---------------------------------------------------------------------------------------------------------

export const syncSheet = defineMutation({
  key: ['manage', 'reports', 'sync-sheet'],
  run: async (input: InEvent, { idempotencyKey }) =>
    await backend.reports.syncSheet({ params: { eventId: input.eventId } }, guarded(idempotencyKey, input)),
  scope: null,
});
