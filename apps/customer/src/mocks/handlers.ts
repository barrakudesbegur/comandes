import { type DefaultBodyType, delay, http, HttpResponse, type PathParams } from 'msw';
import type { z } from 'zod';

import {
  BizumRequest,
  BizumRequestInput,
  CardForm,
  CardFormPayment,
  CardFormPaymentInput,
  HandoverPaymentInput,
  isProblemCode,
  Menu,
  OnlinePayment,
  Order,
  OrderCreated,
  OrderCreateInput,
  Organization,
  PayAtHandoverInput,
  PayLink,
  PayLinkCardFormInput,
  PaymentRedirect,
  PaymentRedirectInput,
  PROBLEMS,
  PublicEvent,
  PushSubscriptionInput,
  SavedCardPayment,
  SavedCardPaymentInput,
  SavedCardState,
  Tables,
  UpcomingEvents,
} from '@comandes/contract';
import { isUpcoming, type ProblemCode } from '@comandes/domain';

import { EVENT_SLUG, mockId } from './data.ts';
import type { MockServer } from './server.ts';

/**
 * The mock API, route for route as @comandes/contract describes it. Responses are checked against the contract's
 * schemas before they go out, so the app is tested against what the real API must send. A short random delay stands
 * in for a crowded network.
 */

const BASE = '/v1';

function problem(error: { readonly code: string; readonly [field: string]: unknown }): HttpResponse<string> {
  const code: ProblemCode = isProblemCode(error.code) ? error.code : 'internal';
  const { status, title } = PROBLEMS[code];
  const { code: _code, ...extra } = error;
  return new HttpResponse(
    JSON.stringify({ type: `https://comandes.barrakudesbegur.org/problems/${code}`, title, status, code, ...extra }),
    {
      status,
      headers: { 'Content-Type': 'application/problem+json' },
    },
  );
}

/** Sends a response only if the contract says it's right: a mock that drifts from the contract hides bugs. */
function checked(schema: z.ZodType, body: unknown, status = 200): HttpResponse<string> {
  const result = schema.safeParse(body);
  if (!result.success) {
    // eslint-disable-next-line no-console -- The mock's own bug, shown to whoever runs it.
    console.error('Mock response breaks the contract', JSON.stringify(result.error.issues.slice(0, 5)));
    return problem({ code: 'notFound' });
  }
  return new HttpResponse(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const network = () => delay(120 + Math.round(Math.random() * 260));

function bearer(request: Request): string | undefined {
  return /^Bearer (\S+)$/u.exec(request.headers.get('Authorization') ?? '')?.[1];
}

/** The streams open now, to drop them all as a deploy does (`deploy()`). */
const openStreams = new Set<() => void>();

const BUILD_KEY = 'comandes-mock-build';

/** The build deployed now, as `/version.json` says it: `mock-1` until `deploy()`. Kept across this tab's page loads. */
export function mockBuild(): string {
  return sessionStorage.getItem(BUILD_KEY) ?? 'mock-1';
}

/**
 * A hotfix goes out (`__mock.deploy()`): `/version.json` names a new build, and every stream drops, as when a deploy
 * restarts the Worker's Durable Objects. Open pages then reload into it (src/lib/updater.ts). Returns its id.
 */
export function deploy(): string {
  const build = `mock-${String(Number(mockBuild().slice('mock-'.length)) + 1)}`;
  sessionStorage.setItem(BUILD_KEY, build);
  for (const drop of openStreams) drop();
  return build;
}

function sseResponse(
  subscribe: (send: (event: { seq: number }) => void) => () => void,
  request: Request,
): HttpResponse<ReadableStream> {
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | undefined;
  let keepAlive: ReturnType<typeof setInterval> | undefined;
  let close: (() => void) | undefined;
  const stop = () => {
    unsubscribe?.();
    clearInterval(keepAlive);
    if (close !== undefined) openStreams.delete(close);
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      close = () => {
        stop();
        try {
          controller.close();
        } catch {
          // Closed already.
        }
      };
      openStreams.add(close);
      controller.enqueue(encoder.encode('retry: 1000\n\n'));
      unsubscribe = subscribe((event) => {
        try {
          controller.enqueue(encoder.encode(`id: ${String(event.seq)}\ndata: ${JSON.stringify(event)}\n\n`));
        } catch {
          unsubscribe?.();
        }
      });
      keepAlive = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(': keep-alive\n\n'));
        } catch {
          clearInterval(keepAlive);
        }
      }, 20_000);
      request.signal.addEventListener('abort', stop);
    },
    cancel: stop,
  });
  return new HttpResponse(stream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' },
  });
}

