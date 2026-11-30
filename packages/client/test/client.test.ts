import { http, HttpResponse } from 'msw';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import { exampleId } from '@comandes/contract';
import type { OrderStatus } from '@comandes/domain';

import {
  CALL_DEFAULTS,
  ComandesError,
  type ComandesErrorOf,
  ComandesNetworkError,
  ComandesResponseError,
  createComandesClient,
  isComandesError,
  type MemberTokens,
  type Order,
  type ProblemCodeOrUnknown,
  type UnknownMember,
  type UnknownString,
  type ValidationIssue,
} from '../src/index.ts';
import { BASE, CUSTOMER_TOKEN, EVENT_ID, FAST_RETRY, issuedCustomer, order, problem, useServer } from './fixtures.ts';

const server = useServer();

function customerClient() {
  return createComandesClient({
    baseUrl: BASE,
    clientKey: 'cpk_0123456789abcdefghjkmnpqrstvwxyz',
    auth: { kind: 'customer', token: CUSTOMER_TOKEN },
    retry: FAST_RETRY,
  });
}

/** The error as a `ComandesError` of `code`, or the test fails. */
function expectProblem<const K extends ProblemCodeOrUnknown>(error: unknown, code: K): ComandesErrorOf<K> {
  if (!isComandesError(error, code)) throw new Error(`Expected a ${code} ComandesError`, { cause: error });
  return error;
}

/** Records each request a handler sees. */
function recorder() {
  const requests: Request[] = [];
  return { requests, record: (request: Request) => requests.push(request.clone()) };
}

describe('procedures', () => {
  it('sends the client key and the customer token, and returns the typed output', async () => {
    const { requests, record } = recorder();
    server.use(
      http.get(`${BASE}/health`, ({ request }) => {
        record(request);
        return HttpResponse.json({ status: 'ok', version: '1.0.0' });
      }),
    );
    const health = await customerClient().system.health();
    expect(health).toEqual({ status: 'ok', version: '1.0.0' });
    expect(requests[0]?.headers.get('comandes-client')).toBe('cpk_0123456789abcdefghjkmnpqrstvwxyz');
    expect(requests[0]?.headers.get('authorization')).toBe(`Bearer ${CUSTOMER_TOKEN}`);
    expect(requests[0]?.headers.has('idempotency-key')).toBe(false);
  });

  it('fills in path parameters and the body from the contract', async () => {
    const { requests, record } = recorder();
    server.use(
      http.post(`${BASE}/events/:eventId/customers`, ({ request, params }) => {
        record(request);
        expect(params['eventId']).toBe(EVENT_ID);
        return HttpResponse.json(issuedCustomer, { status: 201 });
      }),
    );
    const customer = await customerClient().customers.create({ params: { eventId: EVENT_ID } });
    expect(customer).toEqual(issuedCustomer);
    expectTypeOf(customer.token).toEqualTypeOf<typeof issuedCustomer.token>();
    expect(requests).toHaveLength(1);
  });

  it('leaves the SSE streams out: they are subscribeEvents()', () => {
    const client = customerClient();
    expect('streams' in client).toBe(false);
    expectTypeOf(client).not.toHaveProperty('streams');
  });
});

