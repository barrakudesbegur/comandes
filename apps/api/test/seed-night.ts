import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect } from 'vitest';
import type { z } from 'zod';

import { parseId } from '@comandes/domain';

import { newId } from '../src/auth/crypto.ts';
import { CashBoxDoc } from '../src/features/cash/boxes.ts';
import { OrderDoc } from '../src/features/orders/store.ts';
import type { EventRoom } from '../src/room/event-room.ts';
import { callRoom, roomFor } from '../src/room/stub.ts';
import { addEntry, createCategory, createProduct, createStation, eventIdOf, person } from './event-fixtures.ts';
import { call, createEvent, field } from './helpers.ts';

/**
 * A seeded night for metrics, the report and the close. The orders are written as W2a stores them (one row each,
 * payments and refunds inside), checked with W2a's own schema, then the room reloads them.
 */

type OrderInput = z.input<typeof OrderDoc>;
type EntryLineInput = Extract<OrderInput['lines'][number], { kind: 'menuEntry' }>;

const T0 = '2026-12-27T20:00:00.000Z';
const at = (seconds: number) => new Date(Date.parse(T0) + seconds * 1000).toISOString();

export function must<K extends Parameters<typeof parseId>[0]>(kind: K, raw: string) {
  const id = parseId(kind, raw);
  if (id === undefined) throw new Error(`Not a ${kind} id: ${raw}`);
  return id;
}

export interface Menu {
  readonly beer: { readonly entryId: string; readonly productId: string; readonly variantId: string };
  readonly sandwich: { readonly entryId: string; readonly productId: string; readonly variantId: string };
  readonly water: { readonly entryId: string; readonly productId: string; readonly variantId: string };
  readonly bar: string;
  readonly kitchen: string;
  readonly barBox: string;
}

function line(
  item: Menu['beer'],
  stationId: string,
  name: string,
  unitPriceCents: number,
  quantity: number,
  extra: Partial<EntryLineInput> = {},
): EntryLineInput {
  return {
    id: newId('line'),
    kind: 'menuEntry',
    menuEntryId: item.entryId,
    productId: item.productId,
    productName: name,
    variantId: item.variantId,
    options: [],
    lineName: { one: name, other: name },
    otherPicks: [],
    unitPriceCents,
    quantity,
    totalCents: unitPriceCents * quantity,
    vatRate: 10,
    alcohol: false,
    stationId,
    ...extra,
  };
}

function order(
  eventId: string,
  fields: Partial<OrderInput> & Pick<OrderInput, 'status' | 'channel' | 'lines'>,
): OrderInput {
  const id = newId('order');
  return {
    id,
    eventId,
    handover: { kind: 'pickup' },
    tickets: [],
    payments: [],
    refunds: [],
    history: [],
    createdAt: T0,
    placedAt: T0,
    autoClosed: false,
    updatedAt: T0,
    seq: 1,
    version: 1,
    ...fields,
  };
}

function cash(orderId: string, amountCents: number, memberId: string, cashBoxId: string) {
  return {
    id: newId('payment'),
    orderId,
    method: 'cash' as const,
    amountCents,
    status: 'succeeded' as const,
    createdAt: T0,
    succeededAt: T0,
    tenderedCents: amountCents,
    changeCents: 0,
    cashBoxId,
    takenBy: { memberId, deviceId: newId('device') },
  };
}

function paid(orderId: string, method: 'customerPhone' | 'tapToPay', amountCents: number, memberId?: string) {
  return {
    id: newId('payment'),
    orderId,
    method,
    amountCents,
    status: 'succeeded' as const,
    createdAt: T0,
    succeededAt: T0,
    stripePaymentIntentId: `pi_${newId('payment')}`,
    ...(method === 'tapToPay' ? { source: 'memberApp' as const } : {}),
    ...(memberId === undefined ? {} : { takenBy: { memberId, deviceId: newId('device') } }),
  };
}

function refund(
  orderId: string,
  payment: { readonly id: string; readonly method: 'customerPhone' | 'tapToPay' },
  amountCents: number,
  reason: 'orderCancelled' | 'complaint',
) {
  return {
    id: newId('refund'),
    orderId,
    paymentId: payment.id,
    method: payment.method,
    route: 'stripe' as const,
    amountCents,
    status: 'succeeded' as const,
    lineIds: [],
    reason,
    createdAt: T0,
    succeededAt: T0,
  };
}

/**
 * A night: 7 orders, of which 5 count as sales.
 * - o1 bar sale on the spot by m1: 2 beers and a custom amount, 800 cash into the bar's box;
 * - o2 customer pickup, ready after 120 s: a sandwich paid on the phone, plus a beer given away;
 * - o3 customer delivery, still waiting: a water, unpaid;
 * - o4 m2's order, ready after 60 s, handed over: 3 beers by Tap to Pay, 250 refunded for a complaint;
 * - o5 cancelled after paying on the phone, refunded;
 * - o6 awaiting payment (counts for nothing);
 * - o7 m1's beer, handed over by the closing, unpaid.
 * The bar's box is counted (780 for 800 expected), unless `counted: false`.
 */
