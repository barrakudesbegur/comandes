import { describe, expect, it } from 'vitest';

import { Problem, problemType } from '@comandes/contract';
import { DEFAULT_VAT_RATE, withStockAvailability, type MenuEntry } from '@comandes/domain';

import type { Menu, StockItem } from '../src/api/types.ts';
import { menuLineKey, priceCart, type CartLine } from '../src/features/selling/cart/cart.ts';
import { fakeMenu, fakeStockItems } from '../src/features/selling/fake/fake-menu.ts';
import { FakeRoom } from '../src/features/selling/fake/fake-orders.ts';
import { entryCard } from '../src/features/selling/menu/menu-view.ts';
import { checkPick, initialPick, setQuantity } from '../src/features/selling/menu/product-pick.ts';
import { pickShortage, soldOutMessage } from '../src/features/selling/menu/stock.ts';

/** The fake menu as the API shows it with these counts: Coca-Cola (Refresc and Combinat) and Nestea (Refresc). */
function shown(counts: { readonly cocaCola?: number; readonly nestea?: number } = {}): {
  readonly menu: Menu;
  readonly items: StockItem[];
} {
  const items = fakeStockItems().map((item) => {
    const remaining = item.name === 'Coca-Cola' ? counts.cocaCola : counts.nestea;
    return remaining === undefined ? item : { ...item, remaining };
  });
  const menu = fakeMenu();
  const itemOf = (id: string) => items.find((item) => item.id === id);
  return { menu: { ...menu, entries: menu.entries.map((entry) => withStockAvailability(entry, itemOf)) }, items };
}

function entry(menu: Menu, name: string): MenuEntry {
  const found = menu.entries.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`No ${name}`);
  return found;
}

function variant(of: MenuEntry, name: string) {
  const found = of.variants.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`No ${name}`);
  return found;
}

function option(of: MenuEntry, name: string) {
  const found = of.optionGroups.flatMap((group) => group.options).find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`No ${name}`);
  return found;
}

function menuLine(of: MenuEntry, variantName: string, optionNames: readonly string[], quantity: number): CartLine {
  const variantId = variant(of, variantName).id;
  const optionIds = optionNames.map((name) => option(of, name).id);
  return {
    kind: 'menuEntry',
    key: menuLineKey({ menuEntryId: of.id, variantId, optionIds, note: '' }),
    menuEntryId: of.id,
    variantId,
    optionIds,
    quantity,
    lineName: { one: of.name, other: of.name },
    detail: '',
    unitCents: variant(of, variantName).priceCents,
    alcohol: of.alcohol,
  };
}

