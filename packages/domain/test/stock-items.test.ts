import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  adjustedCount,
  applyOrderCommand,
  cents,
  claimedQuantities,
  createOrder,
  hasPickOnSale,
  heldStock,
  type LineInput,
  type LineSnapshot,
  lineStockClaims,
  linkedStockItems,
  MAX_STOCK_COUNT,
  type MenuEntry,
  type Order,
  type OrderActor,
  type OrderEffect,
  priceOrder,
  reserveStockItems,
  restoreStockItems,
  type StockItem,
  type StockItemId,
  type StockItemLookup,
  type StockItemQuantity,
  stockItemTargets,
  stockLinkTargetIssue,
  sumStockItemQuantities,
  unitsLeft,
  vatRate,
  withoutStockAvailability,
  withStockAvailability,
  withStockItemLinks,
} from '../src/index.ts';
import { BAR, DRINKS, EVENT, id, LATER, MEMBER, NOW } from './fixtures.ts';

const NESTEA = id('stockItem');
const RED_BULL = id('stockItem');

/** Refresc: Coca-Cola (not linked), Nestea and Red Bull (each one can). */
function refresc(): MenuEntry {
  return {
    id: id('menuEntry'),
    productId: id('product'),
    categoryId: DRINKS,
    stationId: BAR,
    name: 'Refresc',
    alcohol: false,
    vatRate: vatRate(10),
    allowNotes: false,
    customerVisible: true,
    sortOrder: 1,
    availability: { kind: 'available' },
    variants: [
      { id: id('variant'), name: 'Coca-Cola', priceCents: cents(250) },
      { id: id('variant'), name: 'Nestea', priceCents: cents(250), stockLink: { stockItemId: NESTEA, quantity: 1 } },
      {
        id: id('variant'),
        name: 'Red Bull',
        priceCents: cents(350),
        stockLink: { stockItemId: RED_BULL, quantity: 1 },
      },
    ],
    optionGroups: [],
    combinations: [],
  };
}

/** Combinat: Ron or Gin, with one mixer: Coca-Cola, Nestea or Red Bull (+1 €). */
function combinat(): MenuEntry {
  return {
    id: id('menuEntry'),
    productId: id('product'),
    categoryId: DRINKS,
    stationId: BAR,
    name: 'Combinat',
    alcohol: true,
    vatRate: vatRate(10),
    allowNotes: false,
    customerVisible: true,
    sortOrder: 2,
    availability: { kind: 'available' },
    variants: [
      { id: id('variant'), name: 'Ron', priceCents: cents(700) },
      { id: id('variant'), name: 'Gin', priceCents: cents(700) },
    ],
    optionGroups: [
      {
        id: id('optionGroup'),
        name: 'Amb què?',
        min: 1,
        max: 1,
        options: [
          { id: id('option'), name: 'Coca-Cola', priceDeltaCents: cents(0), soldOut: false },
          {
            id: id('option'),
            name: 'Nestea',
            priceDeltaCents: cents(0),
            soldOut: false,
            stockLink: { stockItemId: NESTEA, quantity: 1 },
          },
          {
            id: id('option'),
            name: 'Red Bull',
            priceDeltaCents: cents(100),
            soldOut: false,
            stockLink: { stockItemId: RED_BULL, quantity: 1 },
          },
        ],
      },
    ],
    combinations: [],
  };
}

function at<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) throw new Error(`Nothing at ${String(index)}`);
  return value;
}

const REFRESC = refresc();
const COMBINAT = combinat();
const COCA = at(REFRESC.variants, 0);
const NESTEA_CAN = at(REFRESC.variants, 1);
const RED_BULL_CAN = at(REFRESC.variants, 2);
const RON = at(COMBINAT.variants, 0);
const MIXERS = at(COMBINAT.optionGroups, 0).options;
const WITH_COCA = at(MIXERS, 0);
const WITH_NESTEA = at(MIXERS, 1);
const WITH_RED_BULL = at(MIXERS, 2);

function items(...list: StockItem[]): StockItemLookup {
  const map = new Map(list.map((item) => [item.id, item]));
  return (stockItemId) => map.get(stockItemId);
}

function nestea(remaining?: number): StockItem {
  return { id: NESTEA, name: 'Nestea', ...(remaining === undefined ? {} : { remaining, initial: remaining }) };
}

