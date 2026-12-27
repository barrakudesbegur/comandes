import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { Event, exampleId, MemberSocketMessage, Order as OrderSchema } from '@comandes/contract';
import {
  DEFAULT_ASK_CASH_AMOUNT,
  DEFAULT_TABLE_LINK_TEMPLATE,
  DEFAULT_CUSTOMER_RATE_LIMITS,
  DEFAULT_PAY_FIRST,
  UNPAID_ORDER_CEILING,
} from '@comandes/domain';

import { keys } from '../src/api/keys.ts';
import { applyLiveMessage, readCursor, REFRESH_DELAY_MS, upsertOrder } from '../src/api/live-apply.ts';
import type { Category, Menu, Order } from '../src/api/types.ts';

const eventId = exampleId('event');
const at = '2026-12-27T20:00:00.000Z';

const event = Event.parse({
  id: eventId,
  slug: 'quina-2026',
  name: 'Quina Musical 2026',
  tableLinkTemplate: DEFAULT_TABLE_LINK_TEMPLATE,
  status: 'open',
  timeZone: 'Europe/Madrid',
  currency: 'eur',
  defaultVatRate: 10,
  customerOrdering: { paused: false },
  unpaidOrderLimits: UNPAID_ORDER_CEILING,
  payFirst: DEFAULT_PAY_FIRST,
  askCashAmount: DEFAULT_ASK_CASH_AMOUNT,
  notices: { ageRestriction: '+18', noWithdrawal: 'No hi ha dret de desistiment.', notAnInvoice: 'No és una factura.' },
  customerRateLimits: DEFAULT_CUSTOMER_RATE_LIMITS,
  managerIds: [],
  onlinePayments: { provider: 'stripe', available: ['stripe'] },
  createdAt: at,
  updatedAt: at,
});

function order(n: number, status: Order['status'], seq: number): Order {
  const lineAmount = 250;
  return OrderSchema.parse({
    id: exampleId('order', n),
    eventId,
    number: n,
    status,
    channel: 'member',
    handover: { kind: 'pickup' },
    lines: [
      {
        kind: 'menuEntry',
        id: exampleId('line', n),
        menuEntryId: exampleId('menuEntry'),
        productId: exampleId('product'),
        productName: 'Cervesa',
        variantId: exampleId('variant'),
        options: [],
        lineName: { one: 'Cervesa', other: 'Cerveses' },
        otherPicks: [],
        unitPriceCents: lineAmount,
        quantity: 1,
        totalCents: lineAmount,
        vatRate: 10,
        alcohol: true,
        stationId: exampleId('station'),
      },
    ],
    tickets: [],
    paymentState: 'unpaid',
    refunded: false,
    money: {
      itemsCents: lineAmount,
      giveAwayCents: 0,
      dueCents: lineAmount,
      paidCents: 0,
      balanceCents: lineAmount,
      refundedCents: 0,
      pendingCents: 0,
      vat: [],
    },
    payments: [],
    refunds: [],
    createdAt: at,
    placedAt: `2026-12-27T20:00:${String(n).padStart(2, '0')}.000Z`,
    autoClosed: false,
    updatedAt: at,
    seq,
    version: 1,
  });
}

