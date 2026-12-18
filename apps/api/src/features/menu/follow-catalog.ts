import { z } from 'zod';

import { Category, MenuEntry } from '@comandes/contract';
import { customerMenuEntry, type EventStatus, type MenuEntryId } from '@comandes/domain';

import { type CommandContext, defineCommand } from '../../room/framework.ts';
import type { CategoryDoc, MenuEntryDoc } from '../../room/state.ts';
import { CatalogProduct, emitEntry } from './entries.ts';

/**
 * The catalog flowing into the menu (domain.md › Menu entry › What flows from the catalog). The catalog owns what a
 * product *is*; each event owns what it does with it. Saving a product (`PUT /products/{id}`, the seed) sends it to
 * every event that isn't closed, and this command brings that product's entry in line, keeping its id.
 *
 * - **Flows**: the name, description, drawing, line name and tone (its card's colour); each variant's and option's name,
 *   drawing, line name and members-only flag (by id, ADR 0019); each option group's name and its picks' minimum and maximum; the combinations (ids, order, drawings,
 *   line names), less any that name a variant or option the entry hasn't got. Suggestions follow from the
 *   combinations when the menu is read.
 * - **Never touched** (the event's): prices, availability, sold-out options, stock links, station, category, order,
 *   visibility, VAT, the alcohol and notes switches, and anything else the entry carries (a price label): the entry
 *   and its variants and options are spread, and only what flows is set on them.
 * - **Structure, at a draft event** (nobody can order yet): it follows the catalog. New variants and options join at
 *   their catalog prices, removed ones leave, and the order is the catalog's.
 * - **Structure, at an open event**, where a cart may hold any pick mid-order: only what can't break a pick already
 *   made. New variants and options join at their catalog prices, and a new option group joins if it asks for no
 *   pick (`min` 0). A group's minimum and maximum follow only to loosen. Removed variants, options and groups, a
 *   new group that needs a pick, and a tightened group all wait until the entry is added again. They stay as they
 *   were, still on sale: the event owns availability, so a manager sells them out if they shouldn't be.
 * - **A closed event**: nothing (the Worker doesn't call it either).
 * - **Categories** (`PUT /categories/{id}`, the seed): the menu keeps its own copy of each category its entries use.
 *   A saved category the room has is brought in line (name, order, tone, icon), so a renamed one («Refrescs» →
 *   «Begudes») reads the same everywhere, and a new icon reaches open phones as `menu.category_updated`: the member
 *   socket, the public stream if customers see an entry in it, and the audit (reason `catalog`). No webhook. One the
 *   room hasn't got is left out: entries bring theirs.
 *
 * The same product or category again changes nothing: one that comes out the same writes nothing and emits nothing.
 * An entry that changed is written and goes out as `menu.entry_updated`, as any edit to it does: the member socket,
 * the public stream if customers see it, the webhook, and the audit (reason `catalog`).
 *
 * Rows written: per entry or category that changed, its row; plus the log row once if any did. Nothing when nothing
 * changed.
 */

type Product = z.output<typeof CatalogProduct>;
type Variant = MenuEntryDoc['variants'][number];
type Group = MenuEntryDoc['optionGroups'][number];
type Option = Group['options'][number];

/** How much of the structure may follow: all of it at a draft event, only what can't break a pick at an open one. */
type Reach = 'all' | 'safe';

export function reachAt(status: EventStatus): Reach | undefined {
  switch (status) {
    case 'draft':
      return 'all';
    case 'open':
      return 'safe';
    case 'closed':
      return undefined;
  }
}

interface Looks {
  readonly name: string;
  readonly illustration?: Variant['illustration'];
  readonly lineName?: Variant['lineName'];
}

/** An item with the catalog's name, drawing and line name, and everything else of its own. */
function withLooks<T extends Looks>(item: T, from: Looks) {
  const { illustration: _illustration, lineName: _lineName, ...rest } = item;
  return {
    ...rest,
    name: from.name,
    ...(from.illustration === undefined ? {} : { illustration: from.illustration }),
    ...(from.lineName === undefined ? {} : { lineName: from.lineName }),
  };
}

/**
 * A variant or an option with the catalog's looks and members-only flag (ADR 0019: theirs is the catalog's, unlike the
 * entry's own `customerVisible`, which the event keeps).
 */