function redBull(remaining?: number): StockItem {
  return { id: RED_BULL, name: 'Red Bull', ...(remaining === undefined ? {} : { remaining }) };
}

function refrescLine(variantId = NESTEA_CAN.id, quantity = 1): LineInput {
  return { kind: 'menuEntry', menuEntryId: REFRESC.id, variantId, optionIds: [], quantity };
}

function combinatLine(optionId = WITH_NESTEA.id, quantity = 1): LineInput {
  return { kind: 'menuEntry', menuEntryId: COMBINAT.id, variantId: RON.id, optionIds: [optionId], quantity };
}

const menu = (menuEntryId: string): MenuEntry | undefined =>
  [REFRESC, COMBINAT].find((entry) => entry.id === menuEntryId);

function price(lines: readonly LineInput[], itemOf: StockItemLookup) {
  return priceOrder(menu, lines, { channel: 'member', defaultVatRate: vatRate(10), stockItemOf: itemOf });
}

describe('lineStockClaims', () => {
  it('claims the variant’s link and each picked option’s link, for every unit', () => {
    expect(lineStockClaims(REFRESC, NESTEA_CAN.id, [], 2)).toEqual([
      {
        menuEntryId: REFRESC.id,
        source: { kind: 'variant', variantId: NESTEA_CAN.id },
        link: { stockItemId: NESTEA, quantity: 1 },
        units: 2,
      },
    ]);
    expect(lineStockClaims(COMBINAT, RON.id, [WITH_RED_BULL.id], 3)).toEqual([
      {
        menuEntryId: COMBINAT.id,
        source: { kind: 'option', optionId: WITH_RED_BULL.id },
        link: { stockItemId: RED_BULL, quantity: 1 },
        units: 3,
      },
    ]);
    expect(lineStockClaims(COMBINAT, RON.id, [WITH_COCA.id], 1)).toEqual([]);
    expect(lineStockClaims(REFRESC, COCA.id, [], 1)).toEqual([]);
  });
});

describe('reserveStockItems', () => {
  it('takes from one count whether the can is sold as a Refresc or in a Combinat', () => {
    const claims = [
      ...lineStockClaims(REFRESC, NESTEA_CAN.id, [], 2),
      ...lineStockClaims(COMBINAT, RON.id, [WITH_NESTEA.id], 1),
    ];
    expect(reserveStockItems(items(nestea(25)), claims)).toEqual({
      ok: true,
      value: [{ stockItemId: NESTEA, before: 25, after: 22, notifications: [] }],
    });
  });

  it('refuses the variant that doesn’t fit with soldOut, saying how many are left', () => {
    expect(reserveStockItems(items(nestea(1)), lineStockClaims(REFRESC, NESTEA_CAN.id, [], 2))).toEqual({
      ok: false,
      error: {
        code: 'soldOut',
        menuEntryId: REFRESC.id,
        variantId: NESTEA_CAN.id,
        stockItemId: NESTEA,
        remaining: 1,
        requested: 2,
      },
    });
  });

  it('refuses the option that doesn’t fit with optionSoldOut, after earlier lines took their share', () => {
    const claims = [
      ...lineStockClaims(REFRESC, NESTEA_CAN.id, [], 1),
      ...lineStockClaims(COMBINAT, RON.id, [WITH_NESTEA.id], 1),
    ];
    expect(reserveStockItems(items(nestea(1)), claims)).toEqual({
      ok: false,
      error: {
        code: 'optionSoldOut',
        menuEntryId: COMBINAT.id,
        optionId: WITH_NESTEA.id,
        stockItemId: NESTEA,
        remaining: 0,
        requested: 1,
      },
    });
  });

  it('counts a quantity per unit, and says how many units fit', () => {
    const doubled = { ...REFRESC, variants: [{ ...NESTEA_CAN, stockLink: { stockItemId: NESTEA, quantity: 2 } }] };
    expect(reserveStockItems(items(nestea(5)), lineStockClaims(doubled, NESTEA_CAN.id, [], 2))).toMatchObject({
      ok: true,
      value: [{ before: 5, after: 1 }],
    });
    expect(reserveStockItems(items(nestea(5)), lineStockClaims(doubled, NESTEA_CAN.id, [], 3))).toMatchObject({
      ok: false,
      error: { code: 'soldOut', remaining: 2, requested: 3 },
    });
  });

  it('limits nothing with an item that has no count, or none at all', () => {
    const claims = lineStockClaims(REFRESC, NESTEA_CAN.id, [], 99);
    expect(reserveStockItems(items(nestea()), claims)).toEqual({ ok: true, value: [] });
    expect(reserveStockItems(items(), claims)).toEqual({ ok: true, value: [] });
  });

  it('tells managers at 5 left and when it runs out', () => {
    const one = (left: number, units: number) =>
      reserveStockItems(items(nestea(left)), lineStockClaims(REFRESC, NESTEA_CAN.id, [], units));
    expect(one(6, 1)).toMatchObject({ value: [{ notifications: ['lowStock'] }] });
    expect(one(5, 1)).toMatchObject({ value: [{ notifications: [] }] });
    expect(one(2, 2)).toMatchObject({ value: [{ notifications: ['soldOut'] }] });
  });
});

