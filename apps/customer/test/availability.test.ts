import { describe, expect, it } from 'vitest';

import { cents, type MenuEntryId } from '@comandes/domain';

import type { MenuEntry } from '../src/lib/api/index.ts';
import {
  entryLeft,
  entryOnSale,
  entrySoldOut,
  lineProblemText,
  menuNameOf,
  nameList,
  stockRoom,
  withoutSoldOut,
} from '../src/lib/availability.ts';
import { addToCart, changeQuantity, type CartLine, priceCart, roomForPick } from '../src/lib/cart.ts';
import { combinat, id, pizza } from './fixtures.ts';

/** One Nestea count, shared by Refresc · Nestea and the Combinat's Nestea mixer. */
const NESTEA = id('stockItem', 1);
const nesteaLink = { stockItemId: NESTEA, quantity: 1 };

const cola = id('variant', 20);
const nesteaCan = id('variant', 21);
const gin = id('variant', 1);
const tonica = id('option', 2);
const nesteaMixer = id('option', 4);

/** Refresc: Coca-Cola, and Nestea from the shared count, with `left` of it shown (undefined: plenty). */
function refresc(left?: number): MenuEntry {
  return {
    ...pizza(1),
    id: id('menuEntry', 5),
    name: 'Refresc',
    availability: { kind: 'available' },
    variants: [
      { id: cola, name: 'Coca-Cola', priceCents: cents(200) },
      {
        id: nesteaCan,
        name: 'Nestea',
        priceCents: cents(200),
        stockLink: nesteaLink,
        ...(left === undefined ? {} : { soldOut: left === 0, remaining: left }),
      },
    ],
  };
}

/** The Combinat with a Nestea mixer from the same count. */
function combinatWithNestea(left?: number): MenuEntry {
  const base = combinat();
  return {
    ...base,
    optionGroups: base.optionGroups.map((group) => ({
      ...group,
      options: [
        ...group.options,
        {
          id: nesteaMixer,
          name: 'Nestea',
          priceDeltaCents: cents(0),
          soldOut: left === 0,
          stockLink: nesteaLink,
          ...(left === undefined ? {} : { remaining: left }),
          ...(left === 0 ? { soldOutCause: 'stock' as const } : {}),
        },
      ],
    })),
  };
}

function line(entry: MenuEntry, variantId: CartLine['variantId'], optionIds: CartLine['optionIds'], quantity: number) {
  return {
    key: `${entry.id}|${variantId}|${optionIds.join(',')}`,
    menuEntryId: entry.id,
    variantId,
    optionIds,
    quantity,
  };
}

describe("what the menu shows of a stock item's count", () => {
  it('shows an entry with no whole pick left as sold out, like a sold-out entry', () => {
    const allGone = {
      ...refresc(0),
      variants: refresc(0).variants.map((variant) => ({ ...variant, soldOut: true, remaining: 0 })),
    };
    expect(entryOnSale(allGone)).toBe(false);
    expect(entrySoldOut(allGone)).toBe(true);
    // Every mixer gone: a Combinat can't be made, though its spirits are there.
    const noMixer = combinat({
      optionGroups: combinat().optionGroups.map((group) => ({
        ...group,
        options: group.options.map((option) => ({ ...option, soldOut: true })),
      })),
    });
    expect(entrySoldOut(noMixer)).toBe(true);
    // One variant left is enough.
    expect(entryOnSale(refresc(0))).toBe(true);
    expect(entrySoldOut(refresc(0))).toBe(false);
  });

  it('never shows an entry that is not on sale right now as sold out', () => {
    const quina = combinat({ availability: { kind: 'unavailable', reason: 'Durant la quina' } });
    expect(entryOnSale(quina)).toBe(false);
    expect(entrySoldOut(quina)).toBe(false);
    expect(entrySoldOut({ ...pizza(1), availability: { kind: 'soldOut', cause: 'stock' } })).toBe(true);
  });

  it('treats an entry off sale to customers only as any unavailable one, and takes it back once available', () => {
    const during = { kind: 'unavailable', reason: 'Durant la quina', audience: 'customers' } as const;
    const card = { ...pizza(1), availability: during };
    expect(entryOnSale(card)).toBe(false);
    expect(entrySoldOut(card)).toBe(false);
    // Already in the cart: the line is blocked, saying why, until it's back on sale.
    const variant = card.variants[0];
    if (variant === undefined) throw new Error('a variant');
    const cart: CartLine[] = [{ key: 'card', menuEntryId: card.id, variantId: variant.id, optionIds: [], quantity: 1 }];
    const blocked = priceCart(cart, (menuEntryId) => (menuEntryId === card.id ? card : undefined));
    expect(blocked.hasProblems).toBe(true);
    const problem = blocked.lines[0]?.problem;
    expect(problem).toEqual({ code: 'unavailable', menuEntryId: card.id, reason: 'Durant la quina' });
    expect(problem && lineProblemText(problem, card)).toBe('Ara no es ven: Durant la quina');
    const back = { ...card, availability: { kind: 'available' } as const };
    const fine = priceCart(cart, (menuEntryId) => (menuEntryId === back.id ? back : undefined));
    expect(fine.hasProblems).toBe(false);
    expect(fine.totalCents).toBe(variant.priceCents);
  });

  it("says «Queden N» for a limited entry, or for its only variant's stock item", () => {
    expect(entryLeft(pizza(4))).toBe(4);
    const redBull = {
      ...pizza(1),
      availability: { kind: 'available' as const },
      variants: [{ id: id('variant', 30), name: 'Red Bull', priceCents: cents(250), remaining: 2 }],
    };
    expect(entryLeft(redBull)).toBe(2);
    expect(entryLeft({ ...redBull, availability: { kind: 'limited', remaining: 1 } })).toBe(1);
    // Several variants: each says its own, in the sheet.
    expect(entryLeft(refresc(2))).toBeUndefined();
    expect(entryLeft(combinat())).toBeUndefined();
  });
});

