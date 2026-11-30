import { z } from 'zod';

import {
  cents,
  DEFAULT_VAT_RATE,
  type DomainProblem,
  isId,
  isOnSale,
  MAX_LINE_QUANTITY,
  type MenuEntryId,
  type MenuEntryLineSnapshot,
  type OptionId,
  priceMenuEntryLine,
  sumCents,
  type VariantId,
  type VatRate,
  vatBreakdown,
  type VatBreakdownRow,
} from '@comandes/domain';

import type { MenuEntry, OrderCreateInput } from './api/index.ts';

/**
 * The cart: plain data and pure functions, so the rules are tested without a DOM. `cart.svelte.ts` keeps it in a rune
 * and on the phone. Prices are worked out with the domain's own rule (`priceMenuEntryLine`), the one the API uses,
 * so the total shown is the total the API expects.
 */

export interface CartLine {
  /** Lines with the same pick (entry, variant, options, note) are one line. */
  readonly key: string;
  readonly menuEntryId: MenuEntryId;
  readonly variantId: VariantId;
  readonly optionIds: readonly OptionId[];
  readonly quantity: number;
  readonly note?: string;
}

export type Cart = readonly CartLine[];

export type CartPick = Omit<CartLine, 'key' | 'quantity'>;

export function cartLineKey(pick: CartPick): string {
  const options = [...pick.optionIds].sort().join(',');
  return [pick.menuEntryId, pick.variantId, options, pick.note?.trim() ?? ''].join('|');
}

function normalizedPick(pick: CartPick): CartPick {
  const note = pick.note?.trim();
  return {
    menuEntryId: pick.menuEntryId,
    variantId: pick.variantId,
    optionIds: [...pick.optionIds].sort(),
    ...(note === undefined || note === '' ? {} : { note }),
  };
}

/** How many of an entry are in the cart, on every line. */
export function quantityInCart(cart: Cart, menuEntryId: MenuEntryId, exceptKey?: string): number {
  return cart
    .filter((line) => line.menuEntryId === menuEntryId && line.key !== exceptKey)
    .reduce((total, line) => total + line.quantity, 0);
}

/**
 * How many more of an entry can go in the cart: what's left of a limited entry, less what's already in the cart.
 * `Infinity` for an entry without a limit, 0 for one not on sale.
 */
export function roomFor(entry: Pick<MenuEntry, 'id' | 'availability'>, cart: Cart, exceptKey?: string): number {
  const { availability } = entry;
  if (!isOnSale(availability)) return 0;
  const inCart = quantityInCart(cart, entry.id, exceptKey);
  const limit = availability.kind === 'limited' ? availability.remaining : Number.POSITIVE_INFINITY;
  return Math.max(0, limit - inCart);
}

export type CartChange = { readonly ok: true; readonly cart: Cart } | { readonly ok: false; readonly room: number };

/** Adds a pick. Fails when a limited entry has too few left, saying how many more fit. */
export function addToCart(cart: Cart, entry: MenuEntry, pick: CartPick, quantity: number): CartChange {
  const room = roomFor(entry, cart);
  if (quantity > room) return { ok: false, room };
  const clean = normalizedPick(pick);
  const key = cartLineKey(clean);
  const existing = cart.find((line) => line.key === key);
  if (existing !== undefined) {
    const total = Math.min(MAX_LINE_QUANTITY, existing.quantity + quantity);
    return { ok: true, cart: cart.map((line) => (line.key === key ? { ...line, quantity: total } : line)) };
  }
  return { ok: true, cart: [...cart, { ...clean, key, quantity: Math.min(MAX_LINE_QUANTITY, quantity) }] };
}

/** Changes a line's quantity by `delta`; at 0 the line goes. Adding past a limited entry's stock fails. */
export function changeQuantity(cart: Cart, key: string, delta: number, entry: MenuEntry | undefined): CartChange {
  const line = cart.find((candidate) => candidate.key === key);
  if (line === undefined) return { ok: true, cart };
  const next = Math.min(MAX_LINE_QUANTITY, line.quantity + delta);
  if (delta > 0 && entry !== undefined) {
    const room = roomFor(entry, cart, key);
    if (next > room) return { ok: false, room: Math.max(0, room - line.quantity) };
  }
  if (next <= 0) return { ok: true, cart: cart.filter((candidate) => candidate.key !== key) };
  return {
    ok: true,
    cart: cart.map((candidate) => (candidate.key === key ? { ...candidate, quantity: next } : candidate)),
  };
}