describe('the live socket into the cache', () => {
  it('fills the cache from a snapshot and remembers its seq', () => {
    const client = new QueryClient();
    const result = applyLiveMessage(client, eventId, {
      type: 'snapshot',
      seq: 10,
      at,
      event,
      menu: { categories: [], entries: [] },
      orders: [order(1, 'placed', 9), order(2, 'ready', 10)],
    });
    expect(result).toBe('applied');
    expect(readCursor(client, eventId)).toBe(10);
    expect(client.getQueryData<Order[]>(keys.orders.open(eventId))?.map((o) => o.number)).toStrictEqual([1, 2]);
  });

  it('applies deltas that follow on, and reports a gap otherwise', () => {
    const client = new QueryClient();
    client.setQueryData(keys.event.liveCursor(eventId), { seq: 10 });
    client.setQueryData(keys.orders.open(eventId), [order(1, 'placed', 9)]);
    const ready = applyLiveMessage(client, eventId, {
      type: 'order.upserted',
      seq: 12,
      prevSeq: 10,
      at,
      order: order(1, 'ready', 12),
      change: { type: 'order.ready' },
    });
    expect(ready).toBe('applied');
    expect(client.getQueryData<Order[]>(keys.orders.open(eventId))?.[0]?.status).toBe('ready');
    expect(readCursor(client, eventId)).toBe(12);

    const gap = applyLiveMessage(client, eventId, {
      type: 'menu.entry_removed',
      seq: 20,
      prevSeq: 15,
      at,
      menuEntryId: exampleId('menuEntry'),
    });
    expect(gap).toBe('gap');
    expect(readCursor(client, eventId)).toBe(12);
  });

  it('drops a closed order from the open list', () => {
    const client = new QueryClient();
    client.setQueryData(keys.orders.open(eventId), [order(1, 'ready', 5), order(2, 'placed', 6)]);
    upsertOrder(client, order(1, 'handedOver', 7));
    expect(client.getQueryData<Order[]>(keys.orders.open(eventId))?.map((o) => o.number)).toStrictEqual([2]);
    expect(client.getQueryData<Order>(keys.orders.detail(eventId, exampleId('order', 1)))?.status).toBe('handedOver');
  });

  it('does not put a ticket back after a different tablet has completed it', () => {
    const client = new QueryClient();
    const ready = order(1, 'ready', 4);
    upsertOrder(client, ready);
    upsertOrder(client, order(1, 'handedOver', 5));
    upsertOrder(client, ready);
    expect(client.getQueryData(keys.orders.open(eventId))).toStrictEqual([]);
    expect(client.getQueryData<Order>(keys.orders.detail(eventId, ready.id))?.status).toBe('handedOver');
  });

  it('ignores an older version of an order than the one it has', () => {
    const client = new QueryClient();
    client.setQueryData(keys.orders.open(eventId), [order(1, 'ready', 8)]);
    upsertOrder(client, order(1, 'placed', 7));
    expect(client.getQueryData<Order[]>(keys.orders.open(eventId))?.[0]?.status).toBe('ready');
  });

  it('resumes only from the seq it has', () => {
    const client = new QueryClient();
    client.setQueryData(keys.event.liveCursor(eventId), { seq: 30 });
    expect(applyLiveMessage(client, eventId, { type: 'resumed', seq: 30, at })).toBe('applied');
    expect(applyLiveMessage(client, eventId, { type: 'resumed', seq: 29, at })).toBe('gap');
  });

  it('leaves the chain to a socket that checks it itself', () => {
    const client = new QueryClient();
    client.setQueryData(keys.event.liveCursor(eventId), { seq: 3 });
    const result = applyLiveMessage(
      client,
      eventId,
      { type: 'menu.entry_removed', seq: 9, prevSeq: 7, at, menuEntryId: exampleId('menuEntry') },
      { checkChain: false },
    );
    expect(result).toBe('applied');
    expect(readCursor(client, eventId)).toBe(9);
  });

  it('accepts the contract’s own shape of a delta', () => {
    const parsed = MemberSocketMessage.safeParse({
      type: 'changed',
      seq: 2,
      prevSeq: 1,
      at,
      resource: 'stations',
      change: { type: 'station.updated' },
    });
    expect(parsed.success).toBe(true);
  });

  it('keeps what other screens derive from the live data in step', async () => {
    vi.useFakeTimers();
    try {
      const client = new QueryClient();
      const cursor = (seq: number) => {
        client.setQueryData(keys.event.liveCursor(eventId), { seq });
      };
      const isInvalid = (queryKey: readonly unknown[]) => client.getQueryState(queryKey)?.isInvalidated === true;
      client.setQueryData(keys.event.detail(eventId), event);
      client.setQueryData(keys.event.roster(eventId), []);
      client.setQueryData(keys.event.tables(eventId), { tables: [] });
      client.setQueryData(keys.event.customers(eventId), []);
      client.setQueryData(keys.event.metrics(eventId), {});
      client.setQueryData(keys.orders.open(eventId), []);

      // A manager named: the roster's marks (the PIN pad's managers) are fetched again.
      cursor(1);
      applyLiveMessage(client, eventId, {
        type: 'event.updated',
        seq: 2,
        prevSeq: 1,
        at,
        event: { ...event, managerIds: [exampleId('member')] },
      });
      expect(isInvalid(keys.event.roster(eventId))).toBe(true);

      // The venue map saved: the table pickers' own list too.
      applyLiveMessage(client, eventId, {
        type: 'changed',
        seq: 3,
        prevSeq: 2,
        at,
        resource: 'venueMap',
        change: { type: 'venue_map.updated' },
      });
      expect(isInvalid(keys.event.tables(eventId))).toBe(true);

      // A customer blocked by another manager.
      applyLiveMessage(client, eventId, {
        type: 'changed',
        seq: 4,
        prevSeq: 3,
        at,
        resource: 'customers',
        change: { type: 'customer.blocked' },
      });
      expect(isInvalid(keys.event.customers(eventId))).toBe(true);

      // Orders moving refresh the metrics once, a moment later, however many there are.
      for (const seq of [5, 6, 7]) {
        applyLiveMessage(client, eventId, {
          type: 'order.upserted',
          seq,
          prevSeq: seq - 1,
          at,
          order: order(seq, 'placed', seq),
          change: { type: 'order.placed' },
        });
      }
      expect(isInvalid(keys.event.metrics(eventId))).toBe(false);
      await vi.advanceTimersByTimeAsync(REFRESH_DELAY_MS);
      expect(isInvalid(keys.event.metrics(eventId))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('applies both board layouts live without replacing the menu', () => {
    const client = new QueryClient();
    client.setQueryData(keys.event.liveCursor(eventId), { seq: 1 });
    const menu = { categories: [], entries: [] };
    client.setQueryData<Menu>(keys.event.menu(eventId), menu);
    const boards = { tablet: { version: 3, rows: [['a', null, 'b']] }, phone: { version: 1, rows: null } };
    const message = MemberSocketMessage.parse({ type: 'menu.board_updated', seq: 2, prevSeq: 1, at, boards });
    expect(applyLiveMessage(client, eventId, message)).toBe('applied');
    expect(client.getQueryData<Menu>(keys.event.menu(eventId))).toStrictEqual({ ...menu, boards });
    expect(readCursor(client, eventId)).toBe(2);
  });

  it('replaces a category saved in the catalog in the cached menu, and leaves out one it hasn’t got', () => {
    const client = new QueryClient();
    client.setQueryData(keys.event.liveCursor(eventId), { seq: 1 });
    const illustration = (name: string) => ({
      url: `https://comandes.barrakudesbegur.org/v1/illustrations/${name}.svg`,
      mediaType: 'image/svg+xml' as const,
    });
    const begudes: Category = {
      id: exampleId('category', 1),
      name: 'Begudes',
      sortOrder: 1,
      tone: 'drink',
      icon: illustration('icon-refresc'),
    };
    const menjar: Category = { id: exampleId('category', 2), name: 'Menjar', sortOrder: 2, tone: 'food' };
    client.setQueryData<Menu>(keys.event.menu(eventId), { categories: [begudes, menjar], entries: [] });

    const redrawn: Category = { ...begudes, icon: illustration('icon-aigua') };
    const message = MemberSocketMessage.parse({
      type: 'menu.category_updated',
      seq: 2,
      prevSeq: 1,
      at,
      category: redrawn,
    });
    expect(applyLiveMessage(client, eventId, message)).toBe('applied');
    expect(client.getQueryData<Menu>(keys.event.menu(eventId))?.categories).toStrictEqual([redrawn, menjar]);
    expect(readCursor(client, eventId)).toBe(2);

    const unknown: Category = { id: exampleId('category', 3), name: 'Cartrons', sortOrder: 3 };
    applyLiveMessage(client, eventId, { type: 'menu.category_updated', seq: 3, prevSeq: 2, at, category: unknown });
    expect(client.getQueryData<Menu>(keys.event.menu(eventId))?.categories).toStrictEqual([redrawn, menjar]);
    expect(readCursor(client, eventId)).toBe(3);
  });

  it('patches the manager tools’ list of entries too', () => {
    const client = new QueryClient();
    client.setQueryData(keys.event.liveCursor(eventId), { seq: 1 });
    const entryId = exampleId('menuEntry');
    client.setQueryData(keys.event.menuEntries(eventId), [{ id: entryId, sortOrder: 1, name: 'abans' }]);
    applyLiveMessage(client, eventId, {
      type: 'menu.entry_removed',
      seq: 2,
      prevSeq: 1,
      at,
      menuEntryId: entryId,
    });
    expect(client.getQueryData(keys.event.menuEntries(eventId))).toStrictEqual([]);
  });
});