describe('room for a pick in the cart', () => {
  it("is unlimited until few are left, then shares the count with the cart's other entries", () => {
    const drinks = new Map([refresc(3), combinatWithNestea(3)].map((entry) => [entry.id, entry]));
    const entryOf = (menuEntryId: MenuEntryId) => drinks.get(menuEntryId);
    const soda = refresc(3);
    const mix = combinatWithNestea(3);
    expect(stockRoom(soda, { variantId: cola, optionIds: [] }, [], entryOf)).toBe(Number.POSITIVE_INFINITY);
    expect(stockRoom(refresc(), { variantId: nesteaCan, optionIds: [] }, [], entryOf)).toBe(Number.POSITIVE_INFINITY);

    const cart = [line(soda, nesteaCan, [], 2)];
    // A Refresc · Nestea in the cart leaves one Nestea for a Combinat.
    expect(stockRoom(mix, { variantId: gin, optionIds: [nesteaMixer] }, cart, entryOf)).toBe(1);
    expect(stockRoom(mix, { variantId: gin, optionIds: [tonica] }, cart, entryOf)).toBe(Number.POSITIVE_INFINITY);
    // The line being changed doesn't count against itself.
    expect(stockRoom(soda, { variantId: nesteaCan, optionIds: [] }, cart, entryOf, cart[0]?.key)).toBe(3);
  });

  it('is none for a sold-out variant or option, even one sold out by hand', () => {
    expect(stockRoom(refresc(0), { variantId: nesteaCan, optionIds: [] }, [], () => undefined)).toBe(0);
    // The fixture's Red Bull is sold out by hand.
    expect(stockRoom(combinat(), { variantId: gin, optionIds: [id('option', 3)] }, [], () => undefined)).toBe(0);
  });

  it('counts a link that takes several units each', () => {
    const double = {
      ...refresc(),
      variants: [
        { id: nesteaCan, name: 'Dues Nestea', priceCents: cents(400), stockLink: { stockItemId: NESTEA, quantity: 2 } },
      ],
    };
    // «Queden 2» of 2 units each: 4 or 5 units. With 1 unit taken elsewhere, still 2 at most; with 2, 1.
    const shown = { ...double, variants: double.variants.map((variant) => ({ ...variant, remaining: 2 })) };
    const other = refresc();
    const pick = { variantId: nesteaCan, optionIds: [] };
    expect(stockRoom(shown, pick, [], () => undefined)).toBe(2);
    expect(stockRoom(shown, pick, [line(other, nesteaCan, [], 1)], () => other)).toBe(2);
    expect(stockRoom(shown, pick, [line(other, nesteaCan, [], 2)], () => other)).toBe(1);
  });

  it('stops adding past the shared count, in the sheet and in the cart', () => {
    const soda = refresc(2);
    const mix = combinatWithNestea(2);
    const drinks = new Map([soda, mix].map((entry) => [entry.id, entry]));
    const entryOf = (menuEntryId: MenuEntryId) => drinks.get(menuEntryId);
    const first = addToCart([], soda, { menuEntryId: soda.id, variantId: nesteaCan, optionIds: [] }, 1, entryOf);
    if (!first.ok) throw new Error('should fit');
    const pick = { menuEntryId: mix.id, variantId: gin, optionIds: [nesteaMixer] };
    expect(roomForPick(mix, pick, first.cart, entryOf)).toBe(1);
    expect(addToCart(first.cart, mix, pick, 2, entryOf)).toEqual({ ok: false, room: 1 });
    const both = addToCart(first.cart, mix, pick, 1, entryOf);
    if (!both.ok) throw new Error('should fit');
    const sodaKey = both.cart[0]?.key ?? '';
    expect(changeQuantity(both.cart, sodaKey, 1, soda, entryOf)).toEqual({ ok: false, room: 0 });
  });
});

