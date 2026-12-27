import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { exampleId } from '@comandes/contract';
import { cents, MAX_STOCK_COUNT, vatRate, type StockItemId } from '@comandes/domain';

import { keys } from '../src/api/keys.ts';
import { applyLiveMessage, applySnapshotParts, mergeStockItem } from '../src/api/live-apply.ts';
import { strictSocketMessage } from '../src/api/strict.ts';
import type { MenuEntry, StockItem } from '../src/api/types.ts';
import { applyEntryPatch, manualSoldOutOptionIds } from '../src/features/manage/menu/model.ts';
import {
  allLinkables,
  currentPicks,
  linkableCount,
  linkableProducts,
  linkedPicks,
  nameFromPicks,
  newStockItem,
  parseCount,
  putStockItem,
  samePicks,
  searchLinkables,
  shownCount,
  stockSticker,
  stockUses,
  TapBurst,
  targetsOf,
  withAdjustedCount,
  withCount,
  withLinksOnEntries,
  withStockItemIdReplaced,
  withStockOnEntries,
} from '../src/features/manage/stock/model.ts';
import { fakeMenu } from '../src/features/selling/fake/fake-menu.ts';

const eventId = exampleId('event');
const at = '2026-12-27T21:30:00.000Z';
const nesteaId = exampleId('stockItem', 1);
const cocaColaId = exampleId('stockItem', 2);

function item(id: StockItemId, name: string, remaining: number | undefined, version = 3): StockItem {
  return {
    id,
    name,
    ...(remaining === undefined ? {} : { remaining, initial: 24 }),
    version,
    updatedAt: at,
  };
}

/** Refresc (Coca-Cola, Nestea) and Combinat (Gin; «Amb què?»: Tònica, Nestea), the Nestea one count for both. */
function menu(): MenuEntry[] {
  const link = { stockLink: { stockItemId: nesteaId, quantity: 1 } };
  return [
    {
      id: exampleId('menuEntry', 2),
      productId: exampleId('product', 2),
      categoryId: exampleId('category'),
      stationId: exampleId('station'),
      name: 'Combinat',
      alcohol: true,
      vatRate: vatRate(10),
      allowNotes: false,
      customerVisible: true,
      sortOrder: 2,
      availability: { kind: 'available' },
      variants: [{ id: exampleId('variant', 3), name: 'Gin', priceCents: cents(500) }],
      optionGroups: [
        {
          id: exampleId('optionGroup', 1),
          name: 'Amb què?',
          min: 1,
          max: 1,
          options: [
            { id: exampleId('option', 1), name: 'Tònica', priceDeltaCents: cents(0), soldOut: true },
            { id: exampleId('option', 2), name: 'Nestea', priceDeltaCents: cents(0), soldOut: false, ...link },
          ],
        },
      ],
      combinations: [],
      updatedAt: at,
    },
    {
      id: exampleId('menuEntry', 1),
      productId: exampleId('product', 1),
      categoryId: exampleId('category'),
      stationId: exampleId('station'),
      name: 'Refresc',
      alcohol: false,
      vatRate: vatRate(10),
      allowNotes: false,
      customerVisible: true,
      sortOrder: 1,
      availability: { kind: 'available' },
      variants: [
        { id: exampleId('variant', 1), name: 'Coca-Cola', priceCents: cents(200) },
        { id: exampleId('variant', 2), name: 'Nestea', priceCents: cents(200), ...link },
      ],
      optionGroups: [],
      combinations: [],
      updatedAt: at,
    },
  ];
}

describe('«Estoc»: where an item is sold', () => {
  it('lists the variants and options linked to each item, in the menu’s order', () => {
    const uses = stockUses(menu());
    expect(uses.get(nesteaId)?.map((use) => [use.label, use.kind])).toStrictEqual([
      ['Refresc · Nestea', 'variant'],
      ['Combinat · Nestea', 'option'],
    ]);
    expect(uses.get(cocaColaId)).toBeUndefined();
  });

  it('shows the drawing of what’s called like the item, else the first one drawn', () => {
    const fanta = { url: 'https://example.test/fanta.svg' };
    const nestea = { url: 'https://example.test/nestea.svg' };
    const uses = [
      {
        entryId: exampleId('menuEntry', 1),
        label: 'Refresc · Fanta',
        kind: 'variant',
        quantity: 1,
        illustration: fanta,
      },
      {
        entryId: exampleId('menuEntry', 1),
        label: 'Refresc · Nestea',
        kind: 'variant',
        quantity: 1,
        illustration: nestea,
      },
    ] as const;
    expect(stockSticker('Nestea', uses)).toBe(nestea);
    expect(stockSticker('Llauna', uses)).toBe(fanta);
    expect(stockSticker('Nestea', [])).toBeUndefined();
  });
});

