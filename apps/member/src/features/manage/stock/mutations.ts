/**
 * The stock items' mutations («Estoc»), registered at startup (src/features/mutations.ts imports this file). Each one
 * changes the count on screen at once, and the menu with it (what the linked variants and options show), rolls back if
 * the API refuses, and carries its Idempotency-Key and, on a shared device, the manager's one-use approval when needed.
 *
 * A new item and what it counts are one change (`links` on create), and so are an item's links later (`links` on the
 * update): one request, one PIN on a shared tablet, all of it or nothing.
 *
 * They run in their own scope, one after another: a ± burst and a count typed after it reach the server in order.
 */
import { MutationObserver, type QueryClient } from '@tanstack/react-query';

import type { EventId, MemberId, StockItemId, StockLinkTarget } from '@comandes/domain';

import {
  defineMutation,
  errorMessage,
  keys,
  newIdempotencyKey,
  queryClient,
  takeSnapshot,
  upsertStockItem,
  type ApiError,
  type Menu,
  type MenuEntry,
  type StockItem,
} from '@/api';
import type { MutationVariables, QuerySnapshot } from '@/api/mutation-core';
import { haptics } from '@/platform/haptics';
import { toast } from '@/ui/toast-store';

import { backend } from '../data/backend.ts';
import { w9Keys } from '../data/queries.ts';
import { guarded, type Guard } from '../guard.tsx';
import { m } from '../strings.ts';
import {
  newStockItem,
  putStockItem,
  withAdjustedCount,
  withCount,
  withLinksOnEntries,
  withStockItemIdReplaced,
  withStockOnEntries,
} from './model.ts';

interface InEvent extends Guard {
  readonly eventId: EventId;
  readonly actingMember?: MemberId;
}

function stockHeaders(key: string, input: InEvent) {
  return { ...guarded(key, input), ...(input.actingMember === undefined ? {} : { actingMember: input.actingMember }) };
}

const SCOPE = 'stock';

/** Shows the linked entries again from the cached items (the API's `menu.entry_updated` follows on the socket). */
function showOnMenu(client: QueryClient, eventId: EventId, touched: ReadonlySet<StockItemId>): void {
  const items = client.getQueryData<StockItem[]>(keys.event.stockItems(eventId));
  if (items === undefined) return;
  client.setQueryData<MenuEntry[]>(w9Keys.entries(eventId), (entries) =>
    entries === undefined ? undefined : withStockOnEntries(entries, items, touched),
  );
  client.setQueryData<Menu>(keys.event.menu(eventId), (menu) =>
    menu === undefined ? undefined : { ...menu, entries: withStockOnEntries(menu.entries, items, touched) },
  );
}

/** Stops reads of both menus in flight, so none lands over the links set on screen. */
async function cancelMenus(client: QueryClient, eventId: EventId): Promise<void> {
  await Promise.all([
    client.cancelQueries({ queryKey: w9Keys.entries(eventId) }),
    client.cancelQueries({ queryKey: keys.event.menu(eventId) }),
  ]);
}

/** Sets an item's links in both cached menus (the editor's and the selling one), shown from the cached items. */
function relinkOnMenu(
  client: QueryClient,
  eventId: EventId,
  stockItemId: StockItemId,
  links: readonly StockLinkTarget[],
): void {
  const items = client.getQueryData<StockItem[]>(keys.event.stockItems(eventId)) ?? [];
  client.setQueryData<MenuEntry[]>(w9Keys.entries(eventId), (entries) =>
    entries === undefined ? undefined : withLinksOnEntries(entries, stockItemId, links, items),
  );
  client.setQueryData<Menu>(keys.event.menu(eventId), (menu) =>
    menu === undefined ? undefined : { ...menu, entries: withLinksOnEntries(menu.entries, stockItemId, links, items) },
  );
}