describe('a sheet whose pick sells out while open', () => {
  it('unpicks the sold-out variant and options, and names them', () => {
    const picks = { [combinat().optionGroups[0]?.id ?? '']: [nesteaMixer] };
    const kept = withoutSoldOut(combinatWithNestea(0), { variantId: gin, picks });
    expect(kept.gone).toEqual(['Nestea']);
    expect(kept.variantId).toBe(gin);
    expect(Object.values(kept.picks).flat()).toEqual([]);

    const soda = withoutSoldOut(refresc(0), { variantId: nesteaCan, picks: {} });
    expect(soda).toMatchObject({ variantId: undefined, gone: ['Nestea'] });
  });

  it('keeps what is still on sale', () => {
    const picks = { [combinat().optionGroups[0]?.id ?? '']: [tonica] };
    const kept = withoutSoldOut(combinatWithNestea(0), { variantId: gin, picks });
    expect(kept).toEqual({ variantId: gin, picks, gone: [] });
  });

  it('lists the names for «Ja no queda …»', () => {
    expect(nameList(['Nestea'])).toBe('Nestea');
    expect(nameList(['Gin', 'Tònica'])).toBe('Gin ni Tònica');
    expect(nameList(['Gin', 'Tònica', 'Gel'])).toBe('Gin, Tònica ni Gel');
  });
});

describe('a cart line that sold out', () => {
  it('is flagged, naming the variant or option that went', () => {
    const soda = refresc(0);
    const mix = combinatWithNestea(0);
    const drinks = new Map([soda, mix].map((entry) => [entry.id, entry]));
    const priced = priceCart(
      [line(soda, nesteaCan, [], 1), line(mix, gin, [nesteaMixer], 1), line(soda, cola, [], 1)],
      (menuEntryId) => drinks.get(menuEntryId),
    );
    expect(priced.hasProblems).toBe(true);
    expect(priced.totalCents).toBe(200);
    const [can, mixer, fine] = priced.lines;
    expect(can?.problem).toMatchObject({ code: 'soldOut', variantId: nesteaCan });
    expect(mixer?.problem?.code).toBe('optionSoldOut');
    expect(fine?.problem).toBeUndefined();
    expect(can?.problem && lineProblemText(can.problem, soda)).toBe('Ja no queda Nestea');
    expect(mixer?.problem && lineProblemText(mixer.problem, mix)).toBe('Ja no queda Nestea');
  });

  it('keeps the plain words for an entry that sold out or a single variant', () => {
    const problem = { code: 'soldOut' as const, menuEntryId: id('menuEntry', 2), remaining: 0, requested: 1 };
    expect(lineProblemText(problem, pizza(0))).toBe("S'ha esgotat");
    expect(lineProblemText({ ...problem, variantId: id('variant', 3) }, pizza(0))).toBe("S'ha esgotat");
    expect(lineProblemText({ code: 'unavailable', menuEntryId: id('menuEntry', 2) }, undefined)).toBe('Ara no es ven');
    expect(
      lineProblemText(
        { code: 'optionSoldOut', menuEntryId: id('menuEntry', 1), optionId: id('option', 9) },
        combinat(),
      ),
    ).toBe("Una opció s'ha esgotat");
  });
});

it('finds the name of an entry, a variant or an option by its id', () => {
  const entries = [refresc(), combinatWithNestea()];
  expect(menuNameOf(entries, id('menuEntry', 5))).toBe('Refresc');
  expect(menuNameOf(entries, nesteaCan)).toBe('Nestea');
  expect(menuNameOf(entries, tonica)).toBe('Tònica');
  expect(menuNameOf(entries, id('option', 99))).toBeUndefined();
});
