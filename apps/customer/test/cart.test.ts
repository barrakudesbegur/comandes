import { describe, expect, it } from 'vitest';

import {
  addToCart,
  cartLineKey,
  changeQuantity,
  orderLines,
  parseStoredCart,
  priceCart,
  roomFor,
  unitPrice,
} from '../src/lib/cart.ts';
import { combinat, id, pizza } from './fixtures.ts';

const gin = id('variant', 1);
const cola = id('option', 1);
const tonica = id('option', 2);

describe('the cart', () => {
  it('merges the same pick into one line, whatever the order of its options', () => {
    const entry = combinat();
    const first = addToCart([], entry, { menuEntryId: entry.id, variantId: gin, optionIds: [tonica, cola] }, 1);
    if (!first.ok) throw new Error('should fit');
    const second = addToCart(
      first.cart,
      entry,
      { menuEntryId: entry.id, variantId: gin, optionIds: [cola, tonica] },
      2,
    );
    if (!second.ok) throw new Error('should fit');
    expect(second.cart).toHaveLength(1);
    expect(second.cart[0]?.quantity).toBe(3);
    expect(cartLineKey({ menuEntryId: entry.id, variantId: gin, optionIds: [cola, tonica] })).toBe(
      cartLineKey({ menuEntryId: entry.id, variantId: gin, optionIds: [tonica, cola] }),
    );
  });

  it('keeps a different note on its own line', () => {
    const entry = combinat();
    const a = addToCart([], entry, { menuEntryId: entry.id, variantId: gin, optionIds: [cola] }, 1);
    if (!a.ok) throw new Error('should fit');
    const b = addToCart(
      a.cart,
      entry,
      { menuEntryId: entry.id, variantId: gin, optionIds: [cola], note: 'Sense gel' },
      1,
    );
    expect(b.ok && b.cart).toHaveLength(2);
  });

  it("refuses more than a limited entry has left, counting what's already in the cart", () => {
    const entry = pizza(3);
    const pick = { menuEntryId: entry.id, variantId: id('variant', 3), optionIds: [] };
    const first = addToCart([], entry, pick, 2);
    if (!first.ok) throw new Error('should fit');
    expect(roomFor(entry, first.cart)).toBe(1);
    expect(addToCart(first.cart, entry, pick, 2)).toEqual({ ok: false, room: 1 });
    const key = first.cart[0]?.key ?? '';
    expect(changeQuantity(first.cart, key, 1, entry).ok).toBe(true);
    const full = changeQuantity(first.cart, key, 2, entry);
    expect(full.ok).toBe(false);
  });

  it('drops a line when its quantity reaches 0', () => {
    const entry = combinat();
    const added = addToCart([], entry, { menuEntryId: entry.id, variantId: gin, optionIds: [cola] }, 1);
    if (!added.ok) throw new Error('should fit');
    const removed = changeQuantity(added.cart, added.cart[0]?.key ?? '', -1, entry);
    expect(removed).toEqual({ ok: true, cart: [] });
  });

  it("prices it with the domain's rule: total, VAT, and lines that can't be ordered", () => {
    const entry = combinat();
    const soldOut = pizza(0);
    const cart = [
      { key: 'a', menuEntryId: entry.id, variantId: gin, optionIds: [tonica], quantity: 2 },
      { key: 'b', menuEntryId: soldOut.id, variantId: id('variant', 3), optionIds: [], quantity: 1 },
    ];
    const entries = new Map(
      [entry, { ...soldOut, availability: { kind: 'soldOut' as const, cause: 'stock' as const } }].map((e) => [
        e.id,
        e,
      ]),
    );
    const priced = priceCart(cart, (menuEntryId) => entries.get(menuEntryId));
    expect(priced.totalCents).toBe(1000);
    expect(priced.count).toBe(3);
    expect(priced.vat).toEqual([{ vatRate: 10, grossCents: 1000, baseCents: 909, vatCents: 91 }]);
    expect(priced.hasProblems).toBe(true);
    expect(priced.lines[1]?.problem?.code).toBe('soldOut');
    expect(priced.hasAlcohol).toBe(true);
  });

  it('flags a sold-out option', () => {
    const entry = combinat();
    const priced = priceCart(
      [{ key: 'a', menuEntryId: entry.id, variantId: gin, optionIds: [id('option', 3)], quantity: 1 }],
      () => entry,
    );
    expect(priced.lines[0]?.problem?.code).toBe('optionSoldOut');
  });

  it('shows the unit price of a pick, options included', () => {
    expect(unitPrice(combinat(), gin, [id('option', 3)])).toBe(600);
    expect(unitPrice(combinat(), undefined, [])).toBe(500);
  });

  it("turns into the order's lines", () => {
    const entry = combinat();
    expect(
      orderLines([
        { key: 'a', menuEntryId: entry.id, variantId: gin, optionIds: [cola], quantity: 2, note: 'Poc gel' },
      ]),
    ).toEqual([
      { kind: 'menuEntry', menuEntryId: entry.id, variantId: gin, optionIds: [cola], quantity: 2, note: 'Poc gel' },
    ]);
  });

  it('reads back only well-formed lines from the phone', () => {
    const entry = combinat();
    const stored = [
      { key: 'x', menuEntryId: entry.id, variantId: gin, optionIds: [cola], quantity: 1 },
      { key: 'y', menuEntryId: 'not-an-id', variantId: gin, optionIds: [], quantity: 1 },
    ];
    const cart = parseStoredCart(stored);
    expect(cart).toHaveLength(1);
    expect(cart[0]?.key).toBe(cartLineKey({ menuEntryId: entry.id, variantId: gin, optionIds: [cola] }));
    expect(parseStoredCart('nonsense')).toEqual([]);
  });
});
