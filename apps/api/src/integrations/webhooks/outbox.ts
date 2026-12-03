import { z } from 'zod';

import { WebhookPayload } from '@comandes/contract';
import {
  type ApiClientId,
  type ApiClientScope,
  type EventId,
  nextWebhookAttemptAt,
  WEBHOOK_RETRY_DELAYS_MS,
  type WebhookEndpointId,
  type WebhookEventType,
} from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { listApiClients, listWebhookEndpoints } from '../../db/api-clients.ts';
import type { Environment } from '../../env.ts';
import type { AlarmHost } from '../../room/alarms.ts';
import { docColumn } from '../../room/sql.ts';
import type { RoomState } from '../../room/state.ts';
import type { LogEntry } from '../../room/types.ts';
import { type Failing, markDirty, type OutboxDoc, outboxDoc } from '../outbox-state.ts';
import { type DeliveryView, pruneDeliveries, recordDeliveries } from './deliveries.ts';
import { signingSecretsOf } from './secrets.ts';
import { messageIdFor, webhookHeaders } from './signing.ts';

/**
 * The webhook outbox (Standard Webhooks), run by the room's alarm. It is the event log itself, plus each endpoint's
 * cursor in the room's outbox state (../outbox-state.ts), plus a row only for a message that failed on its own
 * (`webhook_retries`). The guarantees, as told to quina:
 * - at least once: a `webhook-id` is the same on every attempt (receivers drop duplicates by it, and by
 *   `order.version`);
 * - normally in `seq` order per endpoint, with no ordering promise across retries;
 * - no head-of-line blocking between endpoints: each endpoint is delivered on its own.
 *
 * Failures:
 * - an endpoint that's down (network error, timeout, 5xx, 408, 425, 429) backs off as a whole on the domain's
 *   schedule (5 s … about 24 h): later messages wait for it and go out in order once it answers again, so an outage
 *   costs one state write per attempt instead of a row per message;
 * - a message an endpoint refuses (any other 4xx) is retried on its own with the same schedule (`webhook_retries`),
 *   and the endpoint carries on with the next one;
 * - a message older than 24 h is given up, and logged as failed.
 *
 * Locally (wrangler dev, the tests, load runs) a message goes only to this machine (`postsFrom`): an endpoint that
 * points elsewhere is skipped, logged as failed and never retried, so local orders can't reach a real app's cloud.
 *
 * Every attempt is one row of the D1 delivery log («recent deliveries»), written in one batch per run.
 */

/** How long the endpoint list is trusted before it's read from D1 again. */
const ENDPOINTS_TTL_MS = 60_000;
/** Entries read from the log per run; a run that leaves more schedules the next one at once. */
const BATCH = 200;
const TIMEOUT_MS = 10_000;
/** A message older than this is given up: receivers only care about the current state by then. */
export const MAX_MESSAGE_AGE_MS = 24 * 60 * 60 * 1000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;
const LAST_DELAY_MS = WEBHOOK_RETRY_DELAYS_MS.at(-1) ?? 6 * 3_600_000;

export interface Subscription {
  readonly id: WebhookEndpointId;
  readonly url: string;
  /** The current secret, then the previous one while it's still valid (24 h after a rotation). */
  readonly secrets: readonly string[];
  readonly types: ReadonlySet<WebhookEventType>;
  readonly createdAtMs: number;
  /** Whose endpoint it is, and that client's scopes: which orders and menu entries it hears about. */
  readonly apiClientId: ApiClientId;
  readonly scopes: readonly ApiClientScope[];
}

const RetryDoc = z.object({
  endpointId: z.string(),
  seq: z.int().min(1),
  attempts: z.int().min(1),
  firstAttemptAt: z.int(),
  nextAt: z.int(),
});
type RetryDoc = z.output<typeof RetryDoc>;
const RetryRow = z.object({ message_id: z.string(), doc: docColumn(RetryDoc) });

interface WebhookMemory {
  subscriptions?: { readonly list: readonly Subscription[]; readonly loadedAt: number; readonly atSeq: number };
  /** The earliest per-message retry; `null` until read. */
  retryNextAt: number | undefined | null;
  lastPruneAt: number;
}

const memories = new WeakMap<RoomState, WebhookMemory>();

function memoryOf(room: RoomState): WebhookMemory {
  let memory = memories.get(room);
  if (memory === undefined) {
    memory = { retryNextAt: null, lastPruneAt: 0 };
    memories.set(room, memory);
  }
  return memory;
}

