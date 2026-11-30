import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import { Event, exampleId, MemberSocketMessage, Order as OrderSchema } from '@comandes/contract';
import {
  DEFAULT_TABLE_LINK_TEMPLATE,
  DEFAULT_CUSTOMER_RATE_LIMITS,
  DEFAULT_UNPAID_ORDER_LIMITS,
} from '@comandes/domain';

import { keys } from '../src/api/keys.ts';
import { applyLiveMessage, readCursor, upsertOrder } from '../src/api/live-apply.ts';
import type { Order } from '../src/api/types.ts';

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
  unpaidOrderLimits: DEFAULT_UNPAID_ORDER_LIMITS,
  notices: { ageRestriction: '+18', noWithdrawal: 'No hi ha dret de desistiment.', notAnInvoice: 'No és una factura.' },
  customerRateLimits: DEFAULT_CUSTOMER_RATE_LIMITS,
  managerIds: [],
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
});