/** Applies a change to one cached item and to the menu, keeping what to restore if it fails. */
async function changeItem(
  client: QueryClient,
  eventId: EventId,
  stockItemId: StockItemId,
  change: (item: StockItem) => StockItem,
) {
  const key = keys.event.stockItems(eventId);
  await client.cancelQueries({ queryKey: key });
  const snapshot = takeSnapshot(client, key, w9Keys.entries(eventId), keys.event.menu(eventId));
  client.setQueryData<StockItem[]>(key, (items) =>
    items?.map((item) => (item.id === stockItemId ? change(item) : item)),
  );
  showOnMenu(client, eventId, new Set([stockItemId]));
  return snapshot;
}

function settled(client: QueryClient, eventId: EventId, item: StockItem): void {
  upsertStockItem(client, eventId, item, 'replace');
  showOnMenu(client, eventId, new Set([item.id]));
}

/**
 * After a refusal the snapshot is back, but sales may have moved the count meanwhile: read the items again. A version
 * conflict (someone counted, or sold, since) says so with the warning haptic instead of the error one.
 */
function refused(error: ApiError, eventId: EventId): string | null {
  void queryClient.invalidateQueries({ queryKey: keys.event.stockItems(eventId) });
  if (error.is('versionConflict')) {
    haptics.warning();
    toast.error(m.stock.conflict);
    return null;
  }
  if (error.is('conflict')) return m.stock.conflict;
  return errorMessage(error);
}

export interface AdjustStockInput extends InEvent {
  readonly stockItemId: StockItemId;
  /** A burst of ± taps, summed. Never 0. */
  readonly delta: number;
}

/** ± on a counted item: a box arrived, a can broke. No `If-Match`: a sale meanwhile doesn't change what ± means. */
export const adjustStockItem = defineMutation({
  key: ['manage', 'stock', 'adjust'],
  run: async (input: AdjustStockInput, { idempotencyKey }) =>
    await backend.stock.adjust(
      { params: { eventId: input.eventId, stockItemId: input.stockItemId }, body: { delta: input.delta } },
      stockHeaders(idempotencyKey, input),
    ),
  optimistic: (client, input) => {
    const at = new Date().toISOString();
    return changeItem(client, input.eventId, input.stockItemId, (item) => withAdjustedCount(item, input.delta, at));
  },
  onSuccess: (client, item, input) => {
    settled(client, input.eventId, item);
  },
  errorMessage: (error, input) => refused(error, input.eventId),
  scope: SCOPE,
});

/**
 * Sends a ± burst from outside a component's render (the burst's timer, or the screen closing): the same registered
 * mutation, its defaults (optimistic copy, rollback, persistence) found by its key.
 */
export function sendStockAdjust(input: AdjustStockInput): void {
  const observer = new MutationObserver<
    StockItem,
    ApiError,
    MutationVariables<AdjustStockInput>,
    QuerySnapshot | undefined
  >(queryClient, { mutationKey: adjustStockItem.key });
  // The definition's `onError` already rolled back and said so; nothing else waits for it.
  observer.mutate({ input, idempotencyKey: newIdempotencyKey() }).catch(() => undefined);
}

export interface SetStockCountInput extends InEvent {
  readonly stockItemId: StockItemId;
  /** The count now, as counted. `null` stops counting it. */
  readonly remaining: number | null;
  /** The version the member saw when they counted: a sale since makes it `versionConflict`. */
  readonly version: number;
}

/** The count after counting, absolute, against the version the member saw (`If-Match`). */
export const setStockCount = defineMutation({
  key: ['manage', 'stock', 'count'],
  run: async (input: SetStockCountInput, { idempotencyKey }) =>
    await backend.stock.update(
      { params: { eventId: input.eventId, stockItemId: input.stockItemId }, body: { remaining: input.remaining } },
      { ...stockHeaders(idempotencyKey, input), ifMatch: input.version },
    ),
  optimistic: (client, input) => {
    const at = new Date().toISOString();
    return changeItem(client, input.eventId, input.stockItemId, (item) => withCount(item, input.remaining, at));
  },
  onSuccess: (client, item, input) => {
    settled(client, input.eventId, item);
  },
  errorMessage: (error, input) => refused(error, input.eventId),
  scope: SCOPE,
});