function earliest(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

function loadRetryNextAt(host: Pick<AlarmHost, 'sql'>): number | undefined {
  let next: number | undefined;
  for (const row of host.sql.all(RetryRow, 'SELECT message_id, doc FROM webhook_retries')) {
    next = earliest(next, row.doc.nextAt);
  }
  return next;
}

/**
 * When the webhooks next have work, from memory (it runs after every command): `'now'` for new entries to look at,
 * or the time of the next retry.
 */
export function webhooksNextAt(host: AlarmHost, nowMs: number): number | 'now' | undefined {
  const memory = memoryOf(host.room);
  memory.retryNextAt ??= loadRetryNextAt(host);
  const lastSeq = host.room.lastSeq;
  const subscriptions = memory.subscriptions;
  if (subscriptions === undefined || nowMs - subscriptions.loadedAt >= ENDPOINTS_TTL_MS) {
    // Endpoints unknown or stale: worth a look only if the log moved since the last one.
    return subscriptions === undefined || lastSeq > subscriptions.atSeq ? 'now' : memory.retryNextAt;
  }
  const doc = outboxDoc(host.room);
  let next = memory.retryNextAt;
  for (const subscription of subscriptions.list) {
    const cursor = doc.endpoints[subscription.id];
    if (cursor === undefined) return 'now';
    if (cursor.failing !== undefined) next = earliest(next, cursor.failing.nextAt);
    else if (lastSeq > cursor.seq) return 'now';
  }
  return next;
}

/** Delivers what's due: new log entries per endpoint, then the per-message retries. */
export async function runWebhooks(
  host: AlarmHost,
  nowMs: number,
  options: { readonly subscriptions?: readonly Subscription[] } = {},
): Promise<void> {
  const memory = memoryOf(host.room);
  const deliveries: DeliveryView[] = [];
  const subscriptions = await loadSubscriptions(host, memory, nowMs, options.subscriptions);
  const doc = outboxDoc(host.room);
  startNewCursors(host, doc, subscriptions);
  const due = subscriptions.filter((subscription) => {
    const failing = doc.endpoints[subscription.id]?.failing;
    return failing === undefined || failing.nextAt <= nowMs;
  });
  if (due.length > 0) {
    const from = Math.min(...due.map((subscription) => doc.endpoints[subscription.id]?.seq ?? 0));
    const entries = host.log.since(from, BATCH).entries;
    await Promise.all(due.map((subscription) => deliverEntries(host, doc, subscription, entries, nowMs, deliveries)));
  }
  await runRetries(host, memory, subscriptions, nowMs, deliveries);
  await recordDeliveries(host.env.DB, deliveries);
  if (nowMs - memory.lastPruneAt >= PRUNE_EVERY_MS && subscriptions.length > 0) {
    memory.lastPruneAt = nowMs;
    await pruneDeliveries(
      host.env.DB,
      subscriptions.map((subscription) => subscription.id),
      nowMs,
    );
  }
}

async function loadSubscriptions(
  host: AlarmHost,
  memory: WebhookMemory,
  nowMs: number,
  given: readonly Subscription[] | undefined,
): Promise<readonly Subscription[]> {
  const atSeq = host.room.lastSeq;
  if (given !== undefined) {
    memory.subscriptions = { list: given, loadedAt: nowMs, atSeq };
    return given;
  }
  const cached = memory.subscriptions;
  if (cached !== undefined && nowMs - cached.loadedAt < ENDPOINTS_TTL_MS) return cached.list;
  try {
    const eventId = host.room.eventId;
    const [endpoints, clients] = await Promise.all([listWebhookEndpoints(host.env.DB), listApiClients(host.env.DB)]);
    const scopesOf = new Map(clients.map((client) => [client.id, client.scopes]));
    const list = await Promise.all(
      endpoints
        .filter((endpoint) => endpoint.eventIds === undefined || endpoint.eventIds.includes(eventId))
        .map(async (endpoint): Promise<Subscription> => ({
          id: endpoint.id,
          url: endpoint.url,
          secrets: await signingSecretsOf(host.config.sessionPepper, endpoint, nowMs),
          types: new Set(endpoint.eventTypes),
          createdAtMs: Date.parse(endpoint.createdAt),
          apiClientId: endpoint.apiClientId,
          scopes: scopesOf.get(endpoint.apiClientId) ?? [],
        })),
    );
    memory.subscriptions = { list, loadedAt: nowMs, atSeq };
    return list;
  } catch (error) {
    console.error('Could not read the webhook endpoints', error);
    return cached?.list ?? [];
  }
}

const OrderData = z.object({ order: z.object({ apiClientId: z.string().optional() }) });
const EntryData = z.object({ entry: z.object({ productId: z.string() }) });

/**
 * Whether an endpoint hears about this entry. Besides the types it asked for, an app hears only about its own
 * business (security review P1): the orders placed through it (`apiClientId`), the menu entries of the products its
 * key's scopes name at this event, and the event's own changes. quina's cloud therefore gets its players' orders, not the bar's or the
 * customer app's, and the card entries it prices.
 */
export function wants(subscription: Subscription, eventId: EventId, entry: LogEntry): boolean {
  const { webhook } = entry;
  if (webhook === undefined || !subscription.types.has(webhook.type)) return false;
  if (webhook.type === 'menu.entry_updated') {
    const data = EntryData.safeParse(webhook.data);
    if (!data.success) return false;
    const { productId } = data.data.entry;
    return subscription.scopes.some(
      (scope) =>
        scope.kind === 'menuEntries' &&
        (scope.eventIds === undefined || scope.eventIds.includes(eventId)) &&
        scope.productIds.some((id) => id === productId),
    );
  }
  if (webhook.type.startsWith('order.')) {
    const data = OrderData.safeParse(webhook.data);
    return data.success && data.data.order.apiClientId === subscription.apiClientId;
  }
  // The event itself (opened, closed, ordering paused): every app's business.
  return true;
}

/** An endpoint seen for the first time starts at its creation: it gets what happened after it was added. */
function startNewCursors(host: AlarmHost, doc: OutboxDoc, subscriptions: readonly Subscription[]): void {
  for (const subscription of subscriptions) {
    if (doc.endpoints[subscription.id] !== undefined) continue;
    const before = new Date(subscription.createdAtMs).toISOString();
    const start =
      host.sql.one(z.object({ s: z.int().nullable() }), 'SELECT max(last_seq) AS s FROM log WHERE at < ?', before)?.s ??
      0;
    doc.endpoints[subscription.id] = { seq: start };
    markDirty(host.room);
  }
}

// One message ---------------------------------------------------------------------------------------------------------

export type SendResult =
  | { readonly kind: 'delivered'; readonly status: number }
  /** The endpoint refused this message (a 4xx): retried on its own. */
  | { readonly kind: 'refused'; readonly status: number }
  /** The endpoint is down: it backs off as a whole. */
  | { readonly kind: 'unavailable'; readonly status?: number }
  /** Not sent: a local run posts only to this machine. Never retried. */
  | { readonly kind: 'skipped' };

const ENDPOINT_DOWN_STATUSES = new Set([408, 425, 429]);

/** The hosts a local run may post to: this machine. `URL.hostname` keeps an IPv6 address in brackets. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Whether this environment may post to `url`. Staging and production post anywhere (endpoints are HTTPS, checked
 * when they're saved). A local run posts only to this machine: a seeded or copied endpoint may still name a real
 * app's cloud (quina's is its production), and local orders, tests and load runs must never reach it.
 */
export function postsFrom(environment: Environment, url: string): boolean {
  if (environment !== 'local') return true;
  if (!URL.canParse(url)) return false;
  const { hostname } = new URL(url);
  return LOOPBACK_HOSTS.has(hostname) || hostname.endsWith('.localhost');
}

/**
 * Signs and POSTs one message, unless this environment may not post there (`postsFrom`). Redirects aren't followed:
 * an endpoint must answer where it was registered.
 */
export async function sendWebhook(
  subscription: Pick<Subscription, 'url' | 'secrets'>,
  messageId: string,
  body: string,
  nowMs: number,
  environment: Environment,
): Promise<SendResult> {
  if (!postsFrom(environment, subscription.url)) {
    warnSkipped(subscription.url);
    return { kind: 'skipped' };
  }
  const headers = await webhookHeaders(subscription.secrets, messageId, Math.floor(nowMs / 1000), body);
  let response: Response;
  try {
    response = await fetch(subscription.url, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json', 'user-agent': 'comandes-webhooks/1' },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { kind: 'unavailable' };
  }
  // The body doesn't matter; release it.
  await response.body?.cancel();
  if (response.status >= 200 && response.status < 300) return { kind: 'delivered', status: response.status };
  if (response.status >= 400 && response.status < 500 && !ENDPOINT_DOWN_STATUSES.has(response.status)) {
    return { kind: 'refused', status: response.status };
  }
  return { kind: 'unavailable', status: response.status };
}

/** The hosts already warned about in this isolate: one line each, not one per message of a load run. */
const warnedHosts = new Set<string>();

function warnSkipped(url: string): void {
  const host = URL.canParse(url) ? new URL(url).host : url;
  if (warnedHosts.has(host)) return;
  warnedHosts.add(host);
  console.warn(`Webhooks to ${host} skipped: a local run posts only to localhost`);
}

/** The webhook body for a log entry, checked against the contract. `undefined` if the entry has none, or it's bad. */
export function webhookBody(
  eventId: EventId,
  entry: LogEntry,
): { readonly type: WebhookEventType; readonly body: string } | undefined {
  if (entry.webhook === undefined) return undefined;
  const { data } = entry.webhook;
  const parsed = WebhookPayload.safeParse({
    type: entry.webhook.type,
    timestamp: entry.at,
    eventId,
    seq: entry.seq,
    // Order entries logged before `change` (ADR 0012) still go out: their change is the entry, lines unknown.
    data: 'order' in data && !('change' in data) ? { ...data, change: { type: entry.type, lineIds: [] } } : data,
  });
  if (!parsed.success) {
    console.error('A log entry makes an invalid webhook: not sent', {
      seq: entry.seq,
      type: entry.webhook.type,
      issues: parsed.error.issues.slice(0, 5),
    });
    return undefined;
  }
  return { type: parsed.data.type, body: JSON.stringify(parsed.data) };
}

interface Attempt {
  readonly subscription: Subscription;
  readonly messageId: DeliveryView['messageId'];
  readonly type: WebhookEventType;
  readonly eventId: EventId;
  readonly seq: number;
  readonly attempt: number;
}

function delivery(
  attempt: Attempt,
  status: DeliveryView['status'],
  nowMs: number,
  responseStatus?: number,
  nextAttemptAt?: number,
): DeliveryView {
  return {
    id: newId('webhookDelivery'),
    messageId: attempt.messageId,
    endpointId: attempt.subscription.id,
    type: attempt.type,
    eventId: attempt.eventId,
    seq: attempt.seq,
    attempt: attempt.attempt,
    status,
    at: new Date(nowMs).toISOString(),
    ...(responseStatus === undefined ? {} : { responseStatus }),
    ...(nextAttemptAt === undefined ? {} : { nextAttemptAt: new Date(nextAttemptAt).toISOString() }),
  };
}

async function deliverEntries(
  host: AlarmHost,
  doc: OutboxDoc,
  subscription: Subscription,
  entries: readonly LogEntry[],
  nowMs: number,
  deliveries: DeliveryView[],
): Promise<void> {
  const eventId = host.room.eventId;
  const cursor = doc.endpoints[subscription.id];
  if (cursor === undefined) return;
  const startSeq = cursor.seq;
  for (const entry of entries) {
    if (entry.seq <= cursor.seq) continue;
    const message = wants(subscription, eventId, entry) ? webhookBody(eventId, entry) : undefined;
    if (message === undefined) {
      cursor.seq = entry.seq;
      continue;
    }
    const head = cursor.failing?.headSeq === entry.seq ? cursor.failing : undefined;
    const attempt: Attempt = {
      subscription,
      messageId: await messageIdFor(eventId, entry.seq, subscription.id, Date.parse(entry.at)),
      type: message.type,
      eventId,
      seq: entry.seq,
      attempt: (head?.attempts ?? 0) + 1,
    };
    markDirty(host.room);
    if (nowMs - Date.parse(entry.at) > MAX_MESSAGE_AGE_MS) {
      deliveries.push(delivery(attempt, 'failed', nowMs));
      cursor.seq = entry.seq;
      delete cursor.failing;
      continue;
    }
    const result = await sendWebhook(subscription, attempt.messageId, message.body, nowMs, host.config.environment);
    if (result.kind === 'delivered' || result.kind === 'skipped') {
      // Skipped is logged as failed: a «skipped» status would need a contract change and a D1 table rebuild, for a
      // local-only case.
      deliveries.push(
        result.kind === 'delivered'
          ? delivery(attempt, 'succeeded', nowMs, result.status)
          : delivery(attempt, 'failed', nowMs),
      );
      cursor.seq = entry.seq;
      delete cursor.failing;
      continue;
    }
    const firstAttemptAt = head?.firstAttemptAt ?? nowMs;
    if (result.kind === 'refused') {
      const nextAt = nextWebhookAttemptAt(firstAttemptAt, attempt.attempt);
      if (nextAt === undefined) {
        deliveries.push(delivery(attempt, 'failed', nowMs, result.status));
      } else {
        saveRetry(host, attempt.messageId, {
          endpointId: subscription.id,
          seq: entry.seq,
          attempts: attempt.attempt,
          firstAttemptAt,
          nextAt,
        });
        deliveries.push(delivery(attempt, 'pending', nowMs, result.status, nextAt));
      }
      cursor.seq = entry.seq;
      delete cursor.failing;
      continue;
    }
    // The endpoint is down: back off as a whole, with this message at the head.
    const nextAt = nextWebhookAttemptAt(firstAttemptAt, attempt.attempt) ?? nowMs + LAST_DELAY_MS;
    const failing: Failing = { headSeq: entry.seq, attempts: attempt.attempt, firstAttemptAt, nextAt };
    cursor.failing = failing;
    deliveries.push(delivery(attempt, 'pending', nowMs, result.status, nextAt));
    return;
  }
  // Skipping entries an endpoint doesn't want needs no write of its own: it's saved with the next real change, and
  // looking at them again after an eviction sends nothing. A long skip is saved, so that look stays short.
  if (cursor.seq - startSeq >= BATCH) markDirty(host.room);
}

function saveRetry(host: AlarmHost, messageId: string, doc: RetryDoc): void {
  host.sql.exec(
    `INSERT INTO webhook_retries (message_id, endpoint_id, doc) VALUES (?, ?, ?)
     ON CONFLICT (message_id) DO UPDATE SET doc = excluded.doc`,
    messageId,
    doc.endpointId,
    JSON.stringify(doc),
  );
  const memory = memoryOf(host.room);
  memory.retryNextAt = earliest(memory.retryNextAt ?? undefined, doc.nextAt);
}

async function runRetries(
  host: AlarmHost,
  memory: WebhookMemory,
  subscriptions: readonly Subscription[],
  nowMs: number,
  deliveries: DeliveryView[],
): Promise<void> {
  memory.retryNextAt ??= loadRetryNextAt(host);
  if (memory.retryNextAt === undefined || memory.retryNextAt > nowMs) return;
  const eventId = host.room.eventId;
  for (const row of host.sql.all(RetryRow, 'SELECT message_id, doc FROM webhook_retries')) {
    const retry = row.doc;
    if (retry.nextAt > nowMs) continue;
    const subscription = subscriptions.find((candidate) => candidate.id === retry.endpointId);
    const entry = host.log.since(retry.seq - 1, 1).entries[0];
    const wanted = subscription !== undefined && entry?.seq === retry.seq && wants(subscription, eventId, entry);
    const message = wanted ? webhookBody(eventId, entry) : undefined;
    // The endpoint was removed, or no longer wants it: nothing left to retry.
    if (subscription === undefined || entry === undefined || message === undefined) {
      host.sql.exec('DELETE FROM webhook_retries WHERE message_id = ?', row.message_id);
      continue;
    }
    const attempt: Attempt = {
      subscription,
      messageId: await messageIdFor(eventId, retry.seq, subscription.id, Date.parse(entry.at)),
      type: message.type,
      eventId,
      seq: retry.seq,
      attempt: retry.attempts + 1,
    };
    const result = await sendWebhook(subscription, attempt.messageId, message.body, nowMs, host.config.environment);
    if (result.kind === 'delivered' || result.kind === 'skipped') {
      host.sql.exec('DELETE FROM webhook_retries WHERE message_id = ?', row.message_id);
      deliveries.push(
        result.kind === 'delivered'
          ? delivery(attempt, 'succeeded', nowMs, result.status)
          : delivery(attempt, 'failed', nowMs),
      );
      continue;
    }
    const nextAt = nextWebhookAttemptAt(retry.firstAttemptAt, attempt.attempt);
    if (nextAt === undefined || nowMs - Date.parse(entry.at) > MAX_MESSAGE_AGE_MS) {
      host.sql.exec('DELETE FROM webhook_retries WHERE message_id = ?', row.message_id);
      deliveries.push(delivery(attempt, 'failed', nowMs, result.status));
      continue;
    }
    saveRetry(host, row.message_id, { ...retry, attempts: attempt.attempt, nextAt });
    deliveries.push(delivery(attempt, 'pending', nowMs, result.status, nextAt));
  }
  memory.retryNextAt = loadRetryNextAt(host);
}

/** The per-message retries waiting (tests). */
export function pendingRetries(host: Pick<AlarmHost, 'sql'>): readonly RetryDoc[] {
  return host.sql.all(RetryRow, 'SELECT message_id, doc FROM webhook_retries').map((row) => row.doc);
}

/** Forgets the room's in-memory webhook state (tests: as an eviction would). */
export function forgetWebhooks(room: RoomState): void {
  memories.delete(room);
}
