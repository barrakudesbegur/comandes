import type { z } from 'zod';

import type { OrderLineInput } from '@comandes/contract';
import {
  cents,
  countedLineName,
  lineStockClaims,
  MAX_LINE_QUANTITY,
  MAX_LINES_PER_ORDER,
  multiplyCents,
  priceMenuEntryLine,
  reserveStockItems,
  sumCents,
  takeStock,
  ZERO_CENTS,
  type Availability,
  type Cents,
  type GiveAwayInput,
  type Illustration,
  type LineName,
  type MenuEntry,
  type MenuEntryId,
  type OptionId,
  type StockClaim,
  type StockItemLookup,
  type VariantId,
  type VatRate,
} from '@comandes/domain';

/**
 * The cart (screens.md › Nova): what a member is putting together before checkout. Pure, so its rules are unit
 * tested (test/selling-cart.test.ts); `useCart` (cart-store.ts) keeps one per scope and persists it.
 *
 * A line keeps what the member picked (entry, variant, options, note, quantity) and what it looked like when added
 * (line name, detail, sticker, price), but the total always comes from the menu as it is now: prices can change during the
 * event, and an entry can sell out while it sits in the cart. `priceCart` says which lines need a second look.
 */

export interface MenuCartLine {
  readonly kind: 'menuEntry';
  /** Same entry, variant, options and note → same key, so adding it again adds to the quantity. */
  readonly key: string;
  readonly menuEntryId: MenuEntryId;
  readonly variantId: VariantId;
  readonly optionIds: readonly OptionId[];
  readonly quantity: number;
  readonly note?: string;
  /**
   * What one is called (ADR 0011), resolved with the domain's rule before ordering, so the cart line and the order
   * line read the same: «Estrella» / «Estrelles», «Combinat de rom».
   */
  readonly lineName: LineName;
  /** «Fanta Taronja · «sense gel»»: the picks the name doesn't say, and the note, for the line under the name. */
  readonly detail: string;
  /** The price of one as the line shows it: when added, then the menu's as it changes (`followMenu`). */
  readonly unitCents: Cents;
  /**
   * The price label the line shows (ADR 0013), kept like the price: sent as `expectedPriceLabel`, so an order placed
   * after the label changed is refused with `priceChanged` instead of going through at a price nobody saw.
   */
  readonly priceLabel?: string;
  /** The illustration the product sheet showed for these picks (the domain's rule). */
  readonly illustration?: Illustration;
  readonly alcohol: boolean;
}

/** «Import lliure»: an amount the member typed, with what it's for. Each one is its own line. */
export interface CustomCartLine {
  readonly kind: 'customAmount';
  readonly key: string;
  readonly description: string;
  readonly amountCents: Cents;
  readonly quantity: 1;
}

export type CartLine = MenuCartLine | CustomCartLine;

/** What goes to `POST /orders` for each line (the contract's input). */
export type OrderLineBody = z.input<typeof OrderLineInput>;

/** One of it: «Estrella», or an amount's description. */
export function cartLineName(line: CartLine): string {
  return line.kind === 'menuEntry' ? line.lineName.one : line.description;
}

/** With its count, the way the order will read: «Estrella», «2 Estrelles», «2 × Patates xips». */
export function cartLineTitle(line: CartLine): string {
  return line.kind === 'menuEntry' ? countedLineName(line.quantity, line.lineName) : line.description;
}

/** What goes under its name: the other picks and the note, then the price label (ADR 0013). */
export function cartLineDetail(line: CartLine): string {
  if (line.kind === 'customAmount') return line.description;
  return [line.detail, line.priceLabel].filter((part) => part !== undefined && part !== '').join(' · ');
}

export function menuLineKey(line: {
  readonly menuEntryId: MenuEntryId;
  readonly variantId: VariantId;
  readonly optionIds: readonly OptionId[];
  readonly note?: string | undefined;
}): string {
  const options = [...line.optionIds].sort().join(',');
  return `${line.menuEntryId}|${line.variantId}|${options}|${line.note?.trim() ?? ''}`;
}