describe('validation', () => {
  /** The order as a newer API might send it: a status, a handover kind and a field this version doesn't know. */
  const newer = {
    ...order,
    status: 'onHold',
    handover: { kind: 'locker', locker: 'B3' },
    lines: order.lines.map((line) => ({ ...line, colour: 'blue' })),
    loyaltyPoints: 12,
  };

  function serveNewer() {
    server.use(http.get(`${BASE}/events/:eventId/orders/:orderId`, () => HttpResponse.json(newer)));
  }

  it('is lenient by default: returns what it can parse, keeps what it doesn’t know, and reports it', async () => {
    serveNewer();
    const issues: ValidationIssue[] = [];
    const client = createComandesClient({
      baseUrl: BASE,
      auth: { kind: 'customer', token: CUSTOMER_TOKEN },
      onValidationIssue: (issue) => issues.push(issue),
    });
    const result = await client.orders.get({ params: { eventId: EVENT_ID, orderId: order.id } });

    expect(result.status).toBe('onHold');
    expect(result.handover).toEqual({ kind: 'unknown', raw: { kind: 'locker', locker: 'B3' } });
    // Everything else is parsed as usual: unknown fields are dropped, as they always were.
    expect(result.lines).toEqual(order.lines);
    expect(result.money).toEqual(order.money);
    expect('loyaltyPoints' in result).toBe(false);

    expect(issues).toHaveLength(1);
    expect(issues[0]?.source).toBe('orders.get');
    expect(issues[0]?.received).toEqual(newer);
    expect(issues[0]?.issues.map((issue) => issue.path)).toEqual(expect.arrayContaining([['status']]));
  });

  it('widens enums and unions in the types, and still narrows on the known members', () => {
    expectTypeOf<Order['status']>().toEqualTypeOf<OrderStatus | UnknownString>();
    expectTypeOf<Extract<Order['handover'], { kind: 'unknown' }>>().toEqualTypeOf<UnknownMember<'kind'>>();
    const handover = (value: Order['handover']): string => {
      switch (value.kind) {
        case 'delivery':
          return value.destination.kind === 'table' ? value.destination.tableLabel : 'place';
        case 'pickup':
        case 'onTheSpot':
          return value.kind;
        case 'unknown':
          expectTypeOf(value.raw).toEqualTypeOf<unknown>();
          return 'newer';
      }
    };
    expect(handover({ kind: 'pickup' })).toBe('pickup');
    // A field that isn't an enum or a union keeps its exact type.
    expectTypeOf<Order['money']['dueCents']>().toEqualTypeOf<typeof order.money.dueCents>();
  });

  it('throws in strict mode, for tests and CI, and still reports', async () => {
    serveNewer();
    const onValidationIssue = vi.fn();
    const client = createComandesClient({ baseUrl: BASE, validation: 'strict', onValidationIssue });
    const error: unknown = await client.orders
      .get({ params: { eventId: EVENT_ID, orderId: order.id } })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ComandesResponseError);
    expect(error instanceof ComandesResponseError ? error.issues.length : 0).toBeGreaterThan(0);
    expect(onValidationIssue).toHaveBeenCalledTimes(1);
  });

  it('warns on the console in dev builds', async () => {
    serveNewer();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const client = createComandesClient({ baseUrl: BASE, devWarnings: true });
      await client.orders.get({ params: { eventId: EVENT_ID, orderId: order.id } });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('orders.get');

      warn.mockClear();
      await createComandesClient({ baseUrl: BASE }).orders.get({ params: { eventId: EVENT_ID, orderId: order.id } });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('keeps a known problem code whose members are newer, unless strict', async () => {
    server.use(
      http.post(`${BASE}/events/:eventId/orders/:orderId/cancel`, () =>
        problem('invalidTransition', { orderStatus: 'onHold', command: 'cancel' }),
      ),
    );
    const onValidationIssue = vi.fn();
    const call = (validation: 'lenient' | 'strict') =>
      createComandesClient({ baseUrl: BASE, validation, onValidationIssue })
        .orders.cancel({ params: { eventId: EVENT_ID, orderId: order.id } }, { ifMatch: order })
        .catch((caught: unknown) => caught);

    const lenient = expectProblem(await call('lenient'), 'invalidTransition');
    expect(lenient.problem.orderStatus).toBe('onHold');
    expectTypeOf(lenient.problem.orderStatus).toEqualTypeOf<OrderStatus | UnknownString>();
    expect(onValidationIssue).toHaveBeenCalledWith(expect.objectContaining({ source: 'problem' }));

    const strict = expectProblem(await call('strict'), 'unknown');
    expect(strict.status).toBe(409);
  });
});

describe('Idempotency-Key', () => {
  it('sends one on unsafe calls, the same on every retry, and a new one per call', async () => {
    const keys: (string | null)[] = [];
    let attempts = 0;
    server.use(
      http.post(`${BASE}/events/:eventId/customers`, ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        attempts += 1;
        if (attempts === 1) return HttpResponse.error();
        if (attempts === 2) return problem('paymentProviderUnavailable', {}, { headers: { 'retry-after': '0' } });
        return HttpResponse.json(issuedCustomer, { status: 201 });
      }),
    );
    const client = customerClient();
    await client.customers.create({ params: { eventId: EVENT_ID } });
    expect(keys).toHaveLength(3);
    expect(keys[0]).toMatch(/^"[0-9a-f-]{36}"$/u);
    expect(new Set(keys).size).toBe(1);

    await client.customers.create({ params: { eventId: EVENT_ID } });
    expect(keys[3]).not.toBe(keys[0]);
  });

  it('reuses a stored key for a queued mutation', async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post(`${BASE}/events/:eventId/customers`, ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        return HttpResponse.json(issuedCustomer, { status: 201 });
      }),
    );
    const key = '0b6c4b1e-6d0f-4a8e-9f57-2f1d2d1c9a10';
    await customerClient().customers.create({ params: { eventId: EVENT_ID } }, { idempotencyKey: key });
    await customerClient().customers.create({ params: { eventId: EVENT_ID } }, { idempotencyKey: key });
    expect(keys).toEqual([`"${key}"`, `"${key}"`]);
  });

  it('waits and sends the same request again while the first is still in progress (409)', async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post(`${BASE}/events/:eventId/customers`, ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        return keys.length === 1
          ? problem('idempotencyKeyInUse', {}, { headers: { 'retry-after': '0' } })
          : HttpResponse.json(issuedCustomer, { status: 201 });
      }),
    );
    await customerClient().customers.create({ params: { eventId: EVENT_ID } });
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it('never retries a key reused for a different request (422)', async () => {
    let attempts = 0;
    server.use(
      http.post(`${BASE}/events/:eventId/customers`, () => {
        attempts += 1;
        return problem('idempotencyKeyReused');
      }),
    );
    await expect(customerClient().customers.create({ params: { eventId: EVENT_ID } })).rejects.toMatchObject({
      code: 'idempotencyKeyReused',
      status: 422,
    });
    expect(attempts).toBe(1);
  });
});