export interface CreateStockItemInput extends InEvent {
  /** The id it shows under until the server answers with its own. */
  readonly localId: StockItemId;
  readonly name: string;
  readonly remaining?: number;
  /** What it counts, picked from the menu: linked in the same change. */
  readonly links?: readonly StockLinkTarget[];
}

export const createStockItem = defineMutation({
  key: ['manage', 'stock', 'create'],
  run: async (input: CreateStockItemInput, { idempotencyKey }) =>
    await backend.stock.create(
      {
        params: { eventId: input.eventId },
        body: {
          name: input.name,
          ...(input.remaining === undefined ? {} : { remaining: input.remaining }),
          ...(input.links === undefined || input.links.length === 0 ? {} : { links: [...input.links] }),
        },
      },
      stockHeaders(idempotencyKey, input),
    ),
  optimistic: async (client, input) => {
    const key = keys.event.stockItems(input.eventId);
    await cancelMenus(client, input.eventId);
    await client.cancelQueries({ queryKey: key });
    const snapshot = takeSnapshot(client, key, w9Keys.entries(input.eventId), keys.event.menu(input.eventId));
    const item = newStockItem(
      input.localId,
      { name: input.name, ...(input.remaining === undefined ? {} : { remaining: input.remaining }) },
      new Date().toISOString(),
    );
    client.setQueryData<StockItem[]>(key, (items) => putStockItem(items ?? [], item));
    if (input.links !== undefined && input.links.length > 0) {
      relinkOnMenu(client, input.eventId, input.localId, input.links);
    }
    return snapshot;
  },
  onSuccess: (client, item, input) => {
    client.setQueryData<StockItem[]>(keys.event.stockItems(input.eventId), (items) =>
      putStockItem(
        (items ?? []).filter((candidate) => candidate.id !== input.localId),
        item,
      ),
    );
    // The socket's `menu.entry_updated` may be here already; if not, the links move to the server's id.
    client.setQueryData<MenuEntry[]>(w9Keys.entries(input.eventId), (entries) =>
      entries === undefined ? undefined : withStockItemIdReplaced(entries, input.localId, item.id),
    );
    client.setQueryData<Menu>(keys.event.menu(input.eventId), (menu) =>
      menu === undefined
        ? undefined
        : { ...menu, entries: withStockItemIdReplaced(menu.entries, input.localId, item.id) },
    );
  },
  errorMessage: (error, input) => {
    void queryClient.invalidateQueries({ queryKey: keys.event.stockItems(input.eventId) });
    return error.is('conflict') ? m.stock.nameTaken : errorMessage(error);
  },
  scope: SCOPE,
});

export interface SetStockLinksInput extends InEvent {
  readonly stockItemId: StockItemId;
  /** Everything that takes from it now: what it had and isn't here is unlinked, and what took from another moves. */
  readonly links: readonly StockLinkTarget[];
  /** The version the member saw. The API doesn't refuse links for a sale since; it's sent because `If-Match` is. */
  readonly version: number;
}

/** «Es ven com» › «Canviar»: everything the item counts, as a whole, in one change. */
export const setStockLinks = defineMutation({
  key: ['manage', 'stock', 'links'],
  run: async (input: SetStockLinksInput, { idempotencyKey }) =>
    await backend.stock.update(
      { params: { eventId: input.eventId, stockItemId: input.stockItemId }, body: { links: [...input.links] } },
      { ...stockHeaders(idempotencyKey, input), ifMatch: input.version },
    ),
  optimistic: async (client, input) => {
    await cancelMenus(client, input.eventId);
    const snapshot = takeSnapshot(client, w9Keys.entries(input.eventId), keys.event.menu(input.eventId));
    relinkOnMenu(client, input.eventId, input.stockItemId, input.links);
    return snapshot;
  },
  onSuccess: (client, item, input) => {
    upsertStockItem(client, input.eventId, item, 'replace');
  },
  errorMessage: (error, input) => {
    void queryClient.invalidateQueries({ queryKey: w9Keys.entries(input.eventId) });
    return errorMessage(error);
  },
  scope: SCOPE,
});