type LineEdit =
  | { readonly ok: true; readonly lines: readonly CartLine[]; readonly handedNow: readonly string[] }
  | { readonly ok: false; readonly reason: 'quantity' | 'handover' | 'missing' };

/** A note or option can change the key. Keep the line's place and handover, merging only compatible lines. */
export function editLine(
  lines: readonly CartLine[],
  key: string,
  next: MenuCartLine,
  handedNow: readonly string[],
): LineEdit {
  const prior = lines.find((line) => line.key === key);
  if (prior?.kind !== 'menuEntry' || prior.menuEntryId !== next.menuEntryId) return { ok: false, reason: 'missing' };
  const other = lines.find((line) => line.key === next.key && line.key !== key);
  const now = handedNow.includes(key);
  if (other !== undefined && handedNow.includes(other.key) !== now) return { ok: false, reason: 'handover' };
  const quantity = next.quantity + (other?.quantity ?? 0);
  if (quantity > MAX_LINE_QUANTITY) return { ok: false, reason: 'quantity' };
  const updated = lines
    .filter((line) => other === undefined || line.key !== key)
    .map((line) => (line.key === (other?.key ?? key) ? { ...next, quantity } : line));
  return {
    ok: true,
    lines: updated,
    handedNow: updated
      .filter((line) => (line.key === next.key ? now : handedNow.includes(line.key)))
      .map((line) => line.key),
  };
}

/** Adds a line, or adds its quantity to the same line already there (up to 99). New lines go last. */
export function addLine(lines: readonly CartLine[], line: CartLine): readonly CartLine[] {
  if (line.kind === 'customAmount') return [...lines, line];
  const index = lines.findIndex((candidate) => candidate.key === line.key);
  if (index < 0) return [...lines, { ...line, quantity: Math.min(MAX_LINE_QUANTITY, line.quantity) }];
  return lines.map((candidate, position) =>
    position === index && candidate.kind === 'menuEntry'
      ? { ...candidate, quantity: Math.min(MAX_LINE_QUANTITY, candidate.quantity + line.quantity) }
      : candidate,
  );
}

export function incrementLine(lines: readonly CartLine[], key: string): readonly CartLine[] {
  return lines.map((line) =>
    line.key === key && line.kind === 'menuEntry'
      ? { ...line, quantity: Math.min(MAX_LINE_QUANTITY, line.quantity + 1) }
      : line,
  );
}

/** One less; at 0 the line goes. */
export function decrementLine(lines: readonly CartLine[], key: string): readonly CartLine[] {
  return lines.flatMap((line) => {
    if (line.key !== key) return [line];
    if (line.kind === 'customAmount' || line.quantity <= 1) return [];
    return [{ ...line, quantity: line.quantity - 1 }];
  });
}

export function removeLine(lines: readonly CartLine[], key: string): readonly CartLine[] {
  return lines.filter((line) => line.key !== key);
}

/** How many products: the quantities added up (a custom amount counts as one). */
export function cartCount(lines: readonly CartLine[]): number {
  return lines.reduce((total, line) => total + line.quantity, 0);
}

/** Why a line can't be ordered as it is now. */
export type LineIssue =
  | { readonly kind: 'soldOut' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'tooMany'; readonly remaining: number }
  /** The entry or one of its picks changed or went (a removed option, a group that now needs more). */
  | { readonly kind: 'changed' };

export interface PricedLine {
  readonly key: string;
  readonly unitCents: Cents;
  readonly totalCents: Cents;
  readonly issue?: LineIssue;
}

export interface PricedCart {
  readonly lines: readonly PricedLine[];
  readonly totalCents: Cents;
  readonly count: number;
  /** Every line can be ordered now. */
  readonly ok: boolean;
  /** More lines than one order takes. */
  readonly tooManyLines: boolean;
}