export interface PricedCartLine {
  readonly line: CartLine;
  readonly entry: MenuEntry | undefined;
  /** The line as the API will price it, when it's still valid. */
  readonly snapshot: MenuEntryLineSnapshot | undefined;
  /** Why it can't be ordered as it is (sold out, an option gone, a price that went negative…). */
  readonly problem: DomainProblem | undefined;
}

export interface PricedCart {
  readonly lines: readonly PricedCartLine[];
  readonly count: number;
  readonly totalCents: number;
  readonly vat: readonly VatBreakdownRow[];
  readonly hasProblems: boolean;
  readonly hasAlcohol: boolean;
}

/** Prices the cart against the menu as it is now, line by line. */
export function priceCart(
  cart: Cart,
  entryOf: (id: MenuEntryId) => MenuEntry | undefined,
  defaultVatRate: VatRate = DEFAULT_VAT_RATE,
): PricedCart {
  const lines = cart.map((line, lineIndex): PricedCartLine => {
    const entry = entryOf(line.menuEntryId);
    if (entry === undefined) {
      return { line, entry, snapshot: undefined, problem: { code: 'unavailable', menuEntryId: line.menuEntryId } };
    }
    const result = priceMenuEntryLine(
      entry,
      {
        kind: 'menuEntry',
        menuEntryId: line.menuEntryId,
        variantId: line.variantId,
        optionIds: line.optionIds,
        quantity: line.quantity,
        ...(line.note === undefined ? {} : { note: line.note }),
      },
      { channel: 'customer', defaultVatRate, lineIndex },
    );
    return result.ok
      ? { line, entry, snapshot: result.value, problem: undefined }
      : { line, entry, snapshot: undefined, problem: result.error };
  });
  const snapshots = lines.flatMap((priced) => (priced.snapshot === undefined ? [] : [priced.snapshot]));
  return {
    lines,
    count: cart.reduce((total, line) => total + line.quantity, 0),
    totalCents: sumCents(snapshots.map((snapshot) => snapshot.totalCents)),
    vat: vatBreakdown(snapshots),
    hasProblems: lines.some((priced) => priced.problem !== undefined),
    hasAlcohol: snapshots.some((snapshot) => snapshot.alcohol),
  };
}

/** The unit price of a pick, for the product sheet: the variant (the first, if none is picked) plus the options. */
export function unitPrice(entry: MenuEntry, variantId: VariantId | undefined, optionIds: readonly OptionId[]): number {
  const variant = entry.variants.find((candidate) => candidate.id === variantId) ?? entry.variants[0];
  const picked = new Set(optionIds);
  const deltas = entry.optionGroups.flatMap((group) =>
    group.options.filter((option) => picked.has(option.id)).map((option) => option.priceDeltaCents),
  );
  return cents((variant?.priceCents ?? 0) + deltas.reduce((total, delta) => total + delta, 0));
}

/** The order's lines, as `POST /orders` takes them. */
export function orderLines(cart: Cart): OrderCreateInput['lines'] {
  return cart.map((line) => ({
    kind: 'menuEntry' as const,
    menuEntryId: line.menuEntryId,
    variantId: line.variantId,
    optionIds: [...line.optionIds],
    quantity: line.quantity,
    ...(line.note === undefined ? {} : { note: line.note }),
  }));
}

/** The cart as it's kept on the phone: checked when it's read back, like any other boundary. */
export const StoredCart = z.array(
  z.object({
    key: z.string(),
    menuEntryId: z.string(),
    variantId: z.string(),
    optionIds: z.array(z.string()),
    quantity: z.int().min(1).max(MAX_LINE_QUANTITY),
    note: z.string().optional(),
  }),
);

/** Reads a stored cart back, keeping only lines whose ids are still the kind they claim to be. */
export function parseStoredCart(value: unknown): Cart {
  const parsed = StoredCart.safeParse(value);
  if (!parsed.success) return [];
  return parsed.data.flatMap((line): CartLine[] => {
    const { menuEntryId, variantId } = line;
    const optionIds = line.optionIds.filter((id): id is OptionId => isId('option', id));
    if (!isId('menuEntry', menuEntryId) || !isId('variant', variantId) || optionIds.length !== line.optionIds.length) {
      return [];
    }
    const pick: CartPick = {
      menuEntryId,
      variantId,
      optionIds,
      ...(line.note === undefined ? {} : { note: line.note }),
    };
    return [{ ...pick, key: cartLineKey(pick), quantity: line.quantity }];
  });
}