describe('«Estoc»: what on the menu an item can count', () => {
  /** The menu plus Aigua, a product with one hidden variant. */
  function withWater(): MenuEntry[] {
    const [first] = menu();
    if (first === undefined) throw new Error('No entry');
    return [
      ...menu(),
      {
        ...first,
        id: exampleId('menuEntry', 3),
        name: 'Aigua',
        sortOrder: 3,
        variants: [{ id: exampleId('variant', 4), name: 'Ampolla', priceCents: cents(150) }],
        optionGroups: [],
        illustration: { url: 'https://example.test/aigua.svg', mediaType: 'image/svg+xml' },
      },
    ];
  }

  it('lists each product’s variants and option groups, in the menu’s order, with what they take from now', () => {
    const products = linkableProducts(withWater());
    expect(products.map((product) => product.name)).toStrictEqual(['Refresc', 'Combinat', 'Aigua']);
    expect(linkableCount(products)).toBe(6);
    const [refresc, combinat, aigua] = products;
    expect(refresc?.sections[0]?.items.map((thing) => [thing.name, thing.what])).toStrictEqual([
      ['Coca-Cola', 'Refresc · Coca-Cola'],
      ['Nestea', 'Refresc · Nestea'],
    ]);
    expect(refresc?.sections[0]?.items[1]?.link).toStrictEqual({ stockItemId: nesteaId, quantity: 1 });
    expect(combinat?.sections.map((section) => section.title)).toStrictEqual([undefined, 'Amb què?']);
    expect(combinat?.sections[1]?.items.map((thing) => thing.what)).toStrictEqual([
      'Combinat · Tònica',
      'Combinat · Nestea',
    ]);
    // A single hidden variant reads as the product itself, with its drawing.
    expect(aigua?.sections[0]?.items[0]).toMatchObject({
      name: 'Aigua',
      what: 'Aigua',
      illustration: { url: 'https://example.test/aigua.svg' },
      target: { kind: 'variant', variantId: exampleId('variant', 4) },
    });
  });

  it('is searched by product, group or name, case and accents aside', () => {
    const products = linkableProducts(withWater());
    const found = (query: string) => allLinkables(searchLinkables(products, query)).map((thing) => thing.what);
    expect(found('nestea')).toStrictEqual(['Refresc · Nestea', 'Combinat · Nestea']);
    expect(found('COMBINAT tonica')).toStrictEqual(['Combinat · Tònica']);
    expect(found('amb que')).toStrictEqual(['Combinat · Tònica', 'Combinat · Nestea']);
    expect(found('  ')).toHaveLength(6);
    expect(found('fanta')).toStrictEqual([]);
  });

  it('names a new item after what it counts: the shared name, else the first picked', () => {
    expect(nameFromPicks([{ name: 'Nestea' }, { name: 'Nestea' }])).toBe('Nestea');
    expect(nameFromPicks([{ name: ' Tònica ' }, { name: 'Nestea' }])).toBe('Tònica');
    expect(nameFromPicks([{ name: 'x'.repeat(60) }])).toHaveLength(40);
    expect(nameFromPicks([])).toBe('');
  });

  it('keeps each pick’s quantity per unit, and tells whether the picks changed', () => {
    const things = allLinkables(linkableProducts(menu()));
    const nesteas = things.filter((thing) => thing.name === 'Nestea');
    const linked = menu().map((entry) => ({
      ...entry,
      variants: entry.variants.map((variant) =>
        variant.stockLink === undefined ? variant : { ...variant, stockLink: { ...variant.stockLink, quantity: 2 } },
      ),
    }));
    const doubled = allLinkables(linkableProducts(linked)).filter((thing) => thing.name === 'Nestea');
    expect(targetsOf(doubled).map((target) => target.quantity)).toStrictEqual([2, 1]);
    expect(targetsOf(things.filter((thing) => thing.name === 'Coca-Cola'))[0]).toStrictEqual({
      kind: 'variant',
      menuEntryId: exampleId('menuEntry', 1),
      variantId: exampleId('variant', 1),
      quantity: 1,
    });
    const current = targetsOf(nesteas);
    expect(samePicks([...nesteas].reverse(), current)).toBe(true);
    expect(samePicks(nesteas.slice(0, 1), current)).toBe(false);
  });

  it('opens «Canviar» with what the item counts ticked, and sends the quantities the menu has now', () => {
    const before = linkableProducts(menu());
    const ticked = linkedPicks(before, nesteaId);
    expect(ticked.map((thing) => thing.what)).toStrictEqual(['Refresc · Nestea', 'Combinat · Nestea']);
    expect(linkedPicks(linkableProducts([]), nesteaId)).toStrictEqual([]);

    // Meanwhile another manager made Refresc · Nestea take 2, and took the Combinat off the menu.
    const now = linkableProducts(
      menu()
        .filter((entry) => entry.name === 'Refresc')
        .map((entry) => ({
          ...entry,
          variants: entry.variants.map((variant) =>
            variant.stockLink === undefined
              ? variant
              : { ...variant, stockLink: { ...variant.stockLink, quantity: 2 } },
          ),
        })),
    );
    expect(targetsOf(currentPicks(now, ticked))).toStrictEqual([
      { kind: 'variant', menuEntryId: exampleId('menuEntry', 1), variantId: exampleId('variant', 2), quantity: 2 },
    ]);
  });

  it('links at once, showing what the item says, and moves the links to the server’s id', () => {
    const localId = exampleId('stockItem', 9);
    const entries = menu();
    const coca = allLinkables(linkableProducts(entries)).filter((thing) => thing.name === 'Coca-Cola');
    const linked = withLinksOnEntries(entries, localId, targetsOf(coca), [item(localId, 'Coca-Cola', 0)]);
    const refresc = linked.find((entry) => entry.name === 'Refresc');
    expect(refresc?.variants[0]).toMatchObject({ stockLink: { stockItemId: localId, quantity: 1 }, soldOut: true });
    // Untouched entries keep their identity.
    expect(linked.find((entry) => entry.name === 'Combinat')).toBe(entries.find((entry) => entry.name === 'Combinat'));

    const moved = withStockItemIdReplaced(linked, localId, cocaColaId);
    expect(moved.find((entry) => entry.name === 'Refresc')?.variants[0]?.stockLink).toStrictEqual({
      stockItemId: cocaColaId,
      quantity: 1,
    });
    expect(withStockItemIdReplaced(moved, localId, cocaColaId)).toStrictEqual(moved);
  });
});

