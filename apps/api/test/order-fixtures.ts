import { runDurableObjectAlarm } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect } from 'vitest';

import { type StripePayments, setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { callRoom, roomFor } from '../src/room/stub.ts';
import {
  addEntry,
  createCategory,
  createProduct,
  createStation,
  CUSTOMER_APP,
  eventIdOf,
  type Person,
  person,
} from './event-fixtures.ts';
import {
  call,
  type Call,
  createEvent,
  expectStatus,
  field,
  fillOrganization,
  idempotencyKey,
  text,
} from './helpers.ts';

/**
 * W2a's fixtures: an open event with a bar, a small Quina-like menu and a table, members and customers ordering,
 * and a fake Stripe (workerd can't reach Stripe, and the room runs in the tests' isolate).
 */

export interface MenuItem {
  readonly id: string;
  readonly variantIds: readonly string[];
  readonly optionIds: readonly string[];
}

export interface Night {
  readonly owner: Person;
  readonly eventId: string;
  readonly stationId: string;
  readonly cashBoxId: string;
  readonly tableId: string;
  readonly cervesa: MenuItem;
  readonly aigua: MenuItem;
  readonly pizza: MenuItem;
  readonly combinat: MenuItem;
}

export const TABLE_ID = 'k7m2q';

/** An open event: a bar, Cervesa 3 € (alcohol), Aigua 1,50 €, Pizza (Formatges 3,50 €, limited 2), Combinat 7 € + option. */
export async function openNight(): Promise<Night> {
  const owner = await person({ admin: true });
  await fillOrganization(owner);
  const event = await createEvent(owner, 'Quina de prova');
  const stationId = await createStation(owner, event.id);
  const categoryId = await createCategory(owner);
  const make = async (
    body: Parameters<typeof createProduct>[1],
    entry: Record<string, unknown> = {},
  ): Promise<MenuItem> => {
    const product = await createProduct(owner, body);
    const added = await addEntry(owner, event.id, { productId: product.id, stationId, ...entry });
    return { id: added.id, variantIds: product.variantIds, optionIds: product.optionIds };
  };
  const cervesa = await make({
    name: 'Cervesa',
    categoryId,
    alcohol: true,
    variants: [{ name: 'Canya', defaultPriceCents: 300 }],
  });
  const aigua = await make({ name: 'Aigua', categoryId, variants: [{ name: 'Ampolla', defaultPriceCents: 150 }] });
  const pizza = await make(
    {
      name: 'Pizza',
      categoryId,
      variants: [
        { name: 'Formatges', defaultPriceCents: 350 },
        { name: 'Pernil', defaultPriceCents: 400 },
      ],
    },
    { availability: { kind: 'limited', remaining: 2 } },
  );
  const combinat = await make({
    name: 'Combinat',
    categoryId,
    alcohol: true,
    variants: [{ name: 'Got', defaultPriceCents: 700 }],
    optionGroups: [
      {
        name: 'Amb què?',
        min: 1,
        max: 1,
        options: [
          { name: 'Tònica', defaultPriceDeltaCents: 0 },
          { name: 'Red Bull', defaultPriceDeltaCents: 100 },
        ],
      },
    ],
  });
  const map = await call(`/events/${event.id}/venue-map`, {
    method: 'PUT',
    headers: { ...owner.auth, 'if-match': '"1"' },
    json: {
      width: 400,
      height: 250,
      tables: [{ id: TABLE_ID, label: '12', shape: 'round', x: 10, y: 10, width: 8, height: 8, rotation: 0 }],
      landmarks: [],
      areas: [],
    },
  });
  expectStatus(map, 200);
  const stations = await call(`/events/${event.id}/stations`, { headers: owner.auth });
  const cashBoxId = text(stations.body, 'items', 0, 'cashBoxId');
  const open = await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth });
  expectStatus(open, 200);
  return { owner, eventId: event.id, stationId, cashBoxId, tableId: TABLE_ID, cervesa, aigua, pizza, combinat };
}

