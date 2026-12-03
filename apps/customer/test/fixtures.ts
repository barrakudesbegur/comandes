import {
  cents,
  encodeUlid,
  ID_PREFIXES,
  type Id,
  type IdKind,
  isId,
  isTableId,
  type TableId,
  vatRate,
} from '@comandes/domain';

import type { MenuEntry, Order } from '../src/lib/api/index.ts';

/** Stable, valid ids for tests: `id('order', 3)`. */
export function id<K extends IdKind>(kind: K, n: number): Id<K> {
  const random = new Uint8Array(10);
  random[9] = n;
  const value = `${ID_PREFIXES[kind]}_${encodeUlid(Date.UTC(2026, 11, 27, 20) + n, random)}`;
  if (!isId(kind, value)) throw new Error(`Bad test id ${value}`);
  return value;
}

export function tableId(value: string): TableId {
  if (!isTableId(value)) throw new Error(`Bad table id ${value}`);
  return value;
}

export const url = (name: string) => ({
  url: `https://comandes.test/${name}.svg`,
  mediaType: 'image/svg+xml' as const,
});

/** The Combinat from the mockups: four spirits, "Amb què?" (pick one), Red Bull costs 1 € more, Gin + Tònica has its own sticker. */
export function combinat(overrides: Partial<MenuEntry> = {}): MenuEntry {
  return {
    id: id('menuEntry', 1),
    productId: id('product', 1),
    categoryId: id('category', 1),
    stationId: id('station', 1),
    name: 'Combinat',
    alcohol: true,
    vatRate: vatRate(10),
    allowNotes: true,
    customerVisible: true,
    sortOrder: 1,
    availability: { kind: 'available' },
    variants: [
      { id: id('variant', 1), name: 'Gin', priceCents: cents(500) },
      {
        id: id('variant', 2),
        name: 'Rom',
        priceCents: cents(500),
        illustration: url('variant-rom'),
        lineName: { one: 'Combinat de rom', other: 'Combinats de rom' },
      },
    ],
    optionGroups: [
      {
        id: id('optionGroup', 1),
        name: 'Amb què?',
        min: 1,
        max: 1,
        options: [
          {
            id: id('option', 1),
            name: 'Coca-Cola',
            priceDeltaCents: cents(0),
            soldOut: false,
            illustration: url('option-cola'),
          },
          {
            id: id('option', 2),
            name: 'Tònica',
            priceDeltaCents: cents(0),
            soldOut: false,
            illustration: url('option-tonica'),
          },
          {
            id: id('option', 3),
            name: 'Red Bull',
            priceDeltaCents: cents(100),
            soldOut: true,
            illustration: url('option-red-bull'),
          },
        ],
      },
    ],
    combinations: [
      {
        id: id('combination', 1),
        variantId: id('variant', 1),
        optionIds: [id('option', 2)],
        illustration: url('combo-gin-tonica'),
        lineName: { one: 'Gintònic', other: 'Gintònics' },
      },
    ],
    illustration: url('product-combinat'),
    updatedAt: '2026-12-27T19:00:00.000Z',
    ...overrides,
  };
}

export function pizza(remaining: number): MenuEntry {
  return {
    ...combinat(),
    id: id('menuEntry', 2),
    productId: id('product', 2),
    name: 'Tall de pizza',
    alcohol: false,
    availability: { kind: 'limited', remaining },
    variants: [{ id: id('variant', 3), name: 'Formatges', priceCents: cents(300) }],
    optionGroups: [],
    combinations: [],
    illustration: url('product-pizza'),
  };
}

/** A customer order paid at handover, placed, for one beer: tweak it with overrides. */
export function order(overrides: Partial<Order> = {}): Order {
  const lineId = id('line', 1);
  return {
    id: id('order', 1),
    eventId: id('event', 1),
    number: 12,
    status: 'placed',
    channel: 'customer',
    customerId: id('customer', 1),
    handover: { kind: 'pickup' },
    paymentChoice: 'atHandover',
    lines: [
      {
        id: lineId,
        kind: 'menuEntry',
        menuEntryId: id('menuEntry', 3),
        productId: id('product', 3),
        productName: 'Cervesa',
        variantId: id('variant', 9),
        options: [],
        lineName: { one: 'Cervesa', other: 'Cerveses' },
        otherPicks: [],
        unitPriceCents: cents(250),
        quantity: 2,
        totalCents: cents(500),
        vatRate: vatRate(10),
        alcohol: true,
        stationId: id('station', 1),
      },
    ],
    tickets: [{ stationId: id('station', 1), status: 'preparing', lineIds: [lineId] }],
    paymentState: 'unpaid',
    refunded: false,
    money: {
      itemsCents: cents(500),
      giveAwayCents: cents(0),
      dueCents: cents(500),
      paidCents: cents(0),
      balanceCents: cents(500),
      refundedCents: cents(0),
      pendingCents: cents(0),
      vat: [],
    },
    payments: [],
    refunds: [],
    createdAt: '2026-12-27T20:00:00.000Z',
    placedAt: '2026-12-27T20:00:00.000Z',
    autoClosed: false,
    updatedAt: '2026-12-27T20:00:00.000Z',
    seq: 10,
    version: 1,
    ...overrides,
  };
}