describe('«Estoc»: changes before the server answers', () => {
  it('adjusts a counted item, never below 0, and bumps its version', () => {
    expect(withAdjustedCount(item(nesteaId, 'Nestea', 3), 5, at)).toMatchObject({ remaining: 8, version: 4 });
    expect(withAdjustedCount(item(nesteaId, 'Nestea', 3), -5, at)).toMatchObject({ remaining: 0, version: 4 });
    const notCounted = item(nesteaId, 'Nestea', undefined);
    expect(withAdjustedCount(notCounted, 2, at)).toBe(notCounted);
  });

  it('keeps the next version free for a sale after an unchanged count', () => {
    const current = item(nesteaId, 'Nestea', 5);
    const sale = item(nesteaId, 'Nestea', 4, current.version + 1);
    expect(mergeStockItem([withCount(current, 5, at)], sale)).toStrictEqual([sale]);
    const empty = item(nesteaId, 'Nestea', 0);
    expect(withAdjustedCount(empty, -1, at)).toBe(empty);
  });

  it('sets a count, keeps the first one as «de N», and stops counting with null', () => {
    const fresh = { id: nesteaId, name: 'Nestea', version: 1, updatedAt: at };
    expect(withCount(fresh, 25, at)).toMatchObject({ remaining: 25, initial: 25, version: 2 });
    expect(withCount(item(nesteaId, 'Nestea', 3), 18, at)).toMatchObject({ remaining: 18, initial: 24 });
    expect(withCount(item(nesteaId, 'Nestea', 3), null, at).remaining).toBeUndefined();
  });

  it('adds a new item by name, as the API sorts them', () => {
    const list = putStockItem([item(nesteaId, 'Nestea', 3)], newStockItem(cocaColaId, { name: 'Coca-Cola' }, at));
    expect(list.map((entry) => entry.name)).toStrictEqual(['Coca-Cola', 'Nestea']);
  });

  it('shows the linked variants and options sold out once the item reaches 0', () => {
    const entries = withStockOnEntries(menu(), [item(nesteaId, 'Nestea', 0)], new Set([nesteaId]));
    const refresc = entries.find((entry) => entry.name === 'Refresc');
    const combinat = entries.find((entry) => entry.name === 'Combinat');
    expect(refresc?.variants.map((variant) => variant.soldOut)).toStrictEqual([undefined, true]);
    expect(combinat?.optionGroups[0]?.options[1]).toMatchObject({ soldOut: true, soldOutCause: 'stock', remaining: 0 });
  });

  it('reads a typed count: digits from 0 to the maximum', () => {
    expect(parseCount(' 24 ')).toBe(24);
    expect(parseCount('0')).toBe(0);
    expect(parseCount('')).toBeUndefined();
    expect(parseCount('-1')).toBeUndefined();
    expect(parseCount('2,5')).toBeUndefined();
    expect(parseCount(String(MAX_STOCK_COUNT + 1))).toBeUndefined();
  });
});