describe('restoreStockItems', () => {
  it('gives back to counted items, one change per item', () => {
    const back = restoreStockItems(items(nestea(3), redBull()), [
      { stockItemId: NESTEA, quantity: 1 },
      { stockItemId: RED_BULL, quantity: 4 },
      { stockItemId: NESTEA, quantity: 2 },
    ]);
    expect(back).toEqual([{ stockItemId: NESTEA, before: 3, after: 6, notifications: [] }]);
  });

  it('adds nothing for nothing', () => {
    expect(restoreStockItems(items(nestea(3)), [{ stockItemId: NESTEA, quantity: 0 }])).toEqual([]);
  });
});

describe('counts set by hand', () => {
  it('never go below 0 or above the maximum', () => {
    expect(adjustedCount(3, -5)).toBe(0);
    expect(adjustedCount(3, 2)).toBe(5);
    expect(adjustedCount(MAX_STOCK_COUNT, 1)).toBe(MAX_STOCK_COUNT);
  });

  it('add up per item', () => {
    expect(
      sumStockItemQuantities([
        { stockItemId: NESTEA, quantity: 1 },
        { stockItemId: RED_BULL, quantity: 2 },
        { stockItemId: NESTEA, quantity: 3 },
      ]),
    ).toEqual([
      { stockItemId: NESTEA, quantity: 4 },
      { stockItemId: RED_BULL, quantity: 2 },
    ]);
  });
});

describe('withStockAvailability', () => {
  it('sells out the variant and the option linked to an item that ran out', () => {
    const itemOf = items(nestea(0), redBull(40));
    const shownRefresc = withStockAvailability(REFRESC, itemOf);
    expect(shownRefresc.variants.map((variant) => [variant.name, variant.soldOut, variant.remaining])).toEqual([
      ['Coca-Cola', undefined, undefined],
      ['Nestea', true, 0],
      ['Red Bull', false, undefined],
    ]);
    const shownCombinat = withStockAvailability(COMBINAT, itemOf);
    expect(
      at(shownCombinat.optionGroups, 0).options.map((option) => [option.name, option.soldOut, option.soldOutCause]),
    ).toEqual([
      ['Coca-Cola', false, undefined],
      ['Nestea', true, 'stock'],
      ['Red Bull', false, undefined],
    ]);
  });

  it('shows how many are left once few are', () => {
    const shown = withStockAvailability(COMBINAT, items(nestea(5), redBull(6)));
    expect(at(shown.optionGroups, 0).options.map((option) => option.remaining)).toEqual([undefined, 5, undefined]);
    expect(unitsLeft(WITH_RED_BULL.stockLink, items(redBull(6)))).toBe(6);
  });

  it('keeps an option sold out by hand, whatever its stock', () => {
    const manual = {
      ...COMBINAT,
      optionGroups: [{ ...at(COMBINAT.optionGroups, 0), options: [{ ...WITH_NESTEA, soldOut: true }] }],
    };
    const shown = withStockAvailability(manual, items(nestea(10)));
    expect(at(at(shown.optionGroups, 0).options, 0)).toMatchObject({ soldOut: true, soldOutCause: 'manual' });
    expect(withoutStockAvailability(shown)).toEqual(manual);
  });

  it('is undone by withoutStockAvailability, and can be worked out again', () => {
    const shown = withStockAvailability(COMBINAT, items(nestea(0)));
    expect(withoutStockAvailability(shown)).toEqual(COMBINAT);
    expect(withStockAvailability(shown, items(nestea(20)))).toEqual(withStockAvailability(COMBINAT, items(nestea(20))));
  });

  it('lists the items an entry is linked to', () => {
    expect([...linkedStockItems(COMBINAT)]).toEqual([NESTEA, RED_BULL]);
  });
});