describe('shared stock in selling', () => {
  it('shows «Queden N» on a variant with 5 or fewer left, and sells it out at 0', () => {
    const { menu } = shown({ nestea: 3 });
    expect(variant(entry(menu, 'Refresc'), 'Nestea')).toMatchObject({ soldOut: false, remaining: 3 });
    const out = shown({ nestea: 0 }).menu;
    expect(variant(entry(out, 'Refresc'), 'Nestea')).toMatchObject({ soldOut: true, remaining: 0 });
  });

  it('starts the sheet on a variant on sale', () => {
    const refresc = entry(shown({ cocaCola: 0 }).menu, 'Refresc');
    expect(initialPick(refresc).variantId).toBe(variant(refresc, 'Coca-Cola Zero').id);
  });

  it('says what runs short in a pick: «Ja no queda Nestea», «Només en queden 3: Nestea»', () => {
    const refresc = entry(shown({ nestea: 3 }).menu, 'Refresc');
    const nestea = { ...initialPick(refresc), variantId: variant(refresc, 'Nestea').id };
    expect(pickShortage(refresc, nestea)).toBeUndefined();
    expect(pickShortage(refresc, setQuantity(nestea, 4))).toStrictEqual({ name: 'Nestea', remaining: 3 });
    const check = checkPick(refresc, setQuantity(nestea, 4), DEFAULT_VAT_RATE);
    expect(check.ok ? undefined : check.message).toBe('Només en queden 3: Nestea');
    const gone = entry(shown({ nestea: 0 }).menu, 'Refresc');
    const none = checkPick(gone, { ...nestea, variantId: variant(gone, 'Nestea').id }, DEFAULT_VAT_RATE);
    expect(none.ok ? undefined : none.message).toBe('Ja no queda Nestea');
  });

  it('shows a card as sold out when no whole pick is left, like a sold-out entry', () => {
    const { menu } = shown();
    const combinat = entry(menu, 'Combinat');
    const allOut: MenuEntry = {
      ...combinat,
      optionGroups: combinat.optionGroups.map((group) => ({
        ...group,
        options: group.options.map((candidate) => ({ ...candidate, soldOut: true })),
      })),
    };
    expect(entryCard(combinat, menu.categories).state).toBe('onSale');
    expect(entryCard(allOut, menu.categories)).toMatchObject({ state: 'soldOut', tone: 'off' });
  });

  it('counts lines that share an item against one count in the cart', () => {
    const { menu, items } = shown({ cocaCola: 3 });
    const byId = new Map(menu.entries.map((candidate) => [candidate.id, candidate]));
    const context = {
      entryOf: (id: MenuEntry['id']) => byId.get(id),
      defaultVatRate: DEFAULT_VAT_RATE,
      stockItemOf: (id: string) => items.find((item) => item.id === id),
    };
    const refresc = menuLine(entry(menu, 'Refresc'), 'Coca-Cola', [], 2);
    const combinat = menuLine(entry(menu, 'Combinat'), 'Rom', ['Coca-Cola'], 2);
    const priced = priceCart([refresc, combinat], context);
    expect(priced.lines.map((line) => line.issue)).toStrictEqual([undefined, { kind: 'tooMany', remaining: 1 }]);
    expect(priced.ok).toBe(false);
    expect(priceCart([refresc, { ...combinat, quantity: 1 }], context).ok).toBe(true);
  });

  it('names what ran out when the API refuses an order', () => {
    const { menu } = shown();
    const refresc = entry(menu, 'Refresc');
    const combinat = entry(menu, 'Combinat');
    const entryOf = (id: string) => menu.entries.find((candidate) => candidate.id === id);
    const variantOut = Problem.parse({
      type: problemType('soldOut'),
      title: 'Sold out',
      status: 409,
      code: 'soldOut',
      menuEntryId: refresc.id,
      variantId: variant(refresc, 'Nestea').id,
      remaining: 0,
      requested: 1,
    });
    const optionOut = Problem.parse({
      type: problemType('optionSoldOut'),
      title: 'An option is sold out',
      status: 409,
      code: 'optionSoldOut',
      menuEntryId: combinat.id,
      optionId: option(combinat, 'Coca-Cola').id,
      remaining: 2,
    });
    expect(soldOutMessage(variantOut, entryOf)).toBe('Ja no queda Nestea');
    expect(soldOutMessage(optionOut, entryOf)).toBe('Només en queden 2: Coca-Cola');
    expect(soldOutMessage(undefined, entryOf)).toBeUndefined();
  });

  it('takes from the shared count when the fake sells, and refuses once it ran out', () => {
    const room = new FakeRoom();
    const refresc = entry(room.menu, 'Refresc');
    const nestea = variant(refresc, 'Nestea');
    const order = (quantity: number) =>
      room.createOrder({
        lines: [{ kind: 'menuEntry', menuEntryId: refresc.id, variantId: nestea.id, optionIds: [], quantity }],
        handover: { kind: 'pickup' },
      });
    expect(order(2).status).toBe(201);
    expect(room.stockItems.find((item) => item.name === 'Nestea')?.remaining).toBe(1);
    expect(variant(entry(room.menu, 'Refresc'), 'Nestea')).toMatchObject({ remaining: 1 });
    expect(() => order(2)).toThrow('soldOut');
  });
});