export function handlers(server: MockServer) {
  const event = () => server.state.event;
  return [
    http.get(`${BASE}/organization`, async () => {
      await network();
      const { seller } = event();
      return seller === undefined ? problem({ code: 'notFound' }) : checked(Organization, seller);
    }),
    http.get(`${BASE}/events/upcoming`, async () => {
      await network();
      // The API's own rule (`isUpcoming`), so the mock never lists what the API wouldn't.
      const { id, slug, name, status, startsAt, endsAt, customerOrdering } = event();
      const summary = {
        id,
        slug,
        name,
        status,
        ...(startsAt === undefined ? {} : { startsAt }),
        ...(endsAt === undefined ? {} : { endsAt }),
        customerOrdering,
      };
      return checked(UpcomingEvents, { events: isUpcoming(summary, new Date()) ? [summary] : [] });
    }),
    http.get(`${BASE}/events/by-slug/:slug`, async ({ params }) => {
      await network();
      return params['slug'] === EVENT_SLUG ? checked(PublicEvent, event()) : problem({ code: 'notFound' });
    }),
    http.get(`${BASE}/events/:eventId/menu`, async () => {
      await network();
      return checked(Menu, server.menu());
    }),
    http.get(`${BASE}/events/:eventId/tables`, async () => {
      await network();
      return checked(Tables, server.state.tables);
    }),
    http.get(`${BASE}/events/:eventId/stream`, ({ request }) => sseResponse((send) => server.onPublic(send), request)),
    http.get<PathParams, DefaultBodyType, string | ReadableStream>(
      `${BASE}/events/:eventId/customers/me/stream`,
      async ({ request }) => {
        await delay(server.customerStreamDelayMs());
        const token = bearer(request);
        const customer = server.customerByToken(token);
        if (customer !== undefined) return sseResponse((send) => server.onCustomer(customer.id, send), request);
        // A pay token streams just its order (the pay page, while a payment from PAYCOMET's page is confirmed).
        if (token !== undefined && server.payLink(token) !== undefined) {
          return sseResponse((send) => server.onPayLink(token, send), request);
        }
        return problem({ code: 'notFound' });
      },
    ),
    http.post(`${BASE}/events/:eventId/orders`, async ({ request }) => {
      await network();
      const key = request.headers.get('Idempotency-Key');
      if (key === null) return problem({ code: 'idempotencyKeyMissing' });
      const body = OrderCreateInput.safeParse(await request.json());
      if (!body.success) return problem({ code: 'invalidSelection', issue: 'badQuantity' });
      const result = server.createOrder(body.data, key, bearer(request));
      return 'order' in result ? checked(OrderCreated, result, 201) : problem(result);
    }),
    http.get(`${BASE}/events/:eventId/orders/:orderId`, async ({ request, params }) => {
      await network();
      const customer = server.customerByToken(bearer(request));
      const order = server.order(String(params['orderId']));
      if (customer === undefined || order?.customerId !== customer.id) return problem({ code: 'notFound' });
      return checked(Order, order);
    }),
    http.post(`${BASE}/events/:eventId/orders/:orderId/cancel`, async ({ request, params }) => {
      await network();
      const customer = server.customerByToken(bearer(request));
      if (customer === undefined) return problem({ code: 'notFound' });
      const version = Number((request.headers.get('If-Match') ?? '').replaceAll('"', ''));
      const result = server.cancel(String(params['orderId']), customer.id, version);
      return 'id' in result ? checked(Order, result) : problem(result);
    }),
    http.post(`${BASE}/events/:eventId/orders/:orderId/pay-at-handover`, async ({ request, params }) => {
      await network();
      const customer = server.customerByToken(bearer(request));
      const body = PayAtHandoverInput.safeParse(await request.json());
      if (customer === undefined || !body.success) return problem({ code: 'notFound' });
      const result = server.payAtHandover(String(params['orderId']), customer.id, body.data.handoverPayment);
      return 'id' in result ? checked(Order, result) : problem(result);
    }),
    http.put(`${BASE}/events/:eventId/orders/:orderId/handover-payment`, async ({ request, params }) => {
      await network();
      const customer = server.customerByToken(bearer(request));
      const body = HandoverPaymentInput.safeParse(await request.json());
      if (customer === undefined || !body.success) return problem({ code: 'notFound' });
      const result = server.setHandoverPayment(String(params['orderId']), customer.id, body.data.handoverPayment);
      return 'id' in result ? checked(Order, result) : problem(result);
    }),
    http.post(`${BASE}/events/:eventId/orders/:orderId/bizum-request`, async ({ request, params }) => {
      await network();
      if (request.headers.get('Idempotency-Key') === null) return problem({ code: 'idempotencyKeyMissing' });
      const customer = server.customerByToken(bearer(request));
      const body = BizumRequestInput.safeParse(await request.json());
      if (customer === undefined || !body.success) return problem({ code: 'notFound' });
      const result = server.bizumRequest(String(params['orderId']), customer.id, body.data.phone);
      return 'outcome' in result ? checked(BizumRequest, result) : problem(result);
    }),
    http.post(`${BASE}/events/:eventId/orders/:orderId/online-payment`, async ({ params }) => {
      await network();
      const order = server.order(String(params['orderId']));
      if (order === undefined) return problem({ code: 'notFound' });
      return checked(OnlinePayment, {
        paymentId: order.payments[0]?.id ?? mockId('payment', 1),
        clientSecret: `pi_mock_${order.id}_secret_mock`,
        amountCents: order.money.balanceCents,
        currency: 'eur',
      });
    }),
    http.post(`${BASE}/events/:eventId/orders/:orderId/payment-redirect`, async ({ request, params }) => {
      await network();
      if (request.headers.get('Idempotency-Key') === null) return problem({ code: 'idempotencyKeyMissing' });
      const customer = server.customerByToken(bearer(request));
      // The body is optional: `saveCard` only when they ticked «Recorda-la».
      const text = await request.text();
      const body = PaymentRedirectInput.safeParse(text === '' ? {} : JSON.parse(text));
      if (customer === undefined || !body.success) return problem({ code: 'notFound' });
      const result = server.paymentRedirect(String(params['orderId']), customer.id, body.data.saveCard === true);
      return 'url' in result ? checked(PaymentRedirect, result) : problem(result);
    }),
    http.post(`${BASE}/events/:eventId/orders/:orderId/saved-card-payment`, async ({ request, params }) => {
      await network();
      // The bank's own moment, with its 3-D Secure check.
      await delay(900);
      if (request.headers.get('Idempotency-Key') === null) return problem({ code: 'idempotencyKeyMissing' });
      const customer = server.customerByToken(bearer(request));
      const body = SavedCardPaymentInput.safeParse(await request.json());
      if (!body.success) {
        return problem({
          code: 'validation',
          issues: body.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })),
        });
      }
      if (customer === undefined) return problem({ code: 'notFound' });
      const result = server.paySavedCard(String(params['orderId']), customer.id);
      return 'outcome' in result ? checked(SavedCardPayment, result) : problem(result);
    }),
    http.post(`${BASE}/events/:eventId/card-form`, async () => {
      await network();
      const result = server.cardForm();
      return 'frameUrl' in result ? checked(CardForm, result) : problem(result);
    }),
    http.post(`${BASE}/events/:eventId/orders/:orderId/card-form-payment`, async ({ request, params }) => {
      await network();
      await delay(900);
      if (request.headers.get('Idempotency-Key') === null) return problem({ code: 'idempotencyKeyMissing' });
      const customer = server.customerByToken(bearer(request));
      const body = CardFormPaymentInput.safeParse(await request.json());
      if (!body.success) return problem({ code: 'validation', issues: [] });
      const order = server.order(String(params['orderId']));
      if (customer === undefined || order?.customerId !== customer.id) return problem({ code: 'notFound' });
      const result = server.payCardForm(order, body.data.saveCard === true);
      return 'outcome' in result ? checked(CardFormPayment, result) : problem(result);
    }),
    http.post(`${BASE}/events/:eventId/pay/:payToken/card-form-payment`, async ({ request, params }) => {
      await network();
      await delay(900);
      const body = PayLinkCardFormInput.safeParse(await request.json());
      if (!body.success) return problem({ code: 'validation', issues: [] });
      const token = String(params['payToken']);
      const result = server.payCardForm(server.payLinkOrder(token), false, token);
      return 'outcome' in result ? checked(CardFormPayment, result) : problem(result);
    }),
    http.get(`${BASE}/events/:eventId/customers/me/saved-card`, async ({ request }) => {
      await network();
      const customer = server.customerByToken(bearer(request));
      if (customer === undefined) return problem({ code: 'notFound' });
      return checked(SavedCardState, { card: server.savedCard(customer.id) });
    }),
    http.delete(`${BASE}/events/:eventId/customers/me/saved-card`, async ({ request }) => {
      await network();
      const customer = server.customerByToken(bearer(request));
      if (customer === undefined) return problem({ code: 'notFound' });
      server.forgetSavedCard(customer.id);
      return new HttpResponse(null, { status: 204 });
    }),
    http.get(`${BASE}/events/:eventId/pay/:payToken`, async ({ params }) => {
      await network();
      const link = server.payLink(String(params['payToken']));
      return link === undefined ? problem({ code: 'notFound' }) : checked(PayLink, link);
    }),
    http.post(`${BASE}/events/:eventId/pay/:payToken/online-payment`, async ({ params }) => {
      await network();
      const link = server.payLink(String(params['payToken']));
      if (link === undefined) return problem({ code: 'notFound' });
      return checked(OnlinePayment, {
        paymentId: mockId('payment', 2),
        clientSecret: `pi_mock_${link.orderId}_secret_mock`,
        amountCents: link.balanceCents,
        currency: 'eur',
      });
    }),
    http.post(`${BASE}/events/:eventId/pay/:payToken/payment-redirect`, async ({ request, params }) => {
      await network();
      if (request.headers.get('Idempotency-Key') === null) return problem({ code: 'idempotencyKeyMissing' });
      const result = server.payLinkRedirect(String(params['payToken']));
      return 'url' in result ? checked(PaymentRedirect, result) : problem(result);
    }),
    http.post(`${BASE}/events/:eventId/customers/me/push-subscriptions`, async ({ request }) => {
      const body = PushSubscriptionInput.safeParse(await request.json());
      if (!body.success) return problem({ code: 'invalidSelection', issue: 'badQuantity' });
      return HttpResponse.json(
        { id: mockId('pushSubscription', 1), customerId: mockId('customer', 1), createdAt: new Date().toISOString() },
        { status: 201 },
      );
    }),
    // The deployed build (vite.config.ts › buildVersion): its files are the dev server's, nothing to fetch first.
    http.get('/version.json', () =>
      HttpResponse.json({ build: mockBuild(), files: [] }, { headers: { 'Cache-Control': 'no-cache' } }),
    ),
    // Stripe's side, for the mock payer: what the webhook would do once Stripe.js confirms.
    http.post('/__mock/stripe/confirm', async ({ request }) => {
      await delay(700);
      const body: unknown = await request.json();
      const secret =
        typeof body === 'object' && body !== null && 'clientSecret' in body ? String(body.clientSecret) : '';
      const result = server.confirmPayment(secret);
      return 'id' in result ? HttpResponse.json({ ok: true }) : problem(result);
    }),
  ];
}