export function line(item: MenuItem, quantity = 1, extra: Record<string, unknown> = {}) {
  return {
    kind: 'menuEntry',
    menuEntryId: item.id,
    variantId: item.variantIds[0],
    optionIds: [],
    quantity,
    ...extra,
  };
}

export const PICKUP = { kind: 'pickup' } as const;
export const ON_THE_SPOT = { kind: 'onTheSpot' } as const;
export const TO_TABLE = { kind: 'delivery', destination: { kind: 'table', tableId: TABLE_ID } } as const;

/** A member's order. */
export function memberOrder(
  member: { readonly auth: Record<string, string> },
  eventId: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): Promise<Call> {
  return call(`/events/${eventId}/orders`, {
    method: 'POST',
    headers: { ...member.auth, 'idempotency-key': idempotencyKey(), ...headers },
    json: body,
  });
}

/** A customer's order from the customer app (same origin), with their token once they have one. */
export function customerOrder(
  eventId: string,
  body: Record<string, unknown>,
  token?: string,
  key: string = idempotencyKey(),
): Promise<Call> {
  return call(`/events/${eventId}/orders`, {
    method: 'POST',
    headers: {
      ...CUSTOMER_APP,
      'idempotency-key': key,
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    json: body,
  });
}

export function customerHeaders(token: string): Record<string, string> {
  return { ...CUSTOMER_APP, authorization: `Bearer ${token}` };
}

/** Posts to an order's sub-path as a member, with If-Match when given. */
export function orderAction(
  member: { readonly auth: Record<string, string> },
  eventId: string,
  orderId: string,
  path: string,
  options: { readonly json?: unknown; readonly version?: number; readonly headers?: Record<string, string> } = {},
): Promise<Call> {
  return call(`/events/${eventId}/orders/${orderId}/${path}`, {
    method: 'POST',
    headers: {
      ...member.auth,
      ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
      ...options.headers,
    },
    ...(options.json === undefined ? {} : { json: options.json }),
  });
}

/** A payment by a member. */
export function pay(
  member: { readonly auth: Record<string, string> },
  eventId: string,
  orderId: string,
  json: Record<string, unknown>,
  key: string = idempotencyKey(),
): Promise<Call> {
  return call(`/events/${eventId}/orders/${orderId}/payments`, {
    method: 'POST',
    headers: { ...member.auth, 'idempotency-key': key },
    json,
  });
}

export function version(order: unknown): number {
  const value = field(order, 'version');
  if (typeof value !== 'number') throw new Error('No version');
  return value;
}

export async function getOrder(member: { readonly auth: Record<string, string> }, eventId: string, orderId: string) {
  const result = await call(`/events/${eventId}/orders/${orderId}`, { headers: member.auth });
  expectStatus(result, 200);
  return result.body;
}

// A fake Stripe --------------------------------------------------------------------------------------------------

export interface FakeStripe extends StripePayments {
  readonly intents: {
    id: string;
    amountCents: number;
    kind: 'online' | 'terminal' | 'prepared';
    paymentId: string | undefined;
  }[];
  readonly refunds: { id: string; paymentIntentId: string; amountCents: number; idempotencyKey: string }[];
  readonly cancels: string[];
  /** Prepared intents attached to their payment (their metadata set). */
  readonly attaches: { paymentIntentId: string; orderId: string; paymentId: string; orderNumber?: number }[];
  /** What `cancelIntent` answers (a customer who paid before the cancel: `alreadySucceeded`). */
  cancelOutcome: 'canceled' | 'alreadySucceeded' | 'gone';
  /** Makes the next refunds fail with this problem until reset. */
  failRefunds: boolean;
}

export function fakeStripe(): FakeStripe {
  let n = 0;
  const fake: FakeStripe = {
    intents: [],
    refunds: [],
    cancels: [],
    attaches: [],
    cancelOutcome: 'canceled',
    failRefunds: false,
    createOnlineIntent(input) {
      n += 1;
      const id = `pi_test_${String(n)}`;
      fake.intents.push({ id, amountCents: input.amountCents, kind: 'online', paymentId: input.paymentId });
      return Promise.resolve({ id, clientSecret: `${id}_secret_test`, status: 'requires_payment_method' });
    },
    createTerminalIntent(input) {
      n += 1;
      const id = `pi_test_${String(n)}`;
      fake.intents.push({ id, amountCents: input.amountCents, kind: 'terminal', paymentId: input.paymentId });
      return Promise.resolve({ id, clientSecret: `${id}_secret_test`, status: 'requires_payment_method' });
    },
    createPreparedIntent(input) {
      n += 1;
      const id = `pi_test_${String(n)}`;
      fake.intents.push({ id, amountCents: input.amountCents, kind: 'prepared', paymentId: undefined });
      return Promise.resolve({ id, clientSecret: `${id}_secret_test`, status: 'requires_payment_method' });
    },
    attachIntent(input) {
      fake.attaches.push({
        paymentIntentId: input.paymentIntentId,
        orderId: input.orderId,
        paymentId: input.paymentId,
        ...(input.orderNumber === undefined ? {} : { orderNumber: input.orderNumber }),
      });
      return Promise.resolve();
    },
    retrieveIntent(id) {
      const intent = fake.intents.find((candidate) => candidate.id === id);
      return Promise.resolve({
        id,
        clientSecret: `${id}_secret_test`,
        status: 'requires_payment_method',
        amountReceivedCents: intent?.amountCents ?? 0,
      });
    },
    cancelIntent(id) {
      fake.cancels.push(id);
      return Promise.resolve(fake.cancelOutcome);
    },
    captureIntent(id) {
      return Promise.resolve({ id, clientSecret: `${id}_secret_test`, status: 'succeeded' });
    },
    refund(input) {
      if (fake.failRefunds) return Promise.reject(new Error('Stripe is down'));
      const existing = fake.refunds.find((refund) => refund.idempotencyKey === input.idempotencyKey);
      if (existing !== undefined) return Promise.resolve({ id: existing.id, status: 'succeeded' });
      n += 1;
      const id = `re_test_${String(n)}`;
      fake.refunds.push({
        id,
        paymentIntentId: input.paymentIntentId,
        amountCents: input.amountCents,
        idempotencyKey: input.idempotencyKey,
      });
      return Promise.resolve({ id, status: 'succeeded' });
    },
  };
  setPaymentsGatewayForTests(fake);
  return fake;
}

/** Runs the room's alarm now (the outbox, expiry), until nothing more is due. */
export async function runAlarm(eventId: string): Promise<void> {
  const stub = roomFor(env, eventIdOf(eventId));
  for (let i = 0; i < 5; i += 1) {
    if (!(await runDurableObjectAlarm(stub))) return;
  }
}

/** What W3's webhook sends when a PaymentIntent succeeded. */
export async function stripeSucceeded(eventId: string, paymentIntentId: string, amountCents: number) {
  return callRoom(
    env,
    eventIdOf(eventId),
    'payments.stripeIntentUpdated',
    { paymentIntentId, status: 'succeeded', amountCents },
    { caller: { kind: 'system' } },
  );
}

/** A JSON array as `unknown[]` (an empty one if it isn't an array). */
export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value.map((item: unknown) => item) : [];
}

/** The menu entry with this id in a menu response. */
export function entryIn(menu: unknown, id: string): unknown {
  return list(field(menu, 'entries')).find((entry) => field(entry, 'id') === id);
}

/** The first log entry of a type. */
export function entryOfType(entries: readonly unknown[], type: string): unknown {
  return entries.find((entry) => field(entry, 'type') === type);
}

export function expectProblem(result: Call, status: number, code: string): void {
  expect({ status: result.status, code: field(result.body, 'code') }).toEqual({ status, code });
}
