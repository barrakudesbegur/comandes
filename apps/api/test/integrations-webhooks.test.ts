import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { WebhookPayload } from '@comandes/contract';
import { parseId, WEBHOOK_RETRY_DELAYS_MS, type WebhookEndpointId } from '@comandes/domain';

import { newId } from '../src/auth/crypto.ts';
import { OUTBOX_META_KEY, OutboxDoc, flushOutbox } from '../src/integrations/outbox-state.ts';
import { outboxTask } from '../src/integrations/outbox.ts';
import {
  MAX_MESSAGE_AGE_MS,
  pendingRetries,
  runWebhooks,
  sendWebhook,
  type Subscription,
  wants,
  webhookBody,
} from '../src/integrations/webhooks/outbox.ts';
import { messageIdFor, signWebhook, verifyWebhook } from '../src/integrations/webhooks/signing.ts';
import type { AlarmHost } from '../src/room/alarms.ts';
import type { LogEntry } from '../src/room/types.ts';
import { eventIdOf, person } from './event-fixtures.ts';
import { call, createEvent, expectStatus, field, fillOrganization, idempotencyKey, text } from './helpers.ts';
import { appendEntries, type Captured, inRoom, stubFetch } from './integrations-host.ts';

/**
 * The webhook outbox (Standard Webhooks): signatures against the spec's own vector, delivery in seq order with one
 * state write per run, an endpoint that's down backing off on the domain's schedule without holding back the others,
 * a refused message retried on its own, secret rotation, and «Send test» with «recent deliveries».
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
const OLD_SECRET = 'whsec_C2FVsBQIhrscChlQIMV+b5sSYspob7oD';

function endpointId(): WebhookEndpointId {
  const id = parseId('webhookEndpoint', newId('webhookEndpoint'));
  if (id === undefined) throw new Error('Bad endpoint id');
  return id;
}

const CLIENT = parseId('apiClient', 'cli_01jfaaaaaaaaaaaaaaaaaaaaaa');

function subscription(url: string, overrides: Partial<Subscription> = {}): Subscription {
  if (CLIENT === undefined) throw new Error('Bad client id');
  return {
    id: endpointId(),
    url,
    secrets: [SECRET],
    types: new Set(['event.updated']),
    createdAtMs: 0,
    apiClientId: CLIENT,
    scopes: [],
    ...overrides,
  };
}

/** An open event whose log has three `event.updated` webhooks after the opening: opened, paused, resumed. */
async function eventWithWebhooks(): Promise<string> {
  const owner = await person({ admin: true });
  await fillOrganization(owner);
  const event = await createEvent(owner, 'Webhooks');
  expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth }), 200);
  for (const paused of [true, false]) {
    const result = await call(`/events/${event.id}/customer-ordering`, {
      method: 'PUT',
      headers: owner.auth,
      json: { paused },
    });
    expectStatus(result, 200);
  }
  return event.id;
}

function outboxDocOf(host: AlarmHost): OutboxDoc {
  const row = host.sql.one(z.object({ value: z.string() }), 'SELECT value FROM meta WHERE key = ?', OUTBOX_META_KEY);
  return OutboxDoc.parse(JSON.parse(row?.value ?? '{}'));
}

function headerOf(request: Captured | undefined, name: string): string {
  const value = request?.headers.get(name);
  if (value === null || value === undefined) throw new Error(`No ${name}`);
  return value;
}

async function deliveriesOf(id: string) {
  const rows = await env.DB.prepare(
    'SELECT seq, attempt, status, response_status FROM webhook_deliveries WHERE endpoint_id = ? ORDER BY id',
  )
    .bind(id)
    .all();
  return rows.results;
}