export async function seededNight(options: { readonly counted?: boolean } = {}) {
  const owner = await person({ admin: true });
  const event = await createEvent(owner, 'Quina de prova');
  const categoryId = await createCategory(owner);
  const bar = await createStation(owner, event.id, 'Barra');
  const kitchen = await createStation(owner, event.id, 'Cuina');
  const products = await Promise.all(
    [
      ['Cervesa', 250],
      ['Entrepà', 450],
      ['Aigua', 100],
    ].map(async ([name, price]) =>
      createProduct(owner, {
        name: String(name),
        categoryId,
        variants: [{ name: String(name), defaultPriceCents: Number(price) }],
      }),
    ),
  );
  const [beerProduct, sandwichProduct, waterProduct] = products;
  if (beerProduct === undefined || sandwichProduct === undefined || waterProduct === undefined) {
    throw new Error('No products');
  }
  const item = async (product: typeof beerProduct, stationId: string) => {
    const entry = await addEntry(owner, event.id, { productId: product.id, stationId });
    return { entryId: entry.id, productId: product.id, variantId: product.variantIds[0] ?? '' };
  };
  const stations = await call(`/events/${event.id}/stations`, { headers: owner.auth });
  const barBox = String(field(stations.body, 'items', 0, 'cashBoxId'));
  const menu: Menu = {
    beer: await item(beerProduct, bar),
    sandwich: await item(sandwichProduct, kitchen),
    water: await item(waterProduct, bar),
    bar,
    kitchen,
    barBox,
  };
  const m1 = await person();
  const m2 = await person();

  const o1 = order(event.id, {
    status: 'handedOver',
    channel: 'member',
    handover: { kind: 'onTheSpot' },
    placedBy: { memberId: m1.id, deviceId: m1.deviceId },
    handedOverAt: T0,
    lines: [
      line(menu.beer, bar, 'Cervesa', 250, 2),
      {
        id: newId('line'),
        kind: 'customAmount',
        description: 'Bossa de gel',
        unitPriceCents: 300,
        quantity: 1,
        totalCents: 300,
        vatRate: 10,
        alcohol: false,
      },
    ],
  });
  o1.payments = [cash(o1.id, 800, m1.id, barBox)];
  const o2 = order(event.id, {
    status: 'ready',
    channel: 'customer',
    number: 2,
    readyAt: at(120),
    paymentChoice: 'payNow',
    lines: [
      line(menu.sandwich, kitchen, 'Entrepà', 450, 1),
      line(menu.beer, bar, 'Cervesa', 250, 1, { giveAway: { reason: 'member', memberId: m1.id, at: T0 } }),
    ],
  });
  o2.payments = [paid(o2.id, 'customerPhone', 450)];
  const o3 = order(event.id, {
    status: 'placed',
    channel: 'customer',
    number: 3,
    paymentChoice: 'atHandover',
    handover: { kind: 'delivery', destination: { kind: 'table', tableId: 'k7m2q', tableLabel: '12' } },
    lines: [line(menu.water, bar, 'Aigua', 100, 1)],
  });
  const o4 = order(event.id, {
    status: 'handedOver',
    channel: 'member',
    number: 4,
    placedBy: { memberId: m2.id, deviceId: m2.deviceId },
    readyAt: at(60),
    handedOverAt: at(90),
    lines: [line(menu.beer, bar, 'Cervesa', 250, 3)],
  });
  const tap = paid(o4.id, 'tapToPay', 750, m2.id);
  o4.payments = [tap];
  o4.refunds = [refund(o4.id, tap, 250, 'complaint')];
  const o5 = order(event.id, {
    status: 'cancelled',
    channel: 'customer',
    cancellation: { kind: 'cancelled', by: 'customer' },
    lines: [line(menu.sandwich, kitchen, 'Entrepà', 450, 1)],
  });
  const phone = paid(o5.id, 'customerPhone', 450);
  o5.payments = [phone];
  o5.refunds = [refund(o5.id, phone, 450, 'orderCancelled')];
  const { placedAt: _placedAt, ...unplaced } = order(event.id, {
    status: 'awaitingPayment',
    channel: 'customer',
    lines: [line(menu.sandwich, kitchen, 'Entrepà', 450, 2)],
  });
  const o6: OrderInput = { ...unplaced, expiresAt: at(900) };
  const o7 = order(event.id, {
    status: 'handedOver',
    channel: 'member',
    number: 7,
    autoClosed: true,
    placedBy: { memberId: m1.id, deviceId: m1.deviceId },
    handedOverAt: at(3600),
    lines: [line(menu.beer, bar, 'Cervesa', 250, 1)],
  });

  const docs = [o1, o2, o3, o4, o5, o6, o7].map((doc) => OrderDoc.parse(doc));
  const box = CashBoxDoc.parse({
    id: barBox,
    kind: 'station',
    stationId: bar,
    ...(options.counted === false
      ? {}
      : { count: { countedCents: 780, differenceCents: -20, countedBy: owner.id, at: at(4000) } }),
    createdAt: T0,
  });
  const room = eventIdOf(event.id);
  await runInDurableObject(roomFor(env, room), (_instance: EventRoom, state) => {
    for (const doc of docs) {
      state.storage.sql.exec(
        'INSERT INTO orders (id, status, customer_id, number, updated_at, doc) VALUES (?, ?, ?, ?, ?, ?)',
        doc.id,
        doc.status,
        doc.customerId ?? null,
        doc.number ?? null,
        doc.updatedAt,
        JSON.stringify(doc),
      );
    }
    state.storage.sql.exec('INSERT INTO cash_boxes (id, doc) VALUES (?, ?)', box.id, JSON.stringify(box));
  });
  // A refused command makes the room drop its caches, so it reads the seeded rows.
  await expect(
    callRoom(env, room, 'menu.deleteEntry', { entryId: newId('menuEntry') }, { caller: { kind: 'system' } }),
  ).rejects.toMatchObject({ code: 'notFound' });
  return { owner, event, menu, m1, m2, o2, o3, o6, o7 };
}