export interface PriceCartContext {
  /** The menu as it is now, or undefined before it loads (the lines' own prices are used then). */
  readonly entryOf: ((id: MenuEntryId) => MenuEntry | undefined) | undefined;
  readonly defaultVatRate: VatRate;
  /**
   * The event's stock items, when known (the socket keeps them): lines that share one (Refresc · Nestea and a
   * Combinat with Nestea) count against one count, as the server checks the whole order.
   */
  readonly stockItemOf?: StockItemLookup | undefined;
}

/**
 * Prices the cart against the menu as it is now, with the domain's rules (the same the server runs), and checks
 * stock across lines: two lines of the same entry share its `remaining`.
 */
export function priceCart(lines: readonly CartLine[], context: PriceCartContext): PricedCart {
  const left = new Map<MenuEntryId, Availability>();
  const claimed: StockClaim[] = [];
  const priced = lines.map((line, lineIndex): PricedLine => {
    if (line.kind === 'customAmount') {
      return { key: line.key, unitCents: line.amountCents, totalCents: line.amountCents };
    }
    const fallback = {
      key: line.key,
      unitCents: line.unitCents,
      totalCents: multiplyCents(line.unitCents, line.quantity),
    };
    if (context.entryOf === undefined) return fallback;
    const entry = context.entryOf(line.menuEntryId);
    if (entry === undefined) return { ...fallback, issue: { kind: 'unavailable' } };
    const snapshot = priceMenuEntryLine(
      entry,
      {
        kind: 'menuEntry',
        menuEntryId: line.menuEntryId,
        variantId: line.variantId,
        optionIds: line.optionIds,
        quantity: line.quantity,
        ...(line.note === undefined ? {} : { note: line.note }),
      },
      { channel: 'member', defaultVatRate: context.defaultVatRate, lineIndex },
    );
    if (!snapshot.ok) {
      const problem = snapshot.error;
      const issue: LineIssue =
        problem.code === 'soldOut'
          ? { kind: 'soldOut' }
          : problem.code === 'unavailable'
            ? { kind: 'unavailable' }
            : { kind: 'changed' };
      return { ...fallback, issue };
    }
    const priced = { key: line.key, unitCents: snapshot.value.unitPriceCents, totalCents: snapshot.value.totalCents };
    const availability = left.get(line.menuEntryId) ?? entry.availability;
    const taken = takeStock(line.menuEntryId, availability, line.quantity, 'member');
    if (!taken.ok) {
      const problem = taken.error;
      if (problem.code === 'soldOut' && problem.remaining > 0) {
        return { ...priced, issue: { kind: 'tooMany', remaining: problem.remaining } };
      }
      return { ...priced, issue: { kind: problem.code === 'unavailable' ? 'unavailable' : 'soldOut' } };
    }
    const claims = lineStockClaims(entry, line.variantId, line.optionIds, line.quantity);
    if (context.stockItemOf !== undefined && claims.length > 0) {
      const reserved = reserveStockItems(context.stockItemOf, [...claimed, ...claims]);
      if (!reserved.ok) {
        const problem = reserved.error;
        const remaining = problem.code === 'soldOut' || problem.code === 'optionSoldOut' ? (problem.remaining ?? 0) : 0;
        return { ...priced, issue: remaining > 0 ? { kind: 'tooMany', remaining } : { kind: 'soldOut' } };
      }
      claimed.push(...claims);
    }
    left.set(line.menuEntryId, taken.value.after);
    return priced;
  });
  const tooManyLines = lines.length > MAX_LINES_PER_ORDER;
  return {
    lines: priced,
    totalCents: sumCents(priced.map((line) => line.totalCents)),
    count: cartCount(lines),
    ok: lines.length > 0 && !tooManyLines && priced.every((line) => line.issue === undefined),
    tooManyLines,
  };
}

/**
 * The cart following the menu (ADR 0013): a line whose entry's price or price label changed takes the new ones in
 * place, so what it shows is what will be charged. Lines whose entry is gone or can't be priced stay as they are
 * (`priceCart` flags them). Undefined when nothing changed; else the lines and the keys of those that changed.
 */
