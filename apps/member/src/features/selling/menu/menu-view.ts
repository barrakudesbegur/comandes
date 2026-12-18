import {
  availabilityFor,
  formatEur,
  hasPickOnSale,
  isOffSaleToCustomersOnly,
  isOnSale,
  showsVariants,
  type CategoryId,
  type Cents,
  type MenuEntry,
  type MenuEntryId,
} from '@comandes/domain';

import { categoryTone, type CardTone } from '@/theme/category';

import { s } from '../strings.ts';

/**
 * What the menu grid shows (screens.md › Nova, Main mockup › MENU): the category chips with «Tot», the search, and
 * each entry's card: its tone, price, and the stickers on it (alcohol's no-under-18 sign, «Queden 8», «tria»,
 * «Esgotat», «Només membres»). Pure, so it's unit tested; MenuGrid.tsx draws it.
 */

export interface MenuCategory {
  readonly id: CategoryId;
  readonly name: string;
  readonly sortOrder: number;
  readonly tone?: string | undefined;
  readonly icon?: { readonly url: string };
}

export interface MenuData {
  readonly categories: readonly MenuCategory[];
  readonly entries: readonly MenuEntry[];
}

export const ALL = 'all' as const;
export type CategoryFilter = typeof ALL | CategoryId;

export interface CategoryChip {
  readonly id: CategoryFilter;
  readonly label: string;
  readonly tone?: CardTone;
  readonly icon?: { readonly url: string };
}

/** «Tot», then each category that has something on the menu, in its order. */
export function categoryChips(menu: MenuData): readonly CategoryChip[] {
  const used = new Set(menu.entries.map((entry) => entry.categoryId));
  const categories = sortedCategories(menu).filter((category) => used.has(category.id));
  return [
    { id: ALL, label: s.menu.all },
    ...categories.map((category, index): CategoryChip => ({
      id: category.id,
      label: category.name,
      tone: categoryTone(category, index),
      ...(category.icon === undefined ? {} : { icon: category.icon }),
    })),
  ];
}

function sortedCategories(menu: MenuData): readonly MenuCategory[] {
  return [...menu.categories].sort((a, b) => a.sortOrder - b.sortOrder);
}

/** Lowercase, without accents: «Cartró» matches «cartro». */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replaceAll(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

function matches(entry: MenuEntry, categoryName: string, words: readonly string[]): boolean {
  const haystack = normalize(
    [entry.name, categoryName, entry.description ?? '', ...entry.variants.map((variant) => variant.name)].join(' '),
  );
  return words.every((word) => haystack.includes(word));
}

/**
 * The entries to show: in category order, then each one's own order. A search looks through every category (names,
 * variants, descriptions); otherwise the picked chip filters.
 */
export function visibleEntries(menu: MenuData, filter: CategoryFilter, query: string): readonly MenuEntry[] {
  const categories = sortedCategories(menu);
  const rank = new Map(categories.map((category, index) => [category.id, index]));
  const names = new Map(categories.map((category) => [category.id, category.name]));
  const words = normalize(query)
    .split(/\s+/u)
    .filter((word) => word !== '');
  return menu.entries
    .filter((entry) => {
      if (words.length > 0) return matches(entry, names.get(entry.categoryId) ?? '', words);
      return filter === ALL || entry.categoryId === filter;
    })
    .sort((a, b) => {
      const byCategory =
        (rank.get(a.categoryId) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.categoryId) ?? Number.MAX_SAFE_INTEGER);
      return byCategory === 0 ? a.sortOrder - b.sortOrder : byCategory;
    });
}

/** Whether tapping the card opens the product sheet (something to pick) or adds one at once. */
export function needsChoices(entry: Pick<MenuEntry, 'variants' | 'optionGroups'>): boolean {
  return showsVariants(entry) || entry.optionGroups.some((group) => group.options.length > 0);
}

/** The cheapest variant: what the card says it costs. */
export function fromPrice(entry: Pick<MenuEntry, 'variants'>): Cents | undefined {
  let lowest: Cents | undefined;
  for (const variant of entry.variants) {
    if (lowest === undefined || variant.priceCents < lowest) lowest = variant.priceCents;
  }
  return lowest;
}

export type CardState = 'onSale' | 'soldOut' | 'unavailable';

export interface CardTag {
  readonly label: string;
  readonly ink: 'bad' | 'info' | 'warn' | 'card' | 'default';
  readonly tilt: 'left' | 'right';
  readonly off?: boolean;
}

export interface EntryCard {
  readonly id: MenuEntryId;
  readonly name: string;
  readonly tone: CardTone;
  readonly state: CardState;
  /** The price as shown: «2,50 €». */
  readonly priceText: string;
  /** The price's label, as set (ADR 0013): «Des de la Quina 3». */
  readonly priceLabel?: string;
  /** Off sale to customers only, members still sell it: «Clients: Durant la quina». */
  readonly customersNote?: string;
  /** It has alcohol: the no-under-18 sign leads the stickers. */
  readonly alcohol: boolean;
  readonly tags: readonly CardTag[];
  /** How many more can go in the cart now, when the entry is limited. */
  readonly left?: number;
  readonly choices: boolean;
  readonly accessibilityLabel: string;
}