describe('a stock item’s links, set from «Estoc»', () => {
  const FANTA = id('stockItem');
  const nesteaTargets = [
    { kind: 'variant', menuEntryId: REFRESC.id, variantId: NESTEA_CAN.id },
    { kind: 'option', menuEntryId: COMBINAT.id, optionId: WITH_NESTEA.id, quantity: 1 },
  ] as const;

  it('lists what takes from an item, with its quantity', () => {
    expect(stockItemTargets([REFRESC, COMBINAT], NESTEA)).toEqual([
      { kind: 'variant', menuEntryId: REFRESC.id, variantId: NESTEA_CAN.id, quantity: 1 },
      { kind: 'option', menuEntryId: COMBINAT.id, optionId: WITH_NESTEA.id, quantity: 1 },
    ]);
    expect(stockItemTargets([REFRESC, COMBINAT], FANTA)).toEqual([]);
  });

  it('links a new item to a variant and an option together, 1 each unless said', () => {
    const changed = withStockItemLinks([REFRESC, COMBINAT], FANTA, [
      { kind: 'variant', menuEntryId: REFRESC.id, variantId: COCA.id, quantity: 2 },
      { kind: 'option', menuEntryId: COMBINAT.id, optionId: WITH_COCA.id },
    ]);
    expect(changed.map((entry) => entry.id)).toEqual([REFRESC.id, COMBINAT.id]);
    expect(at(at(changed, 0).variants, 0).stockLink).toEqual({ stockItemId: FANTA, quantity: 2 });
    expect(at(at(at(changed, 1).optionGroups, 0).options, 0).stockLink).toEqual({ stockItemId: FANTA, quantity: 1 });
    // The rest keep theirs.
    expect(at(at(changed, 0).variants, 1).stockLink).toEqual(NESTEA_CAN.stockLink);
  });

  it('moves a variant from the item it took from', () => {
    const [moved, ...rest] = withStockItemLinks([REFRESC, COMBINAT], FANTA, [
      { kind: 'variant', menuEntryId: REFRESC.id, variantId: NESTEA_CAN.id },
    ]);
    expect(rest).toEqual([]);
    expect(moved?.variants.map((variant) => variant.stockLink?.stockItemId)).toEqual([undefined, FANTA, RED_BULL]);
  });

  it('unlinks what took from the item and isn’t listed any more', () => {
    const [combinat, ...rest] = withStockItemLinks([REFRESC, COMBINAT], NESTEA, [at(nesteaTargets, 0)]);
    expect(rest).toEqual([]);
    expect(combinat?.id).toBe(COMBINAT.id);
    expect(at(at(combinat?.optionGroups ?? [], 0).options, 1)).not.toHaveProperty('stockLink');
    expect(withStockItemLinks([REFRESC, COMBINAT], NESTEA, [])).toHaveLength(2);
  });

  it('changes nothing when the links are already so, and leaves the entries untouched', () => {
    expect(withStockItemLinks([REFRESC, COMBINAT], NESTEA, nesteaTargets)).toEqual([]);
    const [refresc] = withStockItemLinks([REFRESC, COMBINAT], NESTEA, [
      { ...at(nesteaTargets, 0), quantity: 2 },
      at(nesteaTargets, 1),
    ]);
    expect(refresc?.variants[1]?.stockLink).toEqual({ stockItemId: NESTEA, quantity: 2 });
    expect(refresc?.variants[0]).toBe(COCA);
    expect(REFRESC.variants[1]?.stockLink).toEqual({ stockItemId: NESTEA, quantity: 1 });
  });

  it('links only within the entry a target names', () => {
    const wrongEntry = { kind: 'variant', menuEntryId: COMBINAT.id, variantId: COCA.id } as const;
    expect(withStockItemLinks([REFRESC, COMBINAT], FANTA, [wrongEntry])).toEqual([]);
  });

  it('says which target names something the menu hasn’t got', () => {
    const entryOf = (menuEntryId: string) => [REFRESC, COMBINAT].find((entry) => entry.id === menuEntryId);
    expect(stockLinkTargetIssue(entryOf, nesteaTargets)).toBeUndefined();
    const elsewhere = id('menuEntry');
    expect(
      stockLinkTargetIssue(entryOf, [
        ...nesteaTargets,
        { kind: 'variant', menuEntryId: elsewhere, variantId: COCA.id },
      ]),
    ).toEqual({ index: 2, issue: 'unknownEntry', menuEntryId: elsewhere });
    expect(stockLinkTargetIssue(entryOf, [{ kind: 'variant', menuEntryId: COMBINAT.id, variantId: COCA.id }])).toEqual({
      index: 0,
      issue: 'unknownVariant',
      menuEntryId: COMBINAT.id,
    });
    expect(
      stockLinkTargetIssue(entryOf, [{ kind: 'option', menuEntryId: REFRESC.id, optionId: WITH_NESTEA.id }]),
    ).toEqual({ index: 0, issue: 'unknownOption', menuEntryId: REFRESC.id });
  });
});