describe('«Estoc»: a burst of ± taps', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends a burst as one summed change once the taps stop for a second', () => {
    const flushed: [StockItemId, number][] = [];
    const burst = new TapBurst({ onFlush: (id, delta) => flushed.push([id, delta]) });
    const nestea = item(nesteaId, 'Nestea', 10);
    expect(burst.tap(nesteaId, 1, 10)).toBe(11);
    vi.advanceTimersByTime(600);
    expect(burst.tap(nesteaId, 1, 11)).toBe(12);
    vi.advanceTimersByTime(600);
    expect(burst.tap(nesteaId, 1, 12)).toBe(13);
    expect(shownCount(nestea, burst.pendingFor(nesteaId))).toBe(13);
    vi.advanceTimersByTime(999);
    expect(flushed).toStrictEqual([]);
    vi.advanceTimersByTime(1);
    expect(flushed).toStrictEqual([[nesteaId, 3]]);
    // Asked for the PIN: it still shows, whatever the cache does meanwhile.
    expect(shownCount({ ...nestea, version: 4, remaining: 9 }, burst.pendingFor(nesteaId))).toBe(12);
  });

  it('keeps showing a sent burst until the cache moves past the version it was sent on', () => {
    const burst = new TapBurst({ onFlush: () => undefined });
    const nestea = item(nesteaId, 'Nestea', 10, 3);
    burst.tap(nesteaId, -1, 10);
    burst.tap(nesteaId, -1, 9);
    burst.flush(nesteaId);
    burst.sent(nesteaId, 3);
    expect(shownCount(nestea, burst.pendingFor(nesteaId))).toBe(8);
    // The change's optimistic copy (version 4) has it now: the screen reads the cache alone.
    expect(shownCount({ ...nestea, remaining: 8, version: 4 }, burst.pendingFor(nesteaId))).toBe(8);
  });

  it('puts the count back when the PIN is refused', () => {
    const burst = new TapBurst({ onFlush: () => undefined });
    const nestea = item(nesteaId, 'Nestea', 5);
    burst.tap(nesteaId, 1, 5);
    burst.flush();
    burst.dropSending(nesteaId);
    expect(burst.pendingFor(nesteaId)).toBeUndefined();
    expect(shownCount(nestea, burst.pendingFor(nesteaId))).toBe(5);
  });

  it('refuses to go below 0, and sends nothing for taps that cancel out', () => {
    const flushed: number[] = [];
    const burst = new TapBurst({ onFlush: (_id, delta) => flushed.push(delta) });
    expect(burst.tap(nesteaId, -1, 0)).toBeUndefined();
    burst.tap(nesteaId, 1, 0);
    burst.tap(nesteaId, -1, 1);
    vi.advanceTimersByTime(1000);
    expect(flushed).toStrictEqual([]);
  });

  it('keeps collecting while a burst waits for its PIN, and sends the rest after', () => {
    const flushed: number[] = [];
    const burst = new TapBurst({ onFlush: (_id, delta) => flushed.push(delta) });
    burst.tap(nesteaId, 1, 5);
    vi.advanceTimersByTime(1000);
    burst.tap(nesteaId, 1, 6);
    vi.advanceTimersByTime(1000);
    expect(flushed).toStrictEqual([1]);
    burst.sent(nesteaId, 3);
    vi.advanceTimersByTime(1000);
    expect(flushed).toStrictEqual([1, 1]);
  });

  it('forgets taps not handed over when the count is typed instead', () => {
    const flushed: number[] = [];
    const burst = new TapBurst({ onFlush: (_id, delta) => flushed.push(delta) });
    burst.tap(nesteaId, 1, 5);
    burst.discard(nesteaId);
    vi.advanceTimersByTime(2000);
    expect(flushed).toStrictEqual([]);
    expect(burst.pendingFor(nesteaId)).toBeUndefined();
  });
});