export function followMenu(
  lines: readonly CartLine[],
  context: Pick<PriceCartContext, 'entryOf' | 'defaultVatRate'>,
): { readonly lines: readonly CartLine[]; readonly changed: readonly string[] } | undefined {
  const { entryOf } = context;
  if (entryOf === undefined) return undefined;
  const changed: string[] = [];
  const next = lines.map((line, lineIndex): CartLine => {
    if (line.kind !== 'menuEntry') return line;
    const entry = entryOf(line.menuEntryId);
    if (entry === undefined) return line;
    const snapshot = priceMenuEntryLine(
      entry,
      {
        kind: 'menuEntry',
        menuEntryId: line.menuEntryId,
        variantId: line.variantId,
        optionIds: line.optionIds,
        quantity: line.quantity,
      },
      { channel: 'member', defaultVatRate: context.defaultVatRate, lineIndex },
    );
    const unitCents = snapshot.ok ? snapshot.value.unitPriceCents : line.unitCents;
    if (unitCents === line.unitCents && entry.priceLabel === line.priceLabel) return line;
    changed.push(line.key);
    const { priceLabel: _old, ...rest } = line;
    return { ...rest, unitCents, ...(entry.priceLabel === undefined ? {} : { priceLabel: entry.priceLabel }) };
  });
  return changed.length === 0 ? undefined : { lines: next, changed };
}

/**
 * The cart's lines as the API takes them. With `giveAway`, every line is given away («Invitació»). Lines whose key is
 * in `handOverNow` are handed over as the order is placed, from the member's tray (ADR 0010).
 */
export function cartToOrderLines(
  lines: readonly CartLine[],
  giveAway?: GiveAwayInput,
  handOverNow: readonly string[] = [],
): OrderLineBody[] {
  const gift = giveAway === undefined ? {} : { giveAway: toGiveAwayBody(giveAway) };
  return lines.map((line): OrderLineBody => {
    const now = handOverNow.includes(line.key) ? { handOverNow: true } : {};
    if (line.kind === 'customAmount') {
      return {
        kind: 'customAmount',
        description: line.description.trim(),
        amountCents: line.amountCents,
        ...gift,
        ...now,
      };
    }
    const note = line.note?.trim();
    return {
      kind: 'menuEntry',
      menuEntryId: line.menuEntryId,
      variantId: line.variantId,
      optionIds: [...line.optionIds],
      quantity: line.quantity,
      ...(note === undefined || note === '' ? {} : { note }),
      expectedPriceLabel: line.priceLabel ?? null,
      ...gift,
      ...now,
    };
  });
}

/** The give-away as the order line sends it: the reason, a trimmed note, and who it went to («A qui?»). */
function toGiveAwayBody(giveAway: GiveAwayInput): NonNullable<OrderLineBody['giveAway']> {
  const note = giveAway.note?.trim();
  return {
    reason: giveAway.reason,
    ...(note === undefined || note === '' ? {} : { note }),
    ...(giveAway.collaboratorId === undefined ? {} : { collaboratorId: giveAway.collaboratorId }),
    ...(giveAway.recipientMemberId === undefined ? {} : { recipientMemberId: giveAway.recipientMemberId }),
  };
}

/** How much of each entry the cart holds, for the grid's «Queden N» minus what's already in the cart. */
export function quantitiesByEntry(lines: readonly CartLine[]): ReadonlyMap<MenuEntryId, number> {
  const totals = new Map<MenuEntryId, number>();
  for (const line of lines) {
    if (line.kind === 'menuEntry') totals.set(line.menuEntryId, (totals.get(line.menuEntryId) ?? 0) + line.quantity);
  }
  return totals;
}

export const EMPTY_TOTAL: Cents = ZERO_CENTS;

/** A custom amount line. `key` must be unique (the store passes a fresh id). */
export function customLine(key: string, description: string, amountCents: number): CustomCartLine {
  return { kind: 'customAmount', key, description: description.trim(), amountCents: cents(amountCents), quantity: 1 };
}
