import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';

import { createComandesClient } from '@comandes/client';
import {
  CollaboratorInput,
  EventId as EventIdSchema,
  GiveAwayInput,
  BoardChange,
  MenuEntryPatch,
  Order as OrderSchema,
  OrderCreateInput,
  PaymentId as PaymentIdSchema,
  PaymentInput,
} from '@comandes/contract';
import {
  DEFAULT_CUSTOMER_RATE_LIMITS,
  DEFAULT_ASK_CASH_AMOUNT,
  DEFAULT_PAY_FIRST,
  UNPAID_ORDER_CEILING,
  DEFAULT_VAT_RATE,
  parseId,
  type EventId,
  type OrderId,
  DEFAULT_TABLE_LINK_TEMPLATE,
} from '@comandes/domain';

import { keys, queryClient, upsertOrder, type Api, type Event } from '@/api';
// The fake wraps its client like src/api/client.ts does, so it answers with the same strict types.
import { strictClient } from '@/api/strict';

import { fakeMemberId } from './fake-ids.ts';
import { fakeVenueMap } from './fake-menu.ts';
import { FakeProblem, FakeRoom, type FakeReply } from './fake-orders.ts';

/**
 * The selling fake, msw-style: a `fetch` that answers the contract's routes from an in-memory FakeRoom, handed to the
 * same typed client the app uses (`createComandesClient({ fetch })`). Requests and responses are the real ones, so
 * the client checks every answer against the contract, and switching to the real API changes nothing above
 * `sellingApi()`. It also plays the live socket: the pay QR gets paid by a pretend customer after a few seconds, and
 * stock changes reach the menu, both written into the query cache as `order.upserted` and `menu.entry_updated` would.
 *
 * Dev only (data/source.ts). The orders it makes never reach the API.
 */

const BASE = 'https://fake.comandes.invalid/v1';
/** How long the pretend customer takes to pay the QR. */
const QR_PAY_DELAY_MS = 6000;
/** How long the pretend bar takes to prepare an on-the-spot order. */
const BAR_DELAY_MS = 9000;

const rooms = new Map<EventId, FakeRoom>();

function room(eventId: EventId): FakeRoom {
  let found = rooms.get(eventId);
  if (found === undefined) {
    found = new FakeRoom({ eventId });
    rooms.set(eventId, found);
  }
  return found;
}

function json(reply: FakeReply, headers: Record<string, string> = {}): Response {
  const problem = reply.status >= 400;
  return new Response(reply.status === 204 ? null : JSON.stringify(reply.body), {
    status: reply.status,
    headers: { 'content-type': problem ? 'application/problem+json' : 'application/json', ...headers },
  });
}

/** Header values are Structured Field strings: `"abc"` → `abc`. */
function unquote(value: string | null): string | undefined {
  if (value === null) return undefined;
  return value.replace(/^"(.*)"$/u, '$1');
}

function readBody(init: RequestInit): unknown {
  return typeof init.body === 'string' && init.body !== '' ? JSON.parse(init.body) : undefined;
}

function event(eventId: EventId): Event {
  const now = new Date().toISOString();
  return {
    id: eventId,
    slug: 'quina-2026',
    name: 'Quina Musical 2026',
    tableLinkTemplate: DEFAULT_TABLE_LINK_TEMPLATE,
    status: 'open',
    timeZone: 'Europe/Madrid',
    currency: 'eur',
    defaultVatRate: DEFAULT_VAT_RATE,
    customerOrdering: { paused: false },
    unpaidOrderLimits: UNPAID_ORDER_CEILING,
    payFirst: DEFAULT_PAY_FIRST,
    askCashAmount: DEFAULT_ASK_CASH_AMOUNT,
    notices: {
      ageRestriction: 'No venem alcohol a menors de 18 anys.',
      noWithdrawal: 'No hi ha dret de desistiment.',
      notAnInvoice: 'Això no és una factura.',
    },
    stripe: {
      publishableKey: 'pk_test_fake',
      livemode: false,
      captureMethod: 'automatic_async',
      paymentMethodConfiguration: 'pmc_fake',
    },
    customerRateLimits: DEFAULT_CUSTOMER_RATE_LIMITS,
    managerIds: [fakeMemberId],
    onlinePayments: { provider: 'stripe', available: ['stripe'] },
    createdAt: now,
    updatedAt: now,
  };
}

function venueMap(): unknown {
  return { ...fakeVenueMap(), version: 1 };
}

/** Writes what the socket would have sent: the order, and the menu and stock items after a stock change. */
function broadcast(target: FakeRoom, orderId: OrderId | undefined): void {
  queryClient.setQueryData(keys.event.menu(target.eventId), target.menu);
  queryClient.setQueryData(keys.event.stockItems(target.eventId), [...target.stockItems]);
  queryClient.setQueryData(keys.event.collaborators(target.eventId), target.collaborators);
  if (orderId !== undefined) upsertOrder(queryClient, target.view(orderId));
}