/** A short description can ride on the card as a sticker («Quina 3»); a long one stays in the product sheet. */
const MAX_TAG_LENGTH = 14;

/**
 * How many more of the entry can go in the cart now: a limited entry's count, or, for an entry with one variant, what
 * its stock item allows once 5 or fewer are left (`remaining`). The cart's units of it are counted off.
 */
function leftOf(entry: MenuEntry, inCart: number): number | undefined {
  const { availability } = entry;
  const limited = availability.kind === 'limited' ? availability.remaining : undefined;
  const single = entry.variants.length === 1 ? entry.variants[0] : undefined;
  const stock = single?.soldOut === true ? 0 : single?.remaining;
  const counts = [limited, stock].filter((count) => count !== undefined);
  return counts.length === 0 ? undefined : Math.max(0, Math.min(...counts) - inCart);
}

/**
 * The note an entry off sale to customers only carries for members, who still sell it: «Clients: Durant la quina».
 * Undefined for any other entry.
 */
export function customersNote(entry: Pick<MenuEntry, 'availability'>): string | undefined {
  const { availability } = entry;
  return isOffSaleToCustomersOnly(availability) ? s.menu.customersOff(availability.reason) : undefined;
}

/**
 * A card's colour: the product's own tone, else its category's. Without either (an older menu), a drink with alcohol
 * takes beer's butter, as in the mockups.
 */
export function entryTone(entry: MenuEntry, categories: readonly MenuCategory[]): CardTone {
  if (entry.tone !== undefined) return entry.tone;
  const index = categories.findIndex((category) => category.id === entry.categoryId);
  const category = categories[index];
  const base = category === undefined ? 'drink' : categoryTone(category, index);
  return entry.alcohol && base === 'drink' ? 'beer' : base;
}

/**
 * A card's look. `inCart` is how many of this entry the cart already holds, so a limited entry counts them off
 * («Queden 8» with 3 in the cart says «Queden 5», and at 0 it reads as sold out). An entry with no whole pick left on
 * sale (every variant out of stock, or a group short of options) reads as sold out too. One off sale to customers only
 * is on sale here (members sell it), with a quiet note saying so.
 */
export function entryCard(entry: MenuEntry, categories: readonly MenuCategory[], inCart = 0): EntryCard {
  const tone = entryTone(entry, categories);
  const availability = availabilityFor(entry.availability, 'member');
  const note = customersNote(entry);
  const left = leftOf(entry, inCart);
  const state: CardState =
    availability.kind === 'unavailable'
      ? 'unavailable'
      : !isOnSale(availability) || left === 0 || !hasPickOnSale(entry)
        ? 'soldOut'
        : 'onSale';
  const price = fromPrice(entry);
  const priceText = price === undefined ? '' : formatEur(price);
  const tags: CardTag[] = [];
  if (state === 'soldOut') tags.push({ label: s.menu.soldOut, ink: 'default', tilt: 'left', off: true });
  else if (state === 'unavailable') {
    const reason = availability.kind === 'unavailable' ? availability.reason : undefined;
    tags.push({ label: reason ?? s.menu.unavailable, ink: 'default', tilt: 'left', off: true });
  } else if (left !== undefined) tags.push({ label: s.menu.left(left), ink: 'warn', tilt: 'left' });
  else if (note !== undefined) tags.push({ label: note, ink: 'default', tilt: 'left' });
  else if (entry.description !== undefined && entry.description.length <= MAX_TAG_LENGTH) {
    tags.push({ label: entry.description, ink: 'card', tilt: 'left' });
  }
  const choices = needsChoices(entry);
  if (choices && state === 'onSale') tags.push({ label: s.menu.choose, ink: 'info', tilt: 'right' });
  // Members only (ADR 0019): customers never see it. Its variants and options say so in the sheet.
  const membersOnly = !entry.customerVisible;
  if (membersOnly) {
    tags.push({ label: s.menu.membersOnly, ink: 'info', tilt: tags.length % 2 === 0 ? 'left' : 'right' });
  }
  const extra = [
    state === 'soldOut' ? s.menu.soldOut : state === 'unavailable' ? s.menu.unavailable : undefined,
    left !== undefined && state === 'onSale' ? s.menu.left(left) : undefined,
    state === 'onSale' ? note : undefined,
    entry.alcohol ? s.menu.adultA11y : undefined,
    membersOnly ? s.menu.membersOnlyA11y : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(', ');
  return {
    id: entry.id,
    name: entry.name,
    tone: state === 'onSale' ? tone : 'off',
    state,
    priceText,
    ...(entry.priceLabel === undefined ? {} : { priceLabel: entry.priceLabel }),
    ...(note === undefined ? {} : { customersNote: note }),
    alcohol: entry.alcohol,
    tags,
    ...(left === undefined ? {} : { left }),
    choices,
    accessibilityLabel: s.menu.entryLabel(
      entry.name,
      entry.priceLabel === undefined ? priceText : `${priceText}, ${entry.priceLabel}`,
      extra,
    ),
  };
}