describe('hasPickOnSale', () => {
  it('is false once every variant, or every option of a required group, is sold out', () => {
    expect(hasPickOnSale(withStockAvailability(COMBINAT, items(nestea(0), redBull(0))))).toBe(true);
    const onlyNestea = { ...REFRESC, variants: [NESTEA_CAN] };
    expect(hasPickOnSale(withStockAvailability(onlyNestea, items(nestea(0))))).toBe(false);
    const linkedMixers = {
      ...COMBINAT,
      optionGroups: [{ ...at(COMBINAT.optionGroups, 0), options: [WITH_NESTEA, WITH_RED_BULL] }],
    };
    expect(hasPickOnSale(withStockAvailability(linkedMixers, items(nestea(0), redBull(0))))).toBe(false);
    expect(hasPickOnSale(withStockAvailability(linkedMixers, items(nestea(0), redBull(1))))).toBe(true);
  });
});

describe('priceOrder with stock items', () => {
  it('takes the shared count and keeps on each line what it took', () => {
    const priced = price([refrescLine(), combinatLine(), combinatLine(WITH_COCA.id)], items(nestea(25)));
    expect(priced.ok && priced.value.stockItems).toEqual([
      { stockItemId: NESTEA, before: 25, after: 23, notifications: [] },
    ]);
    expect(priced.ok && priced.value.lines.map((line) => (line.kind === 'menuEntry' ? line.stockItems : []))).toEqual([
      [{ stockItemId: NESTEA, quantity: 1 }],
      [{ stockItemId: NESTEA, quantity: 1 }],
      undefined,
    ]);
  });

  it('refuses the last Nestea twice in one order', () => {
    expect(price([refrescLine(), combinatLine()], items(nestea(1)))).toMatchObject({
      ok: false,
      error: { code: 'optionSoldOut', optionId: WITH_NESTEA.id, stockItemId: NESTEA, remaining: 0, requested: 1 },
    });
  });

  it('keeps nothing on the line for an item that isn’t counted', () => {
    const priced = price([refrescLine(RED_BULL_CAN.id, 3)], items(redBull()));
    expect(priced.ok && priced.value.stockItems).toEqual([]);
    expect(priced.ok && priced.value.lines[0]).not.toHaveProperty('stockItems');
  });

  it('refuses a variant a shown entry says is sold out, in priceMenuEntryLine', () => {
    const shown = withStockAvailability(REFRESC, items(nestea(0)));
    const result = priceOrder((entryId) => (entryId === shown.id ? shown : undefined), [refrescLine()], {
      channel: 'customer',
      defaultVatRate: vatRate(10),
    });
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'soldOut',
        menuEntryId: REFRESC.id,
        variantId: NESTEA_CAN.id,
        stockItemId: NESTEA,
        remaining: 0,
        requested: 1,
      },
    });
  });
});

// The order machine gives back what the lines took ------------------------------------------------------------------

const member: OrderActor = { kind: 'member', memberId: MEMBER, managerAuthority: true };

