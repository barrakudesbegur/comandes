import { z } from 'zod';

import { StockAdjustInput, StockItemId as StockItemIdSchema, StockItemInput, StockItemPatch } from '@comandes/contract';
import {
  adjustedCount,
  linkedStockItems,
  type MenuEntryId,
  restoreStockItems,
  type StockItemChange,
  type StockItemId,
  type StockItemQuantity,
  type StockLinkTarget,
  stockCountAction,
  stockLinkTargetIssue,
  withStockAvailability,
  withStockItemLinks,
} from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { ApiProblem, validationProblem } from '../../http/problem.ts';
import { type CommandContext, defineCommand, defineQuery } from '../../room/framework.ts';
import type { MenuEntryDoc, RoomState, StockItemDoc } from '../../room/state.ts';
import { entryView, publicEntryMessage, publicPart } from '../../room/views.ts';
import { emitEntry, stockLinkMap } from '../menu/entries.ts';

/**
 * Stock items (domain.md › Stock items): one physical thing counted for the event, such as the Nestea cans, shared by
 * the variants and options linked to it (Refresc · Nestea, and the Nestea in a Combinat). The rules are the domain's
 * (`stock-items.ts`); this module stores them and says what changed.
 *
 * - Orders take from them in the same transaction as the order (`takeStockItems`, from `priceOrder`'s reservation)
 *   and give back what each line took (`giveBackStockItems`), so the count is never oversold: the room runs one
 *   command at a time.
 * - Managers add items, set a count (absolute, with `If-Match`) and adjust it by ± (idempotent).
 * - What takes from an item (`links`) is picked from the menu when it's made, and changed as a whole later: one
 *   command for the item and every entry it touches, so a shared tablet asks one PIN.
 * - Every change is a `stock_item.updated` member message. Customers and apps only see the menu entries linked to the
 *   item, so an entry goes out as `menu.entry_updated` only when what it shows changed: a variant or option sold out
 *   or came back, or its «Queden N» (5 or fewer) moved. Most sales therefore send nothing to customers.
 *
 * Rows written: one per stock item touched, however many lines took from it. Entries aren't rewritten (their stock
 * availability is worked out when shown), except the ones whose links change, one row each; the log takes one row
 * per command.
 */

const byName = (a: StockItemDoc, b: StockItemDoc): number => a.name.localeCompare(b.name, 'ca');

/** The event's stock items, by name. */
export function stockItemList(room: RoomState): StockItemDoc[] {
  return [...room.stockItems().values()].sort(byName);
}

/** What a menu entry shows from its stock items now: its variants and options, as `withStockAvailability` makes them. */
function stockShown(room: RoomState, entry: MenuEntryDoc): string {
  const shown = withStockAvailability(entry, (id) => room.stockItem(id));
  return JSON.stringify([shown.variants, shown.optionGroups]);
}

interface WriteOptions {
  readonly type?: 'stock_item.created' | 'stock_item.updated';
  /** Manual updates record their permission. An order moving stock uses the default menu.stock. */
  readonly action?: 'menu.edit' | 'stock.count' | 'menu.stock';
  readonly before?: unknown;
  readonly after?: unknown;
  /** Entries the same command announces itself (their links change too): one message per entry per command. */
  readonly except?: ReadonlySet<MenuEntryId>;
}

/**
 * Writes items whose count or name changed (one row each), announces them to members, and sends every linked menu
 * entry whose shown availability changed as `menu.entry_updated`.
 */
export function writeStockItems(
  ctx: CommandContext<unknown>,
  items: readonly StockItemDoc[],
  options: WriteOptions = {},
): void {
  const { type = 'stock_item.updated', action = 'menu.stock', except, ...audit } = options;
  if (items.length === 0) return;
  const { room } = ctx;
  const touched = new Set(items.map((item) => item.id));
  const linked = [...room.entries().values()].filter(
    (entry) => except?.has(entry.id) !== true && [...linkedStockItems(entry)].some((id) => touched.has(id)),
  );
  const before = new Map(linked.map((entry) => [entry.id, stockShown(room, entry)]));
  for (const item of items) {
    room.putStockItem(item);
    ctx.emit({
      type,
      members: { type: 'stock_item.updated', stockItem: item },
      audit: { action, target: { kind: 'stockItem', id: item.id }, ...audit },
    });
  }
  for (const entry of linked) {
    if (before.get(entry.id) === stockShown(room, entry)) continue;
    const view = entryView(room, entry);
    ctx.emit({
      type: 'menu.entry_updated',
      members: { type: 'menu.entry_updated', entry: view },
      ...publicPart(publicEntryMessage(view)),
      webhook: { type: 'menu.entry_updated', data: { entry: view } },
    });
  }
}