describe('retries', () => {
  it('honours Retry-After on 429', async () => {
    const times: number[] = [];
    server.use(
      http.get(`${BASE}/health`, () => {
        times.push(Date.now());
        return times.length === 1
          ? problem('rateLimited', { retryAfterSeconds: 1 }, { headers: { 'retry-after': '1' } })
          : HttpResponse.json({ status: 'ok', version: '1' });
      }),
    );
    await customerClient().system.health();
    expect(times).toHaveLength(2);
    expect((times[1] ?? 0) - (times[0] ?? 0)).toBeGreaterThanOrEqual(950);
  });

  it('gives up at once when Retry-After is longer than it waits for', async () => {
    let attempts = 0;
    server.use(
      http.get(`${BASE}/health`, () => {
        attempts += 1;
        return problem('rateLimited', { retryAfterSeconds: 120 }, { headers: { 'retry-after': '120' } });
      }),
    );
    const error: unknown = await customerClient()
      .system.health()
      .catch((caught: unknown) => caught);
    expect(attempts).toBe(1);
    const rateLimited = expectProblem(error, 'rateLimited');
    expect(rateLimited.retryAfterMs).toBe(120_000);
    expect(rateLimited.problem.retryAfterSeconds).toBe(120);
  });

  it('retries network errors with backoff, then throws a ComandesNetworkError', async () => {
    let attempts = 0;
    server.use(
      http.get(`${BASE}/health`, () => {
        attempts += 1;
        return HttpResponse.error();
      }),
    );
    await expect(customerClient().system.health()).rejects.toBeInstanceOf(ComandesNetworkError);
    expect(attempts).toBe(1 + FAST_RETRY.retries);
  });

  it('counts a slow answer as a network error', async () => {
    server.use(
      http.get(`${BASE}/health`, async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return HttpResponse.json({ status: 'ok', version: '1' });
      }),
    );
    const error: unknown = await customerClient()
      .system.health(undefined, { timeoutMs: 20, retry: false })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ComandesNetworkError);
    expect(error instanceof ComandesNetworkError && error.timedOut).toBe(true);
  });

  it('never retries featureDisabled: the feature is off, so it fails at once', async () => {
    let attempts = 0;
    server.use(
      http.post(`${BASE}/events/:eventId/orders/:orderId/online-payment`, () => {
        attempts += 1;
        return problem('featureDisabled', { feature: 'onlinePayments' }, { headers: { 'retry-after': '0' } });
      }),
    );
    const error: unknown = await customerClient()
      .payments.createOnline({ params: { eventId: EVENT_ID, orderId: order.id } })
      .catch((caught: unknown) => caught);
    expect(expectProblem(error, 'featureDisabled').problem.feature).toBe('onlinePayments');
    expect(attempts).toBe(1);
  });

  it('stops when the call is cancelled', async () => {
    server.use(http.get(`${BASE}/health`, () => HttpResponse.error()));
    const controller = new AbortController();
    const call = customerClient().system.health(undefined, { signal: controller.signal, retry: { baseDelayMs: 1000 } });
    controller.abort(new Error('left the screen'));
    await expect(call).rejects.toThrow('left the screen');
  });
});