function route(method: string, path: string, init: RequestInit, headers: Headers): Response {
  const parts = path.split('/').filter((part) => part !== '');
  const key = unquote(headers.get('idempotency-key'));
  if (parts[0] === 'terminal' && parts[1] === 'connection-token') {
    return json({ status: 200, body: { secret: 'pst_test_fake' } });
  }
  if (parts[0] !== 'events') return json({ status: 404, body: { code: 'notFound' } });
  const eventId = EventIdSchema.parse(parts[1]);
  const here = room(eventId);
  const [, , resource, id, action, subId, subAction] = parts;

  if (method === 'GET' && resource === 'settings') return json({ status: 200, body: event(eventId) });
  if (method === 'GET' && resource === 'menu' && id === undefined) return json({ status: 200, body: here.menu });
  if (method === 'PUT' && resource === 'menu' && id === 'board') {
    const { device, version, rows } = BoardChange.parse(readBody(init));
    return json(here.idempotent(key, () => here.saveBoard(device, { version: version + 1, rows })));
  }
  if (method === 'PATCH' && resource === 'menu' && id === 'entries' && action !== undefined) {
    const { sortOrder } = MenuEntryPatch.parse(readBody(init));
    const entryId = parseId('menuEntry', action);
    if (sortOrder !== undefined && entryId !== undefined) {
      return json(here.idempotent(key, () => here.moveEntry(entryId, sortOrder)));
    }
  }
  if (method === 'GET' && resource === 'tables') return json({ status: 200, body: here.tables });
  if (method === 'GET' && resource === 'stock-items') return json({ status: 200, body: { items: here.stockItems } });
  if (method === 'GET' && resource === 'collaborators') {
    return json({ status: 200, body: { items: here.collaborators } });
  }
  if (method === 'GET' && resource === 'roster') {
    return json({
      status: 200,
      body: { members: [{ id: fakeMemberId, shortName: 'Tu', name: 'Tu', manager: true, hasPin: true }] },
    });
  }
  if (method === 'POST' && resource === 'collaborators' && id === undefined) {
    const body = CollaboratorInput.parse(readBody(init));
    const reply = here.idempotent(key, () => here.createCollaborator(body));
    broadcast(here, undefined);
    return json(reply);
  }
  if (method === 'GET' && resource === 'venue-map') return json({ status: 200, body: venueMap() }, { etag: '"1"' });
  if (method === 'GET' && resource === 'terminal') {
    return json({
      status: 200,
      body: {
        locationId: 'tml_fake',
        tapToPay: { kind: 'disabled', reason: Platform.OS === 'web' ? 'unsupportedPlatform' : 'switchedOff' },
      },
    });
  }
  if (resource !== 'orders') return json({ status: 404, body: { code: 'notFound' } });

  if (method === 'POST' && id === undefined) {
    const body = OrderCreateInput.parse(readBody(init));
    const reply = here.idempotent(key, () => here.createOrder(body));
    const created = reply.body;
    if (reply.status < 300 && typeof created === 'object' && created !== null && 'order' in created) {
      broadcast(here, undefined);
      const id = OrderSchema.safeParse(created.order);
      // On the spot with lines for the bar: the pretend bar marks them ready after a while, and it hands over.
      if (id.success && id.data.handover.kind === 'onTheSpot' && id.data.status === 'placed') {
        const orderId = id.data.id;
        setTimeout(() => {
          here.finishOnTheSpot(orderId);
          broadcast(here, orderId);
        }, BAR_DELAY_MS);
      }
    }
    return json(reply);
  }
  const orderId = parseId('order', id);
  if (orderId === undefined) return json({ status: 404, body: { code: 'notFound' } });

  if (method === 'GET' && action === undefined) return json({ status: 200, body: here.view(orderId) });
  if (method === 'POST' && action === 'payments' && subId === undefined) {
    const body = PaymentInput.parse(readBody(init));
    const reply = here.idempotent(key, () => here.createPayment(orderId, body));
    if (reply.status < 300) broadcast(here, orderId);
    return json(reply);
  }
  if (method === 'POST' && action === 'payments' && subAction === 'cancel') {
    const paymentId = PaymentIdSchema.parse(subId);
    const reply = here.cancelPayment(orderId, paymentId);
    broadcast(here, orderId);
    return json(reply);
  }
  if (method === 'POST' && action === 'lines' && subAction === 'give-away' && subId !== undefined) {
    const body = GiveAwayInput.parse(readBody(init));
    const version = Number(unquote(headers.get('if-match')));
    const reply = here.idempotent(key, () =>
      here.giveAwayLine(orderId, subId, body, Number.isFinite(version) ? version : undefined),
    );
    if (reply.status < 300) broadcast(here, orderId);
    return json(reply);
  }
  if (method === 'POST' && action === 'pay-link') {
    const order = here.view(orderId);
    if (order.money.balanceCents <= 0) throw new FakeProblem({ code: 'invalidTransition', status: 409, data: {} });
    setTimeout(() => {
      here.payByLink(orderId);
      broadcast(here, orderId);
    }, QR_PAY_DELAY_MS);
    const token = `ptk_${randomUUID().replaceAll('-', '')}`;
    return json({
      status: 201,
      body: {
        payToken: token,
        url: `https://comandes.barrakudesbegur.org/quina-2026/pagar/${token}`,
        expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
      },
    });
  }
  return json({ status: 404, body: { code: 'notFound' } });
}

async function fakeFetch(url: string, init: RequestInit): Promise<Response> {
  // A beat of latency, so pending states show as they would on a phone.
  await new Promise((resolve) => setTimeout(resolve, 120));
  const parsed = new URL(url);
  const path = parsed.pathname.replace(/^\/v1/u, '');
  const headers = new Headers(init.headers);
  try {
    return route((init.method ?? 'GET').toUpperCase(), path, init, headers);
  } catch (error) {
    if (error instanceof FakeProblem) return json(error.reply);
    return json({
      status: 422,
      body: { type: 'about:blank', title: String(error), status: 422, code: 'validation', issues: [] },
    });
  }
}

export function createFakeApi(): Api {
  return strictClient(
    createComandesClient({
      baseUrl: BASE,
      fetch: fakeFetch,
      auth: { kind: 'memberCookie' },
      retry: false,
      newIdempotencyKey: randomUUID,
    }),
  );
}