describe('Standard Webhooks signatures', () => {
  it('match the spec’s test vector', async () => {
    const signature = await signWebhook([SECRET], 'msg_p5jXN8AQM9LWM0D4loKWxJek', 1614265330, '{"test": 2432232314}');
    expect(signature).toBe('v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
    const headers = { id: 'msg_p5jXN8AQM9LWM0D4loKWxJek', timestamp: '1614265330', signature };
    expect(await verifyWebhook(SECRET, headers, '{"test": 2432232314}', 1614265330)).toBe(true);
    expect(await verifyWebhook(SECRET, headers, '{"test": 2432232315}', 1614265330)).toBe(false);
    expect(await verifyWebhook(SECRET, headers, '{"test": 2432232314}', 1614265330 + 301)).toBe(false);
  });

  it('carry one signature per secret while a secret rotates', async () => {
    const signature = await signWebhook([SECRET, OLD_SECRET], 'msg_1', 1766865600, '{}');
    expect(signature.split(' ')).toHaveLength(2);
    const headers = { id: 'msg_1', timestamp: '1766865600', signature };
    expect(await verifyWebhook(SECRET, headers, '{}', 1766865600)).toBe(true);
    expect(await verifyWebhook(OLD_SECRET, headers, '{}', 1766865600)).toBe(true);
    expect(await verifyWebhook('whsec_dGhpcyBpcyBhbm90aGVyIHNlY3JldCEh', headers, '{}', 1766865600)).toBe(false);
  });

  it('give a message the same id on every attempt, and a different one per endpoint', async () => {
    const eventId = eventIdOf('evt_01jfaaaaaaaaaaaaaaaaaaaaaa');
    const a = endpointId();
    const b = endpointId();
    const first = await messageIdFor(eventId, 7, a, 1766865600000);
    expect(first).toMatch(/^msg_[0-7][0-9a-hjkmnp-tv-z]{25}$/u);
    expect(await messageIdFor(eventId, 7, a, 1766865600000)).toBe(first);
    expect(await messageIdFor(eventId, 7, b, 1766865600000)).not.toBe(first);
    expect(await messageIdFor(eventId, 8, a, 1766865600000)).not.toBe(first);
  });
});

describe('which entries an endpoint hears about', () => {
  it('its own app’s orders, the menu entries its scopes name, and the event’s own changes', () => {
    const event = eventIdOf('evt_01jfaaaaaaaaaaaaaaaaaaaaaa');
    const product = 'prd_01jfaaaaaaaaaaaaaaaaaaaaaa';
    const quina = subscription('https://localhost/hooks/quina', {
      types: new Set(['order.placed', 'menu.entry_updated', 'event.updated']),
      scopes: [
        {
          kind: 'menuEntries',
          productIds: [product].map((id) => {
            const parsed = parseId('product', id);
            if (parsed === undefined) throw new Error(id);
            return parsed;
          }),
          fields: ['prices'],
        },
      ],
    });
    const entry = (type: LogEntry['type'], webhook: NonNullable<LogEntry['webhook']>): LogEntry => ({
      seq: 1,
      at: '2026-12-27T20:00:00.000Z',
      type,
      actor: { kind: 'system' },
      webhook,
    });
    const order = (apiClientId?: string) =>
      entry('order.placed', {
        type: 'order.placed',
        data: { order: { id: 'ord_1', ...(apiClientId === undefined ? {} : { apiClientId }) } },
      });
    expect(wants(quina, event, order(quina.apiClientId))).toBe(true);
    expect(wants(quina, event, order('cli_0000000000000000000000cweb'))).toBe(false);
    expect(wants(quina, event, order())).toBe(false);
    const menu = (productId: string) =>
      entry('menu.entry_updated', { type: 'menu.entry_updated', data: { entry: { id: 'ent_1', productId } } });
    expect(wants(quina, event, menu(product))).toBe(true);
    expect(wants(quina, event, menu('prd_01jfbbbbbbbbbbbbbbbbbbbbbb'))).toBe(false);
    expect(wants(quina, event, entry('event.updated', { type: 'event.updated', data: {} }))).toBe(true);
    // Never a type it didn't ask for.
    expect(
      wants(
        quina,
        event,
        entry('order.ready', { type: 'order.ready', data: { order: { apiClientId: quina.apiClientId } } }),
      ),
    ).toBe(false);
  });
});

describe('the webhook outbox', () => {
  it('delivers the log in seq order, signed, and writes its state once', async () => {
    const eventId = await eventWithWebhooks();
    const sub = subscription('https://localhost/hooks/in-order');
    const captured = stubFetch('https://localhost/hooks/', () => new Response(null, { status: 204 }));
    await inRoom(eventId, async (host) => {
      const now = Date.now();
      host.sql.resetCounters();
      await runWebhooks(host, now, { subscriptions: [sub] });
      flushOutbox(host.room);
      expect(host.sql.rowsWritten).toBe(1);
      expect(captured).toHaveLength(3);
      const bodies = captured.map((request) => WebhookPayload.parse(JSON.parse(request.body)));
      const seqs = bodies.map((body) => body.seq);
      expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
      expect(bodies.map((body) => body.type)).toEqual(['event.updated', 'event.updated', 'event.updated']);
      expect(bodies.map((body) => (body.type === 'event.updated' ? body.data.event.status : ''))).toEqual([
        'open',
        'open',
        'open',
      ]);
      for (const request of captured) {
        const ok = await verifyWebhook(
          SECRET,
          {
            id: headerOf(request, 'webhook-id'),
            timestamp: headerOf(request, 'webhook-timestamp'),
            signature: headerOf(request, 'webhook-signature'),
          },
          request.body,
          Math.floor(now / 1000),
        );
        expect(ok).toBe(true);
      }
      expect(outboxDocOf(host).endpoints[sub.id]?.seq).toBe(host.room.lastSeq);

      // Nothing new: nothing sent, nothing written.
      host.sql.resetCounters();
      await runWebhooks(host, now + 1000, { subscriptions: [sub] });
      flushOutbox(host.room);
      expect(captured).toHaveLength(3);
      expect(host.sql.rowsWritten).toBe(0);
    });
    const rows = await deliveriesOf(sub.id);
    expect(rows.map((row) => row['status'])).toEqual(['succeeded', 'succeeded', 'succeeded']);
  });

  it('backs off an endpoint that’s down, without holding back the others, then catches up in order', async () => {
    const eventId = await eventWithWebhooks();
    const down = subscription('https://localhost/hooks/down');
    const healthy = subscription('https://localhost/hooks/healthy');
    let downAnswers = 503;
    const captured = stubFetch('https://localhost/hooks/', (request) =>
      request.url.endsWith('/down') ? new Response(null, { status: downAnswers }) : new Response(null, { status: 200 }),
    );
    const toDown = () => captured.filter((request) => request.url.endsWith('/down'));
    await inRoom(eventId, async (host) => {
      const start = Date.now();
      const subs = { subscriptions: [down, healthy] };
      await runWebhooks(host, start, subs);
      expect(toDown()).toHaveLength(1);
      expect(captured.filter((request) => request.url.endsWith('/healthy'))).toHaveLength(3);
      const failing = outboxDocOf(host).endpoints[down.id]?.failing;
      expect(failing).toBeUndefined(); // Not written yet: the state is saved at the end of the run.
      flushOutbox(host.room);
      const stored = outboxDocOf(host).endpoints[down.id]?.failing;
      expect(stored).toMatchObject({
        attempts: 1,
        firstAttemptAt: start,
        nextAt: start + (WEBHOOK_RETRY_DELAYS_MS[0] ?? 0),
      });

      // Not due yet: nothing is sent.
      await runWebhooks(host, start + 1000, subs);
      expect(toDown()).toHaveLength(1);

      // Due: the same message again (same webhook-id), and still down.
      const firstDelay = WEBHOOK_RETRY_DELAYS_MS[0] ?? 0;
      await runWebhooks(host, start + firstDelay, subs);
      expect(toDown()).toHaveLength(2);
      expect(headerOf(toDown()[1], 'webhook-id')).toBe(headerOf(toDown()[0], 'webhook-id'));
      const secondDelay = WEBHOOK_RETRY_DELAYS_MS[1] ?? 0;
      flushOutbox(host.room);
      expect(outboxDocOf(host).endpoints[down.id]?.failing).toMatchObject({
        attempts: 2,
        nextAt: start + firstDelay + secondDelay,
      });

      // Back up: the head and then the rest go out in order, and the back-off is cleared.
      downAnswers = 200;
      await runWebhooks(host, start + firstDelay + secondDelay, subs);
      flushOutbox(host.room);
      const delivered = toDown()
        .slice(2)
        .map((request) => WebhookPayload.parse(JSON.parse(request.body)).seq);
      expect(delivered).toHaveLength(3);
      expect(delivered).toEqual([...delivered].sort((x, y) => x - y));
      expect(outboxDocOf(host).endpoints[down.id]).toEqual({ seq: host.room.lastSeq });
    });
    const rows = await deliveriesOf(down.id);
    expect(rows.map((row) => [row['attempt'], row['status']])).toEqual([
      [1, 'pending'],
      [2, 'pending'],
      [3, 'succeeded'],
      [1, 'succeeded'],
      [1, 'succeeded'],
    ]);
  });

  it('retries a refused message on its own, and carries on with the next ones', async () => {
    const eventId = await eventWithWebhooks();
    const sub = subscription('https://localhost/hooks/picky');
    let refuse = true;
    let first: string | undefined;
    const captured = stubFetch('https://localhost/hooks/', (request) => {
      first ??= headerOf(request, 'webhook-id');
      return new Response(null, { status: refuse && headerOf(request, 'webhook-id') === first ? 422 : 200 });
    });
    await inRoom(eventId, async (host) => {
      const start = Date.now();
      await runWebhooks(host, start, { subscriptions: [sub] });
      flushOutbox(host.room);
      expect(captured).toHaveLength(3);
      expect(outboxDocOf(host).endpoints[sub.id]).toEqual({ seq: host.room.lastSeq });
      expect(pendingRetries(host)).toEqual([
        expect.objectContaining({ attempts: 1, nextAt: start + (WEBHOOK_RETRY_DELAYS_MS[0] ?? 0) }),
      ]);
      refuse = false;
      await runWebhooks(host, start + (WEBHOOK_RETRY_DELAYS_MS[0] ?? 0), { subscriptions: [sub] });
      expect(captured).toHaveLength(4);
      expect(headerOf(captured[3], 'webhook-id')).toBe(first);
      expect(pendingRetries(host)).toEqual([]);
    });
  });

  it('gives up a message older than 24 h', async () => {
    const eventId = await eventWithWebhooks();
    const sub = subscription('https://localhost/hooks/late');
    const captured = stubFetch('https://localhost/hooks/', () => new Response(null, { status: 200 }));
    await inRoom(eventId, async (host) => {
      await runWebhooks(host, Date.now() + MAX_MESSAGE_AGE_MS + 60_000, { subscriptions: [sub] });
      expect(captured).toHaveLength(0);
    });
    expect((await deliveriesOf(sub.id)).map((row) => row['status'])).toEqual(['failed', 'failed', 'failed']);
  });

  it('signs with both secrets while one rotates, and sends only the types an endpoint asked for', async () => {
    const eventId = await eventWithWebhooks();
    const rotating = subscription('https://localhost/hooks/rotating', { secrets: [SECRET, OLD_SECRET] });
    const menuOnly = subscription('https://localhost/hooks/menu', { types: new Set(['menu.entry_updated']) });
    const captured = stubFetch('https://localhost/hooks/', () => new Response(null, { status: 200 }));
    await inRoom(eventId, async (host) => {
      await runWebhooks(host, Date.now(), { subscriptions: [rotating, menuOnly] });
    });
    expect(captured.filter((request) => request.url.endsWith('/menu'))).toHaveLength(0);
    const signature = headerOf(captured[0], 'webhook-signature');
    expect(signature.split(' ').map((part) => part.slice(0, 3))).toEqual(['v1,', 'v1,']);
  });

  it('starts a new endpoint at its creation, not at the event’s beginning', async () => {
    const eventId = await eventWithWebhooks();
    const late = subscription('https://localhost/hooks/new', { createdAtMs: Date.now() + 1000 });
    const captured = stubFetch('https://localhost/hooks/', () => new Response(null, { status: 200 }));
    await inRoom(eventId, async (host) => {
      await runWebhooks(host, Date.now() + 2000, { subscriptions: [late] });
    });
    expect(captured).toHaveLength(0);
  });

  it('locally posts only to this machine: another host is skipped, logged as failed, and never retried', async () => {
    const eventId = await eventWithWebhooks();
    const remote = subscription('https://quina.example.org/hooks/comandes');
    const loopback = subscription('https://127.0.0.1/hooks/comandes');
    // Every HTTPS request is caught: nothing leaves the test, whatever the outbox does. quina refuses everything.
    const captured = stubFetch('https://', (request) =>
      request.url.startsWith('https://127.0.0.1/')
        ? new Response(null, { status: 200 })
        : new Response(null, { status: 422 }),
    );
    const hosts = () => captured.map((request) => new URL(request.url).hostname);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await inRoom(eventId, async (host) => {
      expect(host.config.environment).toBe('local');
      await runWebhooks(host, Date.now(), { subscriptions: [remote, loopback] });
      flushOutbox(host.room);
      expect(hosts()).toEqual(['127.0.0.1', '127.0.0.1', '127.0.0.1']);
      // The remote endpoint moved on as if delivered, with no back-off and no retry rows.
      expect(outboxDocOf(host).endpoints[remote.id]).toEqual({ seq: host.room.lastSeq });
      expect(pendingRetries(host)).toEqual([]);
    });
    const skipped = await deliveriesOf(remote.id);
    expect(skipped.map((row) => [row['attempt'], row['status'], row['response_status']])).toEqual([
      [1, 'failed', null],
      [1, 'failed', null],
      [1, 'failed', null],
    ]);
    expect(await sendWebhook({ url: remote.url, secrets: [SECRET] }, 'msg_1', '{}', Date.now(), 'local')).toEqual({
      kind: 'skipped',
    });
    expect(hosts()).toHaveLength(3);

    // Elsewhere the same host is posted to: refused, its messages wait to be retried. Then a local run (a copied
    // database) drops those retries without posting.
    const elsewhere = subscription('https://quina.example.org/hooks/comandes');
    const start = Date.now();
    await inRoom(
      eventId,
      async (host) => {
        await runWebhooks(host, start, { subscriptions: [elsewhere] });
        flushOutbox(host.room);
        expect(pendingRetries(host)).toHaveLength(3);
      },
      { environment: 'staging' },
    );
    expect(hosts().slice(3)).toEqual(['quina.example.org', 'quina.example.org', 'quina.example.org']);
    await inRoom(eventId, async (host) => {
      await runWebhooks(host, start + (WEBHOOK_RETRY_DELAYS_MS[0] ?? 0), { subscriptions: [elsewhere] });
      expect(pendingRetries(host)).toEqual([]);
    });
    expect(hosts()).toHaveLength(6);
    expect((await deliveriesOf(elsewhere.id)).map((row) => [row['attempt'], row['status']])).toEqual([
      [1, 'pending'],
      [1, 'pending'],
      [1, 'pending'],
      [2, 'failed'],
      [2, 'failed'],
      [2, 'failed'],
    ]);
  });

  it('never sends a webhook that doesn’t match the contract', () => {
    const entry = {
      seq: 5,
      at: new Date().toISOString(),
      type: 'order.ready' as const,
      actor: { kind: 'system' as const },
      webhook: { type: 'order.ready' as const, data: { order: { id: 'nope' } } },
    };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(webhookBody(eventIdOf('evt_01jfaaaaaaaaaaaaaaaaaaaaaa'), entry)).toBeUndefined();
  });

  it('still sends an order entry logged before `change`, with the entry as its change', () => {
    const at = new Date().toISOString();
    const order = {
      id: 'ord_01jfaaaaaaaaaaaaaaaaaaaaaa',
      status: 'placed',
      channel: 'member',
      handover: { kind: 'pickup' },
      paymentState: 'unpaid',
      refunded: false,
      totalCents: 300,
      balanceCents: 300,
      updatedAt: at,
      version: 2,
    };
    const entry = {
      seq: 6,
      at,
      type: 'order.ticket_ready' as const,
      actor: { kind: 'system' as const },
      webhook: { type: 'order.updated' as const, data: { order } },
    };
    const body = webhookBody(eventIdOf('evt_01jfaaaaaaaaaaaaaaaaaaaaaa'), entry);
    expect(body?.type).toBe('order.updated');
    const parsed: unknown = JSON.parse(body?.body ?? '{}');
    expect(field(parsed, 'data', 'change')).toEqual({ type: 'order.ticket_ready', lineIds: [] });
  });

  it('waits half a second after a change, so a burst goes out in one run', async () => {
    const eventId = await eventWithWebhooks();
    await inRoom(eventId, (host) => {
      appendEntries(host, [{ type: 'event.updated' }], new Date().toISOString());
      const now = Date.now();
      const next = outboxTask.nextAt(host, now);
      expect(next).toBe(now + 500);
      // Asked again a moment later, it still points at the first change.
      expect(outboxTask.nextAt(host, now + 200)).toBe(now + 500);
      return Promise.resolve();
    });
  });
});

describe('«Send test» and «recent deliveries»', () => {
  it('sends a webhook.test now, logs it, and lists it; after a rotation it carries both signatures', async () => {
    const admin = await person({ admin: true });
    const event = await createEvent(admin, 'Prova de webhooks');
    const client = await call('/api-clients', {
      method: 'POST',
      headers: { ...admin.auth, 'idempotency-key': idempotencyKey() },
      json: { name: 'quina (prova)', allowedOrigins: [], scopes: [] },
    });
    expectStatus(client, 201);
    const clientId = text(client.body, 'client', 'id');
    const created = await call(`/api-clients/${clientId}/webhook-endpoints`, {
      method: 'POST',
      headers: { ...admin.auth, 'idempotency-key': idempotencyKey() },
      json: { url: 'https://localhost/hooks/quina', eventTypes: ['order.ready'], enabled: false },
    });
    expectStatus(created, 201);
    const endpoint = text(created.body, 'endpoint', 'id');
    const secret = text(created.body, 'signingSecret');
    // D1 keeps it sealed, never in clear.
    const stored = await env.DB.prepare('SELECT secret FROM webhook_endpoints WHERE id = ?')
      .bind(text(created.body, 'endpoint', 'id'))
      .first('secret');
    expect(String(stored)).toMatch(/^v1\./u);
    expect(String(stored)).not.toContain(secret.slice('whsec_'.length));
    const captured = stubFetch('https://localhost/hooks/', () => new Response(null, { status: 200 }));

    const sent = await call(`/api-clients/${clientId}/webhook-endpoints/${endpoint}/test`, {
      method: 'POST',
      headers: admin.auth,
      json: { eventId: event.id },
    });
    expectStatus(sent, 200);
    expect(sent.body).toMatchObject({
      endpointId: endpoint,
      type: 'webhook.test',
      eventId: event.id,
      attempt: 1,
      status: 'succeeded',
      responseStatus: 200,
    });
    expect(captured).toHaveLength(1);
    const body = WebhookPayload.parse(JSON.parse(captured[0]?.body ?? ''));
    expect(body).toMatchObject({ type: 'webhook.test', eventId: event.id });
    const headers = {
      id: headerOf(captured[0], 'webhook-id'),
      timestamp: headerOf(captured[0], 'webhook-timestamp'),
      signature: headerOf(captured[0], 'webhook-signature'),
    };
    expect(headers.id).toBe(field(sent.body, 'messageId'));
    expect(await verifyWebhook(secret, headers, captured[0]?.body ?? '', Math.floor(Date.now() / 1000))).toBe(true);

    const list = await call(`/api-clients/${clientId}/webhook-endpoints/${endpoint}/deliveries`, {
      headers: admin.auth,
    });
    expectStatus(list, 200);
    expect(field(list.body, 'items', 0, 'id')).toBe(field(sent.body, 'id'));

    const rotated = await call(`/api-clients/${clientId}/webhook-endpoints/${endpoint}/rotate-secret`, {
      method: 'POST',
      headers: admin.auth,
    });
    expectStatus(rotated, 200);
    const newSecret = text(rotated.body, 'signingSecret');
    await call(`/api-clients/${clientId}/webhook-endpoints/${endpoint}/test`, {
      method: 'POST',
      headers: admin.auth,
      json: { eventId: event.id },
    });
    const second = captured[1];
    const both = {
      id: headerOf(second, 'webhook-id'),
      timestamp: headerOf(second, 'webhook-timestamp'),
      signature: headerOf(second, 'webhook-signature'),
    };
    const nowSeconds = Math.floor(Date.now() / 1000);
    expect(await verifyWebhook(newSecret, both, second?.body ?? '', nowSeconds)).toBe(true);
    expect(await verifyWebhook(secret, both, second?.body ?? '', nowSeconds)).toBe(true);

    const page = await call(`/api-clients/${clientId}/webhook-endpoints/${endpoint}/deliveries?limit=1`, {
      headers: admin.auth,
    });
    expect(field(page.body, 'items')).toHaveLength(1);
    const next = await call(
      `/api-clients/${clientId}/webhook-endpoints/${endpoint}/deliveries?limit=1&cursor=${text(page.body, 'nextCursor')}`,
      { headers: admin.auth },
    );
    expect(field(next.body, 'items', 0, 'id')).toBe(field(sent.body, 'id'));
  });
});