function orderFrom(lines: readonly LineSnapshot[]): Order {
  const created = createOrder({
    id: id('order'),
    eventId: EVENT,
    channel: 'member',
    handover: { kind: 'pickup' },
    lines: lines.map((snapshot) => ({ ...snapshot, id: id('line') })),
    now: NOW,
  });
  if (!created.ok) throw new Error(JSON.stringify(created.error));
  return created.value.order;
}

function place(lines: readonly LineInput[], itemOf: StockItemLookup): Order | undefined {
  const priced = price(lines, itemOf);
  return priced.ok ? orderFrom(priced.value.lines) : undefined;
}

/** The stock items a command's effects give back. */
function restoredItems(effects: readonly OrderEffect[]): StockItemQuantity[] {
  return effects.flatMap((effect) =>
    effect.kind === 'restoreStock' ? effect.items.flatMap((item) => item.stockItems ?? []) : [],
  );
}

describe('the order machine', () => {
  it('gives back every line’s stock items when the order is cancelled', () => {
    const order = place([refrescLine(), combinatLine(WITH_RED_BULL.id, 2)], items(nestea(10), redBull(10)));
    if (order === undefined) throw new Error('Not placed');
    expect(heldStock(order.lines)).toEqual([
      { menuEntryId: REFRESC.id, quantity: 1, stockItems: [{ stockItemId: NESTEA, quantity: 1 }] },
      { menuEntryId: COMBINAT.id, quantity: 2, stockItems: [{ stockItemId: RED_BULL, quantity: 2 }] },
    ]);
    const cancelled = applyOrderCommand(
      order,
      { kind: 'cancel' },
      { now: LATER, payments: [], refunds: [], actor: member },
    );
    expect(cancelled.ok && restoredItems(cancelled.value.effects)).toEqual([
      { stockItemId: NESTEA, quantity: 1 },
      { stockItemId: RED_BULL, quantity: 2 },
    ]);
  });

  it('gives back a removed line’s stock items', () => {
    const order = place([refrescLine(), combinatLine()], items(nestea(10)));
    if (order === undefined) throw new Error('Not placed');
    const combinatOrderLine = at(order.lines, 1);
    const removed = applyOrderCommand(
      order,
      { kind: 'removeLine', lineId: combinatOrderLine.id, reason: 'other' },
      { now: LATER, payments: [], refunds: [], actor: member },
    );
    expect(removed.ok && restoredItems(removed.value.effects)).toEqual([{ stockItemId: NESTEA, quantity: 1 }]);
  });
});

// Properties --------------------------------------------------------------------------------------------------------

type Step =
  | { readonly kind: 'order'; readonly lines: readonly LineInput[] }
  | { readonly kind: 'cancel'; readonly pick: number }
  | { readonly kind: 'removeLine'; readonly pick: number; readonly line: number }
  | { readonly kind: 'count'; readonly delta: number };

const lineArb: fc.Arbitrary<LineInput> = fc.oneof(
  fc
    .record({
      variant: fc.constantFrom(COCA.id, NESTEA_CAN.id, RED_BULL_CAN.id),
      quantity: fc.integer({ min: 1, max: 4 }),
    })
    .map(({ variant, quantity }) => refrescLine(variant, quantity)),
  fc
    .record({
      option: fc.constantFrom(WITH_COCA.id, WITH_NESTEA.id, WITH_RED_BULL.id),
      quantity: fc.integer({ min: 1, max: 4 }),
    })
    .map(({ option, quantity }) => combinatLine(option, quantity)),
);

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.array(lineArb, { minLength: 1, maxLength: 4 }).map((lines) => ({ kind: 'order' as const, lines })),
  },
  { weight: 2, arbitrary: fc.nat().map((pick) => ({ kind: 'cancel' as const, pick })) },
  {
    weight: 2,
    arbitrary: fc.record({ pick: fc.nat(), line: fc.nat() }).map((step) => ({ kind: 'removeLine' as const, ...step })),
  },
  { weight: 1, arbitrary: fc.integer({ min: -3, max: 3 }).map((delta) => ({ kind: 'count' as const, delta })) },
);