function withItemLooks<T extends Looks & { readonly customerVisible?: boolean }>(
  item: T,
  from: Looks & { readonly customerVisible?: boolean },
) {
  const { customerVisible: _customerVisible, ...rest } = withLooks(item, from);
  return { ...rest, ...(from.customerVisible === false ? { customerVisible: false } : {}) };
}

function newVariant(variant: Product['variants'][number]) {
  return withItemLooks({ id: variant.id, name: variant.name, priceCents: variant.defaultPriceCents }, variant);
}

function newOption(option: Product['optionGroups'][number]['options'][number]) {
  return withItemLooks(
    { id: option.id, name: option.name, priceDeltaCents: option.defaultPriceDeltaCents, soldOut: false },
    option,
  );
}

function withoutLimits({ min: _min, max: _max, ...rest }: Group) {
  return rest;
}

/** At an open event a group's limits only loosen: the lower minimum, and the higher maximum (none is no limit). */
function looser(entry: Group, catalog: Product['optionGroups'][number]): { min: number; max?: number } {
  const min = Math.min(entry.min, catalog.min);
  const max = entry.max === undefined || catalog.max === undefined ? undefined : Math.max(entry.max, catalog.max);
  return max === undefined ? { min } : { min, max };
}

/**
 * The entry as the product says it should be, with everything the event owns kept. Not parsed yet: the caller
 * parses it (which brands the new prices) when it changed.
 */
export function followProduct(entry: MenuEntryDoc, product: Product, reach: Reach) {
  const inCatalog = {
    variants: new Set<string>(product.variants.map((variant) => variant.id)),
    groups: new Set<string>(product.optionGroups.map((group) => group.id)),
  };
  const ownVariants = new Map<string, Variant>(entry.variants.map((variant) => [variant.id, variant]));
  const ownGroups = new Map<string, Group>(entry.optionGroups.map((group) => [group.id, group]));
  // By id across groups: an option the catalog moved to another group keeps its price, stock link and sold-out.
  const ownOptions = new Map<string, Option>(
    entry.optionGroups.flatMap((group) => group.options.map((option) => [option.id, option] as const)),
  );

  const variants = [
    ...product.variants.map((variant) => {
      const own = ownVariants.get(variant.id);
      return own === undefined ? newVariant(variant) : withItemLooks(own, variant);
    }),
    ...(reach === 'safe' ? entry.variants.filter((variant) => !inCatalog.variants.has(variant.id)) : []),
  ];

  // A new group that asks for a pick would leave every pick already in a cart short of one.
  const joining = product.optionGroups.filter((group) => reach === 'all' || ownGroups.has(group.id) || group.min === 0);
  // At an open event, an option the catalog no longer places (taken away, or moved to a group that waits) stays
  // where it was; a group left with nothing to pick goes.
  const placed = new Set<string>(joining.flatMap((group) => group.options.map((option) => option.id)));
  const leftOver = (group: Group | undefined): Option[] =>
    reach === 'safe' && group !== undefined ? group.options.filter((option) => !placed.has(option.id)) : [];
  const followedGroups = joining.map((group) => {
    const own = ownGroups.get(group.id);
    const limits =
      own === undefined || reach === 'all'
        ? { min: group.min, ...(group.max === undefined ? {} : { max: group.max }) }
        : looser(own, group);
    // Whatever else the event's group carries is kept; its limits are set just above.
    const ownRest = own === undefined ? {} : withoutLimits(own);
    const options = [
      ...group.options.map((option) => {
        const ownOption = ownOptions.get(option.id);
        return ownOption === undefined ? newOption(option) : withItemLooks(ownOption, option);
      }),
      ...leftOver(own),
    ];
    return { ...ownRest, id: group.id, name: group.name, ...limits, options };
  });
  const keptGroups =
    reach === 'safe'
      ? entry.optionGroups.flatMap((group) => {
          if (inCatalog.groups.has(group.id)) return [];
          const options = leftOver(group);
          return options.length === 0 ? [] : [{ ...group, options }];
        })
      : [];
  const optionGroups = [...followedGroups, ...keptGroups];

  const variantIds = new Set<string>(variants.map((variant) => variant.id));
  const optionIds = new Set<string>(optionGroups.flatMap((group) => group.options.map((option) => option.id)));
  const combinations = product.combinations
    .filter(
      (combination) =>
        (combination.variantId === undefined || variantIds.has(combination.variantId)) &&
        combination.optionIds.every((id) => optionIds.has(id)),
    )
    .map((combination) => ({
      id: combination.id,
      ...(combination.variantId === undefined ? {} : { variantId: combination.variantId }),
      optionIds: [...combination.optionIds],
      illustration: combination.illustration,
      ...(combination.lineName === undefined ? {} : { lineName: combination.lineName }),
    }));

  const { description: _description, tone: _tone, ...rest } = withLooks(entry, product);
  return {
    ...rest,
    ...(product.description === undefined ? {} : { description: product.description }),
    ...(product.tone === undefined ? {} : { tone: product.tone }),
    variants,
    optionGroups,
    combinations,
  };
}

