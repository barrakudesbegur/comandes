import { getResponse, HttpResponse, RequestHandler } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll } from 'vitest';

import { EXAMPLE_TIME, exampleId, IssuedCustomer, Order, PROBLEMS, toProblemBody } from '@comandes/contract';
import type { ProblemCode } from '@comandes/domain';

import type { FetchLike } from '../src/index.ts';

export const BASE = 'https://api.test/v1';
export const EVENT_ID = exampleId('event');
export const CUSTOMER_TOKEN = 'ct_0123456789abcdefghjkmnpqrstvwxyz';
export const STREAM_TICKET = 'stk_0123456789abcdefghjkmnpqrstvwxyz';
export const AT = EXAMPLE_TIME;

export const issuedCustomer = IssuedCustomer.parse({
  customerId: exampleId('customer'),
  token: CUSTOMER_TOKEN,
  // The contract's first test vector: this customer at exampleId('event'), signed with cpr_0123…xyz.
  customerProof: 'JQQzlrCbqG426jfYIugCbXZ80UmNcHx2SxZ6pcDbIx8',
});

export const order = Order.parse({
  id: exampleId('order'),
  eventId: EVENT_ID,
  number: 12,
  status: 'placed',
  channel: 'customer',
  customerId: exampleId('customer'),
  handover: { kind: 'pickup' },
  paymentChoice: 'atHandover',
  lines: [
    {
      id: exampleId('line'),
      kind: 'menuEntry',
      menuEntryId: exampleId('menuEntry'),
      productId: exampleId('product'),
      productName: 'Cervesa',
      variantId: exampleId('variant'),
      options: [],
      lineName: { one: 'Cervesa', other: 'Cerveses' },
      otherPicks: [],
      unitPriceCents: 300,
      quantity: 2,
      totalCents: 600,
      vatRate: 10,
      alcohol: true,
      stationId: exampleId('station'),
    },
  ],
  tickets: [{ stationId: exampleId('station'), status: 'preparing', lineIds: [exampleId('line')] }],
  paymentState: 'unpaid',
  refunded: false,
  money: {
    itemsCents: 600,
    giveAwayCents: 0,
    dueCents: 600,
    paidCents: 0,
    balanceCents: 600,
    refundedCents: 0,
    pendingCents: 0,
    vat: [],
  },
  payments: [],
  refunds: [],
  createdAt: AT,
  autoClosed: false,
  updatedAt: AT,
  seq: 10,
  version: 3,
});

/** A problem+json response, as the Worker encodes it. */
export function problem(
  code: ProblemCode,
  data: Record<string, unknown> = {},
  init: { readonly headers?: Record<string, string>; readonly detail?: string } = {},
): HttpResponse<string> {
  const { status, title } = PROBLEMS[code];
  const body = toProblemBody({ code, status, message: init.detail ?? title, data }, { instance: '/v1/test' });
  return new HttpResponse(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/problem+json', ...init.headers },
  });
}

/** An msw server for the test file, failing on any request nobody handles. */
export function useServer(): ReturnType<typeof setupServer> {
  const server = setupServer();
  beforeAll(() => {
    server.listen({ onUnhandledFrame: 'error' });
  });
  afterEach(() => {
    server.resetHandlers();
  });
  afterAll(() => {
    server.close();
  });
  return server;
}

/** Fast retries and reconnects, so tests don't wait. */
export const FAST_RETRY = { retries: 3, baseDelayMs: 1, maxDelayMs: 4 } as const;
export const FAST_RECONNECT = { baseDelayMs: 1, maxDelayMs: 4 } as const;

/**
 * A fetch that answers from the msw handlers in-process, with no sockets, and that errors the body when its signal
 * aborts, as a real fetch does. For the streaming tests: msw's Node interceptor emulates sockets, and undici trips
 * an internal assertion when a streaming response it aborted is torn down later.
 */
export function inProcessFetch(server: ReturnType<typeof setupServer>): FetchLike {
  return async (url, init) => {
    const request = new Request(url, init);
    const handlers = server.listHandlers().filter((handler) => handler instanceof RequestHandler);
    const response = await getResponse(handlers, request);
    if (response === undefined) throw new TypeError(`No handler for ${request.method} ${url}`);
    if (response.type === 'error') throw new TypeError('Failed to fetch');
    const { signal } = init;
    if (response.body === null || signal === undefined || signal === null) return response;
    const source = response.body.getReader();
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    const onAbort = (): void => {
      const reason: unknown = signal.reason;
      controller?.error(reason);
      source.cancel(reason).catch(() => undefined);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const body = new ReadableStream<Uint8Array>({
      start: (c) => {
        controller = c;
      },
      pull: async (c) => {
        const { value, done } = await source.read();
        if (done) {
          signal.removeEventListener('abort', onAbort);
          c.close();
        } else {
          c.enqueue(value);
        }
      },
      cancel: async (reason: unknown) => {
        signal.removeEventListener('abort', onAbort);
        await source.cancel(reason);
      },
    });
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}

/** The rest of a bearer `Session`: the times, the member and the device. */
export const SESSION_TIMES = {
  accessExpiresAt: '2026-12-27T20:15:00.000Z',
  refreshExpiresAt: '2027-01-26T20:00:00.000Z',
  member: {
    id: exampleId('member'),
    email: 'member@example.org',
    name: 'Membre de prova',
    shortName: 'Membre',
    kind: 'barrakudes',
    admin: false,
    status: 'active',
    hasPin: true,
    pinLocked: false,
  },
  device: { id: exampleId('device'), kind: 'personal' },
};