describe('errors', () => {
  it('types problem+json by code, with its extension members', async () => {
    const menuEntryId = exampleId('menuEntry');
    server.use(
      http.post(`${BASE}/events/:eventId/orders`, () =>
        problem('soldOut', { menuEntryId, remaining: 1, requested: 2 }, { detail: 'Només en queda 1' }),
      ),
    );
    const error: unknown = await customerClient()
      .orders.create({
        params: { eventId: EVENT_ID },
        body: {
          lines: [{ kind: 'menuEntry', menuEntryId, variantId: exampleId('variant'), optionIds: [], quantity: 2 }],
          handover: { kind: 'pickup' },
          paymentChoice: 'atHandover',
          expectedTotalCents: 600,
        },
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ComandesError);
    const soldOut = expectProblem(error, 'soldOut');
    expect(soldOut.status).toBe(409);
    expect(soldOut.type).toBe('https://comandes.barrakudesbegur.org/problems/sold-out');
    expect(soldOut.detail).toBe('Només en queda 1');
    expect(soldOut.is('priceChanged')).toBe(false);
    expectTypeOf(soldOut.problem.remaining).toEqualTypeOf<number>();
    expect(soldOut.problem.remaining).toBe(1);
    expect(soldOut.problem.menuEntryId).toBe(menuEntryId);
  });

  it('keeps an error it doesn’t know as `unknown`, with the HTTP status', async () => {
    server.use(
      http.get(
        `${BASE}/health`,
        () => new HttpResponse('<html>Bad gateway</html>', { status: 500, headers: { 'content-type': 'text/html' } }),
      ),
    );
    const error: unknown = await customerClient()
      .system.health()
      .catch((caught: unknown) => caught);
    const unknown = expectProblem(error, 'unknown');
    expect(unknown.status).toBe(500);
    expect(unknown.problem.body).toBe('<html>Bad gateway</html>');
  });
});

describe('deadlines for changes', () => {
  it('are 15 s for the whole call, 6 s per attempt, and none for a GET', () => {
    expect(CALL_DEFAULTS).toEqual({ timeoutMs: 20_000, unsafeTimeoutMs: 6000, deadlineMs: 15_000, minAttemptMs: 1000 });
  });

  it('gives a POST a deadline across its retries, each attempt with the same key', async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post(`${BASE}/events/:eventId/customers`, async ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        // A stuck connection: no answer until the client gives up on this attempt.
        await new Promise((resolve) => {
          request.signal.addEventListener('abort', resolve, { once: true });
          setTimeout(resolve, 2000);
        });
        return HttpResponse.error();
      }),
    );
    const client = createComandesClient({
      baseUrl: BASE,
      retry: { retries: 10, baseDelayMs: 1, maxDelayMs: 4 },
      unsafeTimeoutMs: 100,
      deadlineMs: 350,
    });
    const startedAt = Date.now();
    const error: unknown = await client.customers
      .create({ params: { eventId: EVENT_ID } })
      .catch((caught: unknown) => caught);
    const took = Date.now() - startedAt;

    expect(error).toBeInstanceOf(ComandesNetworkError);
    expect(error instanceof ComandesNetworkError && error.timedOut).toBe(true);
    expect(took).toBeGreaterThanOrEqual(300);
    expect(took).toBeLessThan(900);
    expect(keys.length).toBeGreaterThanOrEqual(3);
    expect(keys.length).toBeLessThanOrEqual(4);
    expect(new Set(keys).size).toBe(1);
  });

  it('doesn’t wait for a Retry-After that ends after the deadline', async () => {
    let attempts = 0;
    server.use(
      http.post(`${BASE}/events/:eventId/customers`, () => {
        attempts += 1;
        return problem('paymentProviderUnavailable', { retryAfterSeconds: 2 }, { headers: { 'retry-after': '2' } });
      }),
    );
    const startedAt = Date.now();
    const error: unknown = await customerClient()
      .customers.create({ params: { eventId: EVENT_ID } }, { deadlineMs: 1000 })
      .catch((caught: unknown) => caught);
    expect(expectProblem(error, 'paymentProviderUnavailable').retryAfterMs).toBe(2000);
    expect(attempts).toBe(1);
    expect(Date.now() - startedAt).toBeLessThan(500);
  });
});

