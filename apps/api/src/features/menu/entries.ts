import { z } from 'zod';

import {
  type AvailabilityInput,
  BoardChange,
  Category,
  MenuEntry,
  MenuEntryId as MenuEntryIdSchema,
  MenuEntryInput,
  MenuEntryPatch,
  PriceChange,
  Product,
} from '@comandes/contract';
import {
  type Availability,
  type MenuEntryScopeField,
  mayChangeMenuEntry,
  normalizeAvailability,
  scopeFieldOf,
  type StockItemId,
} from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { ApiProblem, validationProblem } from '../../http/problem.ts';
import { type CommandContext, defineCommand, defineQuery } from '../../room/framework.ts';
import { entryFromProduct } from '../../room/menu-entries.ts';
import { docColumn } from '../../room/sql.ts';
import type { CategoryDoc, MenuEntryDoc } from '../../room/state.ts';
import { entryView, menuView, publicEntryMessage } from '../../room/views.ts';
import './suggestions.ts';

/**
 * Menu management (domain.md › Menu entry): adding a catalog product to the event's menu, changing its prices,
 * availability, stock, sold-out options, station, category, visibility, order, VAT and flags, and taking it off.
 *
 * - Every value a PATCH sends is absolute, and sending the same value again writes nothing (ADR 0004: quina's cloud
 *   re-sends the card entries' state at every round).
 * - A secret key (`csk_`) may change only the fields its scopes allow, of the catalog products they name. The price
 *   label goes with `prices` (ADR 0013).
 * - A PATCH is one command, so its prices, price label and availability go out together, as one `menu.entry_updated`:
 *   nobody sees a new price with an old label.
 * - Every price change is a `price_changes` row, with who made it (a member, or an API client) and when.
 * - Every change is a `menu.entry_updated` log entry: members, the public stream (only entries customers may see; an
 *   entry hidden from them goes out as `menu.entry_removed`), and the `menu.entry_updated` webhook.
 *
 * Rows written: the entry row and the log row, plus one row per price that changed. A PATCH that changes nothing
 * writes nothing.
 */

export type PriceChangeDoc = z.output<typeof PriceChange>;
type AvailabilityInputValue = z.output<typeof AvailabilityInput>;
type MenuEntryPatchValue = z.output<typeof MenuEntryPatch>;
type PriceDiff = Pick<PriceChangeDoc, 'target' | 'beforeCents' | 'afterCents'>;

/** What a menu entry is made from: the catalog product, as the Worker read it from D1. */
export const CatalogProduct = Product.pick({
  id: true,
  name: true,
  description: true,
  categoryId: true,
  alcohol: true,
  defaultVatRate: true,
  customerVisible: true,
  allowNotes: true,
  archived: true,
  variants: true,
  optionGroups: true,
  combinations: true,
  illustration: true,
  lineName: true,
  tone: true,
  createdAt: true,
  updatedAt: true,
}).extend({ sortOrder: z.int() });