describe('the menu editor’s stock links', () => {
  it('links and unlinks a variant and an option, and shows what the item says', () => {
    const refresc = menu()[1];
    if (refresc === undefined) throw new Error('No Refresc');
    const coca = exampleId('variant', 1);
    const linked = applyEntryPatch(
      refresc,
      { stockLinks: { variants: [{ variantId: coca, stockItemId: cocaColaId }] } },
      (id) => (id === cocaColaId ? item(cocaColaId, 'Coca-Cola', 0) : item(nesteaId, 'Nestea', 3)),
    );
    expect(linked.variants[0]).toMatchObject({ stockLink: { stockItemId: cocaColaId, quantity: 1 }, soldOut: true });
    expect(linked.variants[1]).toMatchObject({ soldOut: false, remaining: 3 });
    const unlinked = applyEntryPatch(linked, { stockLinks: { variants: [{ variantId: coca, stockItemId: null }] } });
    expect(unlinked.variants[0]?.stockLink).toBeUndefined();
  });

  it('never sends an option out of stock as sold out by hand', () => {
    const combinat = withStockOnEntries(menu(), [item(nesteaId, 'Nestea', 0)], new Set([nesteaId]))[0];
    if (combinat === undefined) throw new Error('No Combinat');
    // Tònica is out by hand; Nestea is out because its stock ran out.
    expect(manualSoldOutOptionIds(combinat)).toStrictEqual([exampleId('option', 1)]);
    const back = applyEntryPatch(combinat, { soldOutOptionIds: [] });
    expect(back.optionGroups[0]?.options.map((option) => [option.soldOut, option.soldOutCause])).toStrictEqual([
      [false, undefined],
      [true, 'stock'],
    ]);
  });
});

describe('stock items in the live cache', () => {
  const client = (): QueryClient => new QueryClient({ defaultOptions: { queries: { retry: false } } });

  it('fills the stock items from the snapshot, and patches one from `stock_item.updated`', () => {
    const cache = client();
    applySnapshotParts(cache, eventId, {
      seq: 10,
      event: undefined,
      menu: undefined,
      orders: [],
      stockItems: [item(nesteaId, 'Nestea', 5, 3)],
    });
    expect(cache.getQueryData<StockItem[]>(keys.event.stockItems(eventId))?.[0]?.remaining).toBe(5);
    applyLiveMessage(cache, eventId, {
      type: 'stock_item.updated',
      seq: 11,
      prevSeq: 10,
      at,
      stockItem: item(nesteaId, 'Nestea', 4, 4),
    });
    expect(cache.getQueryData<StockItem[]>(keys.event.stockItems(eventId))).toStrictEqual([
      item(nesteaId, 'Nestea', 4, 4),
    ]);
  });

  it('keeps a newer copy, and an optimistic one against a message of the same version', () => {
    const optimistic = item(nesteaId, 'Nestea', 30, 4);
    expect(mergeStockItem([optimistic], item(nesteaId, 'Nestea', 4, 4))).toStrictEqual([optimistic]);
    expect(mergeStockItem([optimistic], item(nesteaId, 'Nestea', 4, 3))).toStrictEqual([optimistic]);
    expect(mergeStockItem([optimistic], item(nesteaId, 'Nestea', 29, 4), 'replace')).toStrictEqual([
      item(nesteaId, 'Nestea', 29, 4),
    ]);
    expect(mergeStockItem([optimistic], item(nesteaId, 'Nestea', 28, 5))).toStrictEqual([
      item(nesteaId, 'Nestea', 28, 5),
    ]);
    expect(mergeStockItem(undefined, optimistic)).toBeUndefined();
  });

  it('reads a snapshot’s stock items strictly, and refetches them after a message it can’t read', () => {
    const strict = strictSocketMessage({
      type: 'snapshot',
      seq: 3,
      at,
      event: {},
      menu: {},
      orders: [],
      stockItems: [item(nesteaId, 'Nestea', 5)],
    });
    expect(strict.kind === 'partialSnapshot' ? strict.stockItems : 'parsed whole').toStrictEqual([
      item(nesteaId, 'Nestea', 5),
    ]);
    expect(strictSocketMessage({ type: 'stock_item.updated', seq: 4, prevSeq: 3, at, stockItem: {} })).toStrictEqual({
      kind: 'skip',
      seq: 4,
      refetch: 'stockItems',
    });
  });
});

describe('the price label in a menu patch (ADR 0013)', () => {
  it('sets it with the price, and null clears it', () => {
    const [first] = fakeMenu().entries;
    if (first === undefined) throw new Error('an entry');
    const labelled = applyEntryPatch(first, { priceLabel: 'Des de la Quina 3' });
    expect(labelled.priceLabel).toBe('Des de la Quina 3');
    expect(applyEntryPatch(labelled, {}).priceLabel).toBe('Des de la Quina 3');
    expect(applyEntryPatch(labelled, { priceLabel: null })).not.toHaveProperty('priceLabel');
  });
});