describe('call options', () => {
  it('sends If-Match, Comandes-Acting-Member and Comandes-Approval', async () => {
    const { requests, record } = recorder();
    server.use(
      http.post(`${BASE}/events/:eventId/orders/:orderId/cancel`, ({ request }) => {
        record(request);
        return HttpResponse.json(order);
      }),
    );
    const client = createComandesClient({
      baseUrl: BASE,
      auth: {
        kind: 'member',
        tokens: { get: () => ({ accessToken: 'mat_a', refreshToken: 'rtk_a' }), set: () => undefined },
      },
    });
    const result = await client.orders.cancel(
      { params: { eventId: EVENT_ID, orderId: order.id }, body: { reason: 'Error' } },
      { ifMatch: order, actingMember: exampleId('member'), approval: 'apr_0123456789abcdefghjkmnpqrstvwxyz' },
    );
    expectTypeOf(result).toEqualTypeOf<Order>();
    const headers = requests[0]?.headers;
    expect(headers?.get('if-match')).toBe('"3"');
    expect(headers?.get('comandes-acting-member')).toBe(exampleId('member'));
    expect(headers?.get('comandes-approval')).toBe('apr_0123456789abcdefghjkmnpqrstvwxyz');
    expect(headers?.get('authorization')).toBe('Bearer mat_a');
    expect(headers?.get('idempotency-key')).toMatch(/^".+"$/u);

    // If-Match is required where the contract requires it.
    // @ts-expect-error -- cancelling an order needs `ifMatch`.
    const missing = () => client.orders.cancel({ params: { eventId: EVENT_ID, orderId: order.id } });
    expectTypeOf(missing).toBeFunction();
  });

  it('checks at run time that If-Match is there where the contract requires it, before sending anything', async () => {
    let sent = 0;
    server.use(
      http.post(`${BASE}/events/:eventId/orders/:orderId/cancel`, () => {
        sent += 1;
        return HttpResponse.json(order);
      }),
    );
    const client = customerClient();
    // @ts-expect-error -- what a JavaScript caller (or a cast) can do: leave `ifMatch` out.
    const missing: Promise<unknown> = client.orders.cancel({ params: { eventId: EVENT_ID, orderId: order.id } });
    await expect(missing).rejects.toThrow(/orders\.cancel needs `ifMatch`/u);
    await expect(missing).rejects.toBeInstanceOf(TypeError);
    expect(sent).toBe(0);

    // A procedure whose If-Match is optional, or that has none, is fine without it.
    server.use(http.get(`${BASE}/health`, () => HttpResponse.json({ status: 'ok', version: '1' })));
    await expect(client.system.health()).resolves.toBeDefined();
  });

  it('sends the shared device’s acting member on unsafe calls only', async () => {
    const { requests, record } = recorder();
    server.use(
      http.get(`${BASE}/health`, ({ request }) => {
        record(request);
        return HttpResponse.json({ status: 'ok', version: '1' });
      }),
      http.post(`${BASE}/events/:eventId/customers`, ({ request }) => {
        record(request);
        return HttpResponse.json(issuedCustomer, { status: 201 });
      }),
    );
    const client = createComandesClient({ baseUrl: BASE, actingMember: () => exampleId('member') });
    await client.system.health();
    await client.customers.create({ params: { eventId: EVENT_ID } });
    expect(requests[0]?.headers.has('comandes-acting-member')).toBe(false);
    expect(requests[1]?.headers.get('comandes-acting-member')).toBe(exampleId('member'));
  });
});