/** The item with a new count: its version goes up, and its first count is kept as `initial`. */
function counted(ctx: CommandContext<unknown>, item: StockItemDoc, remaining: number | undefined): StockItemDoc {
  const { remaining: _remaining, ...rest } = item;
  return {
    ...rest,
    ...(remaining === undefined ? {} : { remaining }),
    ...(item.initial === undefined && remaining !== undefined ? { initial: remaining } : {}),
    version: item.version + 1,
    updatedAt: ctx.now,
  };
}

function applyChanges(ctx: CommandContext<unknown>, changes: readonly StockItemChange[]): void {
  const items: StockItemDoc[] = [];
  for (const change of changes) {
    const item = ctx.room.stockItem(change.stockItemId);
    if (item !== undefined && item.remaining !== change.after) items.push(counted(ctx, item, change.after));
  }
  writeStockItems(ctx, items);
}

/** Writes what `priceOrder` reserved from the stock items. */
export function takeStockItems(ctx: CommandContext<unknown>, changes: readonly StockItemChange[]): void {
  applyChanges(ctx, changes);
}

/** Gives back what lines took (a cancelled or expired order, a removed line). */
export function giveBackStockItems(ctx: CommandContext<unknown>, quantities: readonly StockItemQuantity[]): void {
  applyChanges(
    ctx,
    restoreStockItems((id) => ctx.room.stockItem(id), quantities),
  );
}

function requireItem(room: RoomState, stockItemId: StockItemId): StockItemDoc {
  const item = room.stockItem(stockItemId);
  if (item === undefined) throw new ApiProblem('notFound', {}, 'No such stock item.');
  return item;
}

function checkVersion(item: StockItemDoc, ifMatch: number | undefined): void {
  if (ifMatch !== undefined && ifMatch !== item.version) {
    throw new ApiProblem('versionConflict', { currentVersion: item.version });
  }
}

function checkNameFree(room: RoomState, name: string, except?: StockItemId): void {
  const taken = [...room.stockItems().values()].some(
    (item) => item.id !== except && item.name.localeCompare(name, 'ca', { sensitivity: 'base' }) === 0,
  );
  if (taken) throw new ApiProblem('conflict', {}, 'Another stock item has that name.');
}

/**
 * The entries whose links change when an item's links are set as a whole (`withStockItemLinks`), as they'll be.
 * Checked like `stockLinks`: an entry that isn't on the menu is `validation`, a variant or option it hasn't got is
 * `invalidSelection`. Writes nothing, so a command checks everything before it writes.
 */
function planLinks(room: RoomState, stockItemId: StockItemId, targets: readonly StockLinkTarget[]): MenuEntryDoc[] {
  const issue = stockLinkTargetIssue((id) => room.entry(id), targets);
  if (issue?.issue === 'unknownEntry') {
    throw validationProblem([
      { path: ['links', issue.index, 'menuEntryId'], message: 'No such menu entry at this event' },
    ]);
  }
  if (issue !== undefined) {
    throw new ApiProblem('invalidSelection', { issue: issue.issue, menuEntryId: issue.menuEntryId });
  }
  return withStockItemLinks(room.entries().values(), stockItemId, targets);
}

/**
 * Writes the relinked entries and announces each as the entry PATCH's `stockLinks` would (`menu.entry_updated`, its
 * links before and after in the audit). After the item is written, so they go out showing its count («Queden 3»).
 */
function applyLinks(ctx: CommandContext<unknown>, relinked: readonly MenuEntryDoc[]): void {
  for (const entry of relinked) {
    const before = ctx.room.entry(entry.id);
    if (before === undefined) continue;
    const next: MenuEntryDoc = { ...entry, updatedAt: ctx.now };
    ctx.room.putEntry(next);
    emitEntry(ctx, 'menu.entry_updated', before, next, {
      before: { stockLinks: stockLinkMap(before) },
      after: { stockLinks: stockLinkMap(next) },
    });
  }
}

// Commands ---------------------------------------------------------------------------------------------------------