/** An absolute availability as the entry keeps it: `soldOut` set by hand is `manual`; `limited` at 0 is sold out. */
export function availabilityFrom(input: AvailabilityInputValue): Availability {
  switch (input.kind) {
    case 'available':
      return { kind: 'available' };
    case 'soldOut':
      return { kind: 'soldOut', cause: 'manual' };
    case 'limited':
      return normalizeAvailability({ kind: 'limited', remaining: input.remaining });
    case 'unavailable':
      // `audience: 'customers'`: off sale to customers only (domain.md › Menu entry › Availability).
      return normalizeAvailability({
        kind: 'unavailable',
        ...(input.reason === undefined ? {} : { reason: input.reason }),
        ...(input.audience === undefined ? {} : { audience: input.audience }),
      });
  }
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A secret key may change only the fields its scopes allow, of the products they name. Members are checked by role. */
function checkScopes(ctx: CommandContext<unknown>, entry: MenuEntryDoc, patch: MenuEntryPatchValue): void {
  if (ctx.caller.kind !== 'secret') return;
  const fields: MenuEntryScopeField[] = [];
  for (const field of Object.keys(patch)) {
    // A price label rides on `prices` (ADR 0013): whoever may change the price may say why.
    const scopeField = scopeFieldOf(field);
    if (scopeField === undefined) {
      throw new ApiProblem('forbidden', { action: 'menu.edit' }, `A secret key can’t change \`${field}\`.`);
    }
    fields.push(scopeField);
  }
  const allowed = mayChangeMenuEntry(
    ctx.caller.scopes,
    { eventId: ctx.room.eventId, productId: entry.productId },
    fields,
  );
  if (!allowed) throw new ApiProblem('forbidden', { action: 'menu.edit' }, 'This key’s scopes don’t cover that.');
}

/** Who a price change is recorded as. The system (the seed, copies) changes no prices, so it records none. */
function priceChangeBy(ctx: CommandContext<unknown>): PriceChangeDoc['by'] | undefined {
  const { actor } = ctx;
  switch (actor.kind) {
    case 'member':
      return { kind: 'member', memberId: actor.memberId };
    case 'apiClient':
      return { kind: 'apiClient', apiClientId: actor.apiClientId };
    case 'customer':
    case 'system':
      return undefined;
  }
}

function requireStation(ctx: CommandContext<unknown>, stationId: string): void {
  const known = [...ctx.room.stations().keys()].some((id) => id === stationId);
  if (!known) throw validationProblem([{ path: ['stationId'], message: 'No such station at this event' }]);
}

/**
 * The category an entry may use: one the menu already has, or the catalog's, which the Worker read from D1 and
 * passed along (then it's copied into the room, which costs a row only when it's new or changed).
 */
function useCategory(ctx: CommandContext<unknown>, categoryId: string, fromCatalog: CategoryDoc | undefined): void {
  if (fromCatalog?.id === categoryId) {
    ctx.room.putCategory(fromCatalog);
    return;
  }
  if (!ctx.room.categories().has(categoryId)) {
    throw validationProblem([{ path: ['categoryId'], message: 'No such category in the catalog' }]);
  }
}

/** Checks that the variants and options named exist on the entry. */
function checkIds(
  entry: {
    readonly id: MenuEntryDoc['id'];
    readonly variants: readonly { readonly id: string }[];
    readonly optionGroups: readonly { readonly options: readonly { readonly id: string }[] }[];
  },
  variantIds: Iterable<string>,
  optionIds: Iterable<string>,
): void {
  const variants = new Set<string>(entry.variants.map((variant) => variant.id));
  const options = new Set<string>(entry.optionGroups.flatMap((group) => group.options.map((option) => option.id)));
  for (const id of variantIds) {
    if (!variants.has(id)) throw new ApiProblem('invalidSelection', { issue: 'unknownVariant', menuEntryId: entry.id });
  }
  for (const id of optionIds) {
    if (!options.has(id)) throw new ApiProblem('invalidSelection', { issue: 'unknownOption', menuEntryId: entry.id });
  }
}

/** Applies absolute prices and the sold-out options to an entry. Returns it and the prices that changed. */
function applyPrices(
  entry: MenuEntryDoc,
  prices: MenuEntryPatchValue['prices'],
  soldOutOptionIds: readonly string[] | undefined,
): { readonly entry: MenuEntryDoc; readonly diffs: readonly PriceDiff[] } {
  const variantPrices = new Map((prices?.variants ?? []).map((item) => [item.variantId, item.priceCents]));
  const optionDeltas = new Map((prices?.options ?? []).map((item) => [item.optionId, item.priceDeltaCents]));
  const soldOut = soldOutOptionIds === undefined ? undefined : new Set(soldOutOptionIds);
  checkIds(entry, variantPrices.keys(), [...optionDeltas.keys(), ...(soldOut ?? [])]);
  const diffs: PriceDiff[] = [];
  const variants = entry.variants.map((variant) => {
    const price = variantPrices.get(variant.id);
    if (price === undefined || price === variant.priceCents) return variant;
    diffs.push({
      target: { kind: 'variant', variantId: variant.id },
      beforeCents: variant.priceCents,
      afterCents: price,
    });
    return { ...variant, priceCents: price };
  });
  const optionGroups = entry.optionGroups.map((group) => ({
    ...group,
    options: group.options.map((option) => {
      let next = option;
      const delta = optionDeltas.get(option.id);
      if (delta !== undefined && delta !== option.priceDeltaCents) {
        diffs.push({
          target: { kind: 'option', optionId: option.id },
          beforeCents: option.priceDeltaCents,
          afterCents: delta,
        });
        next = { ...next, priceDeltaCents: delta };
      }
      const isSoldOut = soldOut?.has(option.id);
      return isSoldOut === undefined || isSoldOut === option.soldOut ? next : { ...next, soldOut: isSoldOut };
    }),
  }));
  return { entry: { ...entry, variants, optionGroups }, diffs };
}

type StockLinkDoc = NonNullable<MenuEntryDoc['variants'][number]['stockLink']>;
type StockLinkValue = StockLinkDoc | undefined;

/** A variant or option with its link set (or taken off, for `undefined`). */
function relinked<T extends { readonly stockLink?: StockLinkDoc }>(
  item: T,
  link: StockLinkValue,
): Omit<T, 'stockLink'> & { readonly stockLink?: StockLinkDoc } {
  const { stockLink: _stockLink, ...rest } = item;
  return link === undefined ? rest : { ...rest, stockLink: link };
}

/**
 * Applies absolute stock links (`stockLinks`): the listed variants and options get theirs, `null` unlinks, the rest
 * keep theirs. Every item named must be one of the event's.
 */
function applyStockLinks(
  ctx: CommandContext<unknown>,
  entry: MenuEntryDoc,
  links: MenuEntryPatchValue['stockLinks'],
): MenuEntryDoc {
  if (links === undefined) return entry;
  const linkOf = (stockItemId: StockItemId | null, quantity: number | undefined): StockLinkValue => {
    if (stockItemId === null) return undefined;
    if (ctx.room.stockItem(stockItemId) === undefined) {
      throw validationProblem([{ path: ['stockLinks'], message: 'No such stock item at this event' }]);
    }
    return { stockItemId, quantity: quantity ?? 1 };
  };
  const variantLinks = new Map(
    (links.variants ?? []).map((item) => [item.variantId, linkOf(item.stockItemId, item.quantity)]),
  );
  const optionLinks = new Map(
    (links.options ?? []).map((item) => [item.optionId, linkOf(item.stockItemId, item.quantity)]),
  );
  checkIds(entry, variantLinks.keys(), optionLinks.keys());
  return {
    ...entry,
    variants: entry.variants.map((variant) =>
      variantLinks.has(variant.id) ? relinked(variant, variantLinks.get(variant.id)) : variant,
    ),
    optionGroups: entry.optionGroups.map((group) => ({
      ...group,
      options: group.options.map((option) =>
        optionLinks.has(option.id) ? relinked(option, optionLinks.get(option.id)) : option,
      ),
    })),
  };
}

/** Each linked variant's and option's stock item, for the audit: `{ var_…: 'sti_… × 1' }`. */
export function stockLinkMap(entry: MenuEntryDoc): Record<string, string> {
  const result: Record<string, string> = {};
  const add = (id: string, link: StockLinkValue): void => {
    if (link !== undefined) result[id] = `${link.stockItemId} × ${String(link.quantity)}`;
  };
  for (const variant of entry.variants) add(variant.id, variant.stockLink);
  for (const group of entry.optionGroups) for (const option of group.options) add(option.id, option.stockLink);
  return result;
}

/** The entry's prices, for the audit's before and after: `{ var_…: 300, opt_…: 50 }`. */
function priceMap(entry: MenuEntryDoc, diffs: readonly PriceDiff[], side: 'beforeCents' | 'afterCents') {
  const result: Record<string, number> = {};
  for (const diff of diffs) {
    result[diff.target.kind === 'variant' ? diff.target.variantId : diff.target.optionId] = diff[side];
  }
  return Object.keys(result).length === 0 ? undefined : result;
}

function soldOutOptions(entry: MenuEntryDoc): string[] {
  return entry.optionGroups.flatMap((group) => group.options.filter((option) => option.soldOut).map((o) => o.id));
}

/** Announces an entry as it is now: to members, to customers if they may see it (else its removal), as a webhook. */
export function emitEntry(
  ctx: CommandContext<unknown>,
  type: 'menu.entry_created' | 'menu.entry_updated',
  before: MenuEntryDoc | undefined,
  entry: MenuEntryDoc,
  audit: { readonly before?: unknown; readonly after?: unknown; readonly reason?: string } = {},
): number {
  // Sent with its suggestions as they are now, so a client that swaps in the entry keeps its chips.
  const view = entryView(ctx.room, entry);
  const publicMessage = publicEntryMessage(view, before);
  return ctx.emit({
    type,
    members: { type: 'menu.entry_updated', entry: view },
    ...(publicMessage === undefined ? {} : { public: publicMessage }),
    webhook: { type: 'menu.entry_updated', data: { entry: view } },
    audit: { action: 'menu.edit', target: { kind: 'menuEntry', id: entry.id }, ...audit },
  });
}

/** Writes the price changes (one row each). */
function recordPriceChanges(ctx: CommandContext<unknown>, entry: MenuEntryDoc, diffs: readonly PriceDiff[]): void {
  const by = priceChangeBy(ctx);
  if (by === undefined) return;
  for (const diff of diffs) {
    const change: PriceChangeDoc = { id: newId('priceChange'), menuEntryId: entry.id, ...diff, by, at: ctx.now };
    ctx.sql.exec(
      'INSERT INTO price_changes (id, entry_id, doc) VALUES (?, ?, ?)',
      change.id,
      entry.id,
      JSON.stringify(change),
    );
  }
}

// Commands ---------------------------------------------------------------------------------------------------------

/** «Afegir del catàleg»: its prices, VAT and flags start as the catalog's, unless the request sets them. */
export const createEntry = defineCommand({
  input: z.object({ product: CatalogProduct, category: Category.exactOptional(), body: MenuEntryInput }),
  access: { callers: ['member'], action: 'menu.edit', target: (input) => input.body.productId },
  idempotent: true,
  run(ctx, input) {
    const { product, body } = input;
    if (product.id !== body.productId) throw new Error('createEntry got another product than the body names');
    if (product.archived) throw new ApiProblem('conflict', {}, 'That product is archived.');
    const entries = [...ctx.room.entries().values()];
    if (entries.some((entry) => entry.productId === product.id)) {
      throw new ApiProblem('conflict', {}, 'That product is already on the menu.');
    }
    requireStation(ctx, body.stationId);
    useCategory(ctx, body.categoryId ?? product.categoryId, input.category);
    const variantPrices = new Map<string, number>(
      (body.prices?.variants ?? []).map((item) => [item.variantId, item.priceCents]),
    );
    const optionDeltas = new Map<string, number>(
      (body.prices?.options ?? []).map((item) => [item.optionId, item.priceDeltaCents]),
    );
    const id = newId('menuEntry');
    checkIds(
      { id, variants: product.variants, optionGroups: product.optionGroups },
      variantPrices.keys(),
      optionDeltas.keys(),
    );
    const sortOrder = body.sortOrder ?? Math.max(0, ...entries.map((entry) => entry.sortOrder)) + 1;
    const entry = entryFromProduct(product, {
      id,
      stationId: body.stationId,
      sortOrder,
      ...(body.categoryId === undefined ? {} : { categoryId: body.categoryId }),
      ...(body.customerVisible === undefined ? {} : { customerVisible: body.customerVisible }),
      ...(body.vatRate === undefined ? {} : { vatRate: body.vatRate }),
      ...(body.availability === undefined ? {} : { availability: availabilityFrom(body.availability) }),
      variantPrices,
      optionDeltas,
      now: ctx.now,
    });
    ctx.room.putEntry(entry);
    emitEntry(ctx, 'menu.entry_created', undefined, entry, { after: { productId: entry.productId, name: entry.name } });
    return entryView(ctx.room, entry);
  },
});

/**
 * `PATCH /menu/entries/{entryId}`: by a manager, or by a secret key within its scopes (quina's cloud: the card
 * entries' prices and availability). Absolute values; the same values again change nothing.
 */
export const updateEntry = defineCommand({
  input: z.object({ entryId: MenuEntryIdSchema, patch: MenuEntryPatch, category: Category.exactOptional() }),
  access: { callers: ['member', 'secret'], action: 'menu.edit', target: (input) => input.entryId },
  run(ctx, input) {
    const before = ctx.room.entry(input.entryId);
    if (before === undefined) throw new ApiProblem('notFound', {}, 'No such menu entry.');
    const { patch } = input;
    checkScopes(ctx, before, patch);
    if (patch.stationId !== undefined && patch.stationId !== before.stationId) requireStation(ctx, patch.stationId);
    if (patch.categoryId !== undefined && patch.categoryId !== before.categoryId) {
      useCategory(ctx, patch.categoryId, input.category);
    }
    const priced = applyPrices(before, patch.prices, patch.soldOutOptionIds);
    let next: MenuEntryDoc = applyStockLinks(ctx, priced.entry, patch.stockLinks);
    if (patch.availability !== undefined) next = { ...next, availability: availabilityFrom(patch.availability) };
    if (patch.priceLabel !== undefined) next = withPriceLabel(next, patch.priceLabel);
    for (const field of PLAIN_FIELDS) {
      const value = patch[field];
      if (value !== undefined) next = { ...next, [field]: value };
    }
    const changed = MENU_FIELDS.filter((field) => !same(before[field], next[field]));
    if (changed.length === 0) return entryView(ctx.room, before);
    next = MenuEntry.parse({ ...next, updatedAt: ctx.now }); // Parsed, not cast: request numbers become branded cents.
    ctx.room.putEntry(next);
    recordPriceChanges(ctx, next, priced.diffs);
    const auditBefore: Record<string, unknown> = {};
    const auditAfter: Record<string, unknown> = {};
    for (const field of changed) {
      if (field === 'variants' || field === 'optionGroups') continue;
      auditBefore[field] = before[field];
      auditAfter[field] = next[field];
    }
    const pricesBefore = priceMap(before, priced.diffs, 'beforeCents');
    if (pricesBefore !== undefined) {
      auditBefore['prices'] = pricesBefore;
      auditAfter['prices'] = priceMap(next, priced.diffs, 'afterCents');
    }
    if (!same(soldOutOptions(before), soldOutOptions(next))) {
      auditBefore['soldOutOptionIds'] = soldOutOptions(before);
      auditAfter['soldOutOptionIds'] = soldOutOptions(next);
    }
    if (!same(stockLinkMap(before), stockLinkMap(next))) {
      auditBefore['stockLinks'] = stockLinkMap(before);
      auditAfter['stockLinks'] = stockLinkMap(next);
    }
    emitEntry(ctx, 'menu.entry_updated', before, next, { before: auditBefore, after: auditAfter });
    return entryView(ctx.room, next);
  },
});

/** The fields of an entry a PATCH sets as they come. */
const PLAIN_FIELDS = [
  'stationId',
  'categoryId',
  'customerVisible',
  'sortOrder',
  'vatRate',
  'alcohol',
  'allowNotes',
] as const;

/** The fields compared to tell whether a PATCH changed anything. */
const MENU_FIELDS = [...PLAIN_FIELDS, 'availability', 'priceLabel', 'variants', 'optionGroups'] as const;

/** The entry with its price label set, or taken off for `null` (ADR 0013). */
function withPriceLabel(entry: MenuEntryDoc, priceLabel: string | null): MenuEntryDoc {
  const { priceLabel: _before, ...rest } = entry;
  return priceLabel === null ? rest : { ...rest, priceLabel };
}

/** Takes an entry off the menu. Orders keep their snapshot of it; its price history stays. */
export const deleteEntry = defineCommand({
  input: z.object({ entryId: MenuEntryIdSchema }),
  access: { callers: ['member'], action: 'menu.edit', target: (input) => input.entryId },
  run(ctx, input) {
    const entry = ctx.room.entry(input.entryId);
    if (entry === undefined) throw new ApiProblem('notFound', {}, 'No such menu entry.');
    ctx.room.removeEntry(entry.id);
    const message = { type: 'menu.entry_removed', menuEntryId: entry.id };
    ctx.emit({
      type: 'menu.entry_removed',
      members: message,
      ...(entry.customerVisible ? { public: message } : {}),
      audit: {
        action: 'menu.edit',
        target: { kind: 'menuEntry', id: entry.id },
        before: { productId: entry.productId, name: entry.name },
      },
    });
    return null;
  },
});

// Queries ----------------------------------------------------------------------------------------------------------

/** Every entry, hidden ones included, in display order: the manager's menu editor. */
export const listEntries = defineQuery({
  input: z.object({}),
  access: { callers: ['member'], action: 'roster.read' },
  run(ctx) {
    return { items: menuView(ctx.room, 'member').entries };
  },
});

const PriceChangeRow = z.object({ doc: docColumn(PriceChange) });

/** Every price change of an entry, newest first (ids are ULIDs, so they sort by time). */
export const listPriceHistory = defineQuery({
  input: z.object({ entryId: MenuEntryIdSchema }),
  access: { callers: ['member'], action: 'menu.readPriceHistory', target: (input) => input.entryId },
  run(ctx, input) {
    const rows = ctx.sql.all(
      PriceChangeRow,
      'SELECT doc FROM price_changes WHERE entry_id = ? ORDER BY id DESC',
      input.entryId,
    );
    if (rows.length === 0 && ctx.room.entry(input.entryId) === undefined) {
      throw new ApiProblem('notFound', {}, 'No such menu entry.');
    }
    return { items: rows.map((row) => row.doc) };
  },
});

const setBoard = defineCommand({
  input: BoardChange,
  access: { callers: ['member'], action: 'menu.edit' },
  idempotent: true,
  run(ctx, input) {
    const current = ctx.room.meta('boards') ?? {};
    const version = current[input.device]?.version ?? 0;
    if (version !== input.version) throw new ApiProblem('versionConflict', { currentVersion: version });
    const layout = { version: version + 1, rows: input.rows };
    const boards = { ...current, [input.device]: layout };
    ctx.room.setMeta('boards', boards);
    ctx.emit({
      type: 'menu.board_updated',
      members: { type: 'menu.board_updated', boards },
      audit: {
        action: 'menu.edit',
        target: { kind: 'event', id: ctx.room.eventId },
        after: { device: input.device, version: layout.version },
      },
    });
    return layout;
  },
});

export const MENU_COMMANDS = {
  'menu.setBoard': setBoard,
  'menu.createEntry': createEntry,
  'menu.updateEntry': updateEntry,
  'menu.deleteEntry': deleteEntry,
};

export const MENU_QUERIES = {
  'menu.listEntries': listEntries,
  'menu.listPriceHistory': listPriceHistory,
};