describe('member sessions', () => {
  it('refreshes once on a 401, for every request waiting on it, and retries', async () => {
    let tokens: MemberTokens | undefined = { accessToken: 'mat_old', refreshToken: 'rtk_old' };
    const set = vi.fn((next: MemberTokens | undefined) => {
      tokens = next;
    });
    let refreshes = 0;
    const bodies: unknown[] = [];
    server.use(
      http.get(`${BASE}/health`, ({ request }) =>
        request.headers.get('authorization') === 'Bearer mat_new'
          ? HttpResponse.json({ status: 'ok', version: '1' })
          : problem('unauthorized'),
      ),
      http.post(`${BASE}/auth/refresh`, async ({ request }) => {
        refreshes += 1;
        bodies.push(await request.json());
        return HttpResponse.json({
          transport: 'bearer',
          accessToken: 'mat_0123456789abcdefghjkmnpqrstvwxyz',
          refreshToken: 'rtk_0123456789abcdefghjkmnpqrstvwxyz',
          ...SESSION_TIMES,
        });
      }),
    );
    // The refresh hands out real-looking tokens; the store maps them to the short names the handler checks.
    const client = createComandesClient({
      baseUrl: BASE,
      auth: {
        kind: 'member',
        tokens: {
          get: () => tokens,
          set: (next) => {
            set(next);
            if (next !== undefined) tokens = { accessToken: 'mat_new', refreshToken: next.refreshToken };
          },
        },
      },
    });
    await Promise.all([client.system.health(), client.system.health(), client.system.health()]);
    expect(refreshes).toBe(1);
    expect(bodies).toEqual([{ refreshToken: 'rtk_old' }]);
    expect(set).toHaveBeenCalledTimes(1);
  });

  it('ends the session when the refresh is refused', async () => {
    const set = vi.fn();
    server.use(
      http.get(`${BASE}/health`, () => problem('unauthorized')),
      http.post(`${BASE}/auth/refresh`, () => problem('unauthorized')),
    );
    const client = createComandesClient({
      baseUrl: BASE,
      auth: { kind: 'member', tokens: { get: () => ({ accessToken: 'mat_a', refreshToken: 'rtk_a' }), set } },
    });
    await expect(client.system.health()).rejects.toMatchObject({ code: 'unauthorized', status: 401 });
    expect(set).toHaveBeenCalledWith(undefined);
  });

  it('uses the cookie on the web: credentials included, and Comandes-CSRF', async () => {
    const seen: RequestInit[] = [];
    const client = createComandesClient({
      baseUrl: BASE,
      auth: { kind: 'memberCookie' },
      fetch: (url, init) => {
        seen.push(init);
        return Promise.resolve(Response.json({ status: 'ok', version: '1' }));
      },
    });
    await client.system.health();
    expect(seen[0]?.credentials).toBe('include');
    expect(new Headers(seen[0]?.headers).get('comandes-csrf')).toBe('1');
    expect(new Headers(seen[0]?.headers).has('authorization')).toBe(false);
  });

  it('authenticates a server with its secret key', async () => {
    const { requests, record } = recorder();
    server.use(
      http.get(`${BASE}/events/:eventId/orders/:orderId`, ({ request }) => {
        record(request);
        return HttpResponse.json(order);
      }),
    );
    const client = createComandesClient({
      baseUrl: BASE,
      auth: { kind: 'secret', secretKey: 'csk_0123456789abcdefghjkmnpqrstvwxyz' },
    });
    await client.orders.get({ params: { eventId: EVENT_ID, orderId: order.id } });
    expect(requests[0]?.headers.get('authorization')).toBe('Bearer csk_0123456789abcdefghjkmnpqrstvwxyz');
  });
});

/** The rest of a bearer `Session`: the times, the member and the device. */
const SESSION_TIMES = {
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

describe('unreadable responses', () => {
  it('turns a success body that isn’t JSON into a ComandesResponseError, without retrying', async () => {
    let attempts = 0;
    server.use(
      http.get(`${BASE}/health`, () => {
        attempts += 1;
        return new HttpResponse('{not json', { headers: { 'content-type': 'application/json' } });
      }),
    );
    await expect(customerClient().system.health()).rejects.toBeInstanceOf(ComandesResponseError);
    expect(attempts).toBe(1);
  });
});