/** JSON with every object's keys sorted: two entries compare equal whatever order their keys were set in. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  });
}

/** What the catalog owns on an entry, compared field by field for the audit. */
const FLOWING_FIELDS = [
  'name',
  'description',
  'illustration',
  'lineName',
  'tone',
  'variants',
  'optionGroups',
  'combinations',
] as const;

/** Fields the audit shows by value; the rest (lists) by name only. */
const SHOWN_FIELDS: ReadonlySet<string> = new Set(['name', 'description', 'lineName', 'tone']);

/** What the catalog owns on a category: all of it but the id. The audit shows each by value, the icon by name only. */
const CATEGORY_FIELDS = ['name', 'sortOrder', 'tone', 'icon'] as const;

/**
 * Brings the menu's copy of a category in line, and announces it when it changed: to members, and on the public
 * stream when customers see an entry in it (as `menuView` shows them only those categories).
 */
function followCategory(ctx: CommandContext<unknown>, before: CategoryDoc, category: CategoryDoc): void {
  const changed = CATEGORY_FIELDS.filter((field) => canonical(before[field]) !== canonical(category[field]));
  if (changed.length === 0) return;
  ctx.room.putCategory(category);
  const shown = changed.filter((field) => field !== 'icon');
  const message = { type: 'menu.category_updated', category };
  const seen = [...ctx.room.entries().values()].some(
    (entry) => entry.categoryId === category.id && customerMenuEntry(entry) !== undefined,
  );
  ctx.emit({
    type: 'menu.category_updated',
    members: message,
    ...(seen ? { public: message } : {}),
    audit: {
      action: 'menu.edit',
      target: { kind: 'category', id: category.id },
      before: Object.fromEntries(shown.map((field) => [field, before[field]])),
      after: { ...Object.fromEntries(shown.map((field) => [field, category[field]])), fields: changed },
      reason: 'catalog',
    },
  });
}

/**
 * `menu.followCatalog`: the Worker's, after a catalog save. Takes the products as saved (with their drawings'
 * URLs); answers the entries it changed.
 */
export const followCatalog = defineCommand({
  input: z.object({
    products: z.array(CatalogProduct).max(500),
    categories: z.array(Category).max(100).exactOptional(),
  }),
  access: { callers: [] },
  run(ctx, input) {
    const reach = reachAt(ctx.room.status);
    const updated: MenuEntryId[] = [];
    if (reach === undefined) return { updated };
    const known = ctx.room.categories();
    for (const category of input.categories ?? []) {
      const before = known.get(category.id);
      if (before !== undefined) followCategory(ctx, before, category);
    }
    const products = new Map(input.products.map((product) => [product.id, product]));
    for (const before of ctx.room.entries().values()) {
      const product = products.get(before.productId);
      if (product === undefined) continue;
      const followed = followProduct(before, product, reach);
      // Parsed, not cast: a new variant's or option's catalog price becomes the contract's branded cents.
      const next = MenuEntry.parse({ ...followed, updatedAt: before.updatedAt });
      const changed = FLOWING_FIELDS.filter((field) => canonical(before[field]) !== canonical(next[field]));
      if (changed.length === 0) continue;
      const written = MenuEntry.parse({ ...next, updatedAt: ctx.now });
      ctx.room.putEntry(written);
      const auditBefore: Record<string, unknown> = {};
      const auditAfter: Record<string, unknown> = {};
      for (const field of changed) {
        if (!SHOWN_FIELDS.has(field)) continue;
        auditBefore[field] = before[field];
        auditAfter[field] = written[field];
      }
      emitEntry(ctx, 'menu.entry_updated', before, written, {
        before: auditBefore,
        after: { ...auditAfter, fields: changed },
        reason: 'catalog',
      });
      updated.push(written.id);
    }
    return { updated };
  },
});

export const FOLLOW_CATALOG_COMMANDS = { 'menu.followCatalog': followCatalog };