export const createItem = defineCommand({
  input: StockItemInput,
  access: { callers: ['member'], action: 'menu.edit' },
  idempotent: true,
  run(ctx, input) {
    checkNameFree(ctx.room, input.name);
    const id = newId('stockItem');
    const relinked = input.links === undefined ? [] : planLinks(ctx.room, id, input.links);
    const item: StockItemDoc = {
      id,
      name: input.name,
      ...(input.remaining === undefined ? {} : { remaining: input.remaining, initial: input.remaining }),
      version: 1,
      updatedAt: ctx.now,
    };
    writeStockItems(ctx, [item], {
      type: 'stock_item.created',
      action: 'menu.edit',
      after: { name: item.name, remaining: item.remaining },
    });
    applyLinks(ctx, relinked);
    return item;
  },
});

function countAccess(room: RoomState, id: StockItemId, patch?: z.output<typeof StockItemPatch>) {
  // A mixed patch always needs a manager, even if its other fields would have no effect.
  if (patch && (typeof patch.remaining !== 'number' || Object.keys(patch).length !== 1)) return 'menu.edit';
  return stockCountAction(room.status, room.stockItem(id)?.remaining);
}

/**
 * Absolute: a name, the count after counting (`null` stops counting), or everything that takes from it (`links`). The
 * same values again change nothing. `If-Match` guards the name and the count; links don't depend on the count, so a
 * sale since doesn't refuse them.
 */
export const updateItem = defineCommand({
  input: z.object({ stockItemId: StockItemIdSchema, ifMatch: z.int(), patch: StockItemPatch }),
  access: {
    callers: ['member'],
    action: ({ patch, stockItemId }, room) => countAccess(room, stockItemId, patch),
    target: (input) => input.stockItemId,
  },
  run(ctx, input) {
    const item = requireItem(ctx.room, input.stockItemId);
    const { patch } = input;
    const name = patch.name ?? item.name;
    const remaining = patch.remaining === undefined ? item.remaining : (patch.remaining ?? undefined);
    const relinked = patch.links === undefined ? [] : planLinks(ctx.room, item.id, patch.links);
    let next = item;
    if (name !== item.name || remaining !== item.remaining) {
      checkVersion(item, input.ifMatch);
      if (name !== item.name) checkNameFree(ctx.room, name, item.id);
      next = { ...counted(ctx, item, remaining), name };
      // An entry relinked here goes out once, from `applyLinks`, already showing the new count.
      writeStockItems(ctx, [next], {
        action: countAccess(ctx.room, item.id, patch),
        before: { name: item.name, remaining: item.remaining },
        after: { name: next.name, remaining: next.remaining },
        except: new Set(relinked.map((entry) => entry.id)),
      });
    }
    applyLinks(ctx, relinked);
    return next;
  },
});

/** ± on a counted item, never below 0. Each Idempotency-Key applies once; `If-Match` only when sent. */
export const adjustItem = defineCommand({
  input: z.object({ stockItemId: StockItemIdSchema, ifMatch: z.int().exactOptional(), body: StockAdjustInput }),
  access: {
    callers: ['member'],
    action: (input, room) => countAccess(room, input.stockItemId),
    target: (input) => input.stockItemId,
  },
  idempotent: true,
  run(ctx, input) {
    const item = requireItem(ctx.room, input.stockItemId);
    checkVersion(item, input.ifMatch);
    if (item.remaining === undefined) {
      throw new ApiProblem('conflict', {}, 'This stock item isn’t counted: set its count first.');
    }
    const remaining = adjustedCount(item.remaining, input.body.delta);
    if (remaining === item.remaining) return item;
    const next = counted(ctx, item, remaining);
    writeStockItems(ctx, [next], {
      action: countAccess(ctx.room, item.id),
      before: { remaining: item.remaining },
      after: { remaining, delta: input.body.delta },
    });
    return next;
  },
});

// Queries ----------------------------------------------------------------------------------------------------------

export const listItems = defineQuery({
  input: z.object({}),
  access: { callers: ['member'], action: 'roster.read' },
  run(ctx) {
    return { items: stockItemList(ctx.room) };
  },
});

export const STOCK_COMMANDS = {
  'stock.create': createItem,
  'stock.update': updateItem,
  'stock.adjust': adjustItem,
};

export const STOCK_QUERIES = {
  'stock.list': listItems,
};