/** Runs the steps one at a time, as the event's Durable Object does, keeping the counts the API would store. */
function simulate(start: Iterable<readonly [StockItemId, number]>, steps: readonly Step[]) {
  const counts = new Map<StockItemId, number>(start);
  const itemOf: StockItemLookup = (stockItemId) => {
    const remaining = counts.get(stockItemId);
    return remaining === undefined ? undefined : { id: stockItemId, name: stockItemId, remaining };
  };
  const apply = (changes: readonly { readonly stockItemId: StockItemId; readonly after: number }[]) => {
    for (const change of changes) counts.set(change.stockItemId, change.after);
  };
  let open: Order[] = [];
  let added = 0;
  const sold = new Map<StockItemId, number>();
  for (const step of steps) {
    if (step.kind === 'order') {
      const priced = price(step.lines, itemOf);
      if (!priced.ok) continue;
      apply(priced.value.stockItems);
      for (const change of priced.value.stockItems) {
        sold.set(change.stockItemId, (sold.get(change.stockItemId) ?? 0) + change.before - change.after);
      }
      open.push(orderFrom(priced.value.lines));
    } else if (step.kind === 'count') {
      const remaining = counts.get(NESTEA) ?? 0;
      const after = adjustedCount(remaining, step.delta);
      added += after - remaining;
      counts.set(NESTEA, after);
    } else if (open.length > 0) {
      const index = step.pick % open.length;
      const order = at(open, index);
      const command =
        step.kind === 'cancel'
          ? ({ kind: 'cancel' } as const)
          : ({
              kind: 'removeLine',
              lineId: at(order.lines, step.line % order.lines.length).id,
              reason: 'other',
            } as const);
      const result = applyOrderCommand(order, command, { now: LATER, payments: [], refunds: [], actor: member });
      if (!result.ok) continue;
      apply(restoreStockItems(itemOf, restoredItems(result.value.effects)));
      const next = result.value.order;
      open =
        next.status === 'cancelled' ? open.filter((_, i) => i !== index) : open.map((o, i) => (i === index ? next : o));
    }
    for (const remaining of counts.values()) expect(remaining).toBeGreaterThanOrEqual(0);
  }
  const held = sumStockItemQuantities(
    open.flatMap((order) => heldStock(order.lines).flatMap((item) => item.stockItems ?? [])),
  );
  return { counts, held, added, sold };
}

describe('stock items, as properties', () => {
  it('never sell more than the count, and every unit is either left or held by an open order', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        fc.array(stepArb, { maxLength: 60 }),
        (nesteaCount, redBullCount, steps) => {
          const { counts, held, added } = simulate(
            [
              [NESTEA, nesteaCount],
              [RED_BULL, redBullCount],
            ],
            steps,
          );
          const heldOf = (stockItemId: StockItemId) =>
            held.find((item) => item.stockItemId === stockItemId)?.quantity ?? 0;
          expect((counts.get(NESTEA) ?? 0) + heldOf(NESTEA)).toBe(nesteaCount + added);
          expect((counts.get(RED_BULL) ?? 0) + heldOf(RED_BULL)).toBe(redBullCount);
        },
      ),
    );
  });

  it('give the last cans to exactly as many orders as they cover, however the orders race', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5 }),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 12 }),
        (left, viaRefresc) => {
          const steps: Step[] = viaRefresc.map((refrescToo) => ({
            kind: 'order',
            lines: [refrescToo ? refrescLine() : combinatLine()],
          }));
          const { counts, sold } = simulate([[NESTEA, left]], steps);
          expect(sold.get(NESTEA) ?? 0).toBe(Math.min(left, viaRefresc.length));
          expect(counts.get(NESTEA)).toBe(Math.max(0, left - viaRefresc.length));
        },
      ),
    );
  });

  it('restore exactly what was taken, so cancelling everything puts the count back', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 30 }),
        fc.array(fc.array(lineArb, { minLength: 1, maxLength: 3 })),
        (count, orders) => {
          const placed: Step[] = orders.map((lines) => ({ kind: 'order', lines }));
          const cancels: Step[] = orders.map(() => ({ kind: 'cancel', pick: 0 }));
          const { counts, held } = simulate(
            [
              [NESTEA, count],
              [RED_BULL, count],
            ],
            [...placed, ...cancels],
          );
          expect(held).toEqual([]);
          expect(counts.get(NESTEA)).toBe(count);
          expect(counts.get(RED_BULL)).toBe(count);
          expect(claimedQuantities(() => undefined, [])).toEqual([]);
        },
      ),
    );
  });
});
