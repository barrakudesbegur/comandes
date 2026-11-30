import { z } from 'zod';

import { WebhookPayload } from '@comandes/contract';
import {
  type EventId,
  nextWebhookAttemptAt,
  WEBHOOK_RETRY_DELAYS_MS,
  type WebhookEndpointId,
  type WebhookEventType,
} from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { listWebhookEndpoints } from '../../db/api-clients.ts';
import type { AlarmHost } from '../../room/alarms.ts';
import { docColumn } from '../../room/sql.ts';
import type { RoomState } from '../../room/state.ts';
import type { LogEntry } from '../../room/types.ts';
import { type DeliveryView, pruneDeliveries, recordDeliveries } from './deliveries.ts';
import { messageIdFor, webhookHeaders } from './signing.ts';

/**
 * The webhook outbox (Standard Webhooks), run by the room's alarm (`alarmTasks.webhooks`). It is the event log
 * itself plus, per endpoint, a cursor (`webhook_cursors`: how far it got) and a row only for a message that failed
 * on its own (`webhook_retries`). The guarantees, as told to quina:
 * - at least once: a `webhook-id` is the same on every attempt (receivers drop duplicates by it, and by
 *   `order.version`);
 * - normally in `seq` order per endpoint, with no ordering promise across retries;
 * - no head-of-line blocking between endpoints: each endpoint is delivered on its own.
 *
 * Failures:
 * - an endpoint that's down (network error, timeout, 5xx, 408, 425, 429) backs off as a whole on the domain's
 *   schedule (5 s … 24 h): later messages wait for it and go out in order once it answers again, so an outage costs
 *   one cursor row per attempt instead of a row per message;
 * - a message an endpoint refuses (any other 4xx) is retried on its own with the same schedule, and the endpoint
 *   carries on with the next one;
 * - a message older than 24 h is given up and logged as failed.
 *
 * Rows written (Workers Free shares 100k a day with quina): cursors are persisted lazily, at most every 30 s or 50
 * entries per endpoint, and at once when their failure state changes. A room evicted with an unpersisted cursor
 * delivers those entries again, with the same ids. Each attempt is one D1 row in the delivery log, in one batch.
 */

/** How long the room waits after a change before delivering, so a burst of commands goes out in one run. */
const COALESCE_MS = 500;
/** How long the endpoint list is trusted before it's read from D1 again. */
const ENDPOINTS_TTL_MS = 60_000;
const PERSIST_EVERY_MS = 30_000;
const PERSIST_EVERY_ENTRIES = 50;
/** Entries read from the log per run; a run that has more schedules the next one at once. */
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
}

const Failing = z.object({
  /** The message being retried: the endpoint's next one. */
  headSeq: z.int().min(0),
  attempts: z.int().min(1),
  firstAttemptAt: z.int(),
  nextAt: z.int(),
});
type Failing = z.output<typeof Failing>;

const CursorDoc = z.object({ failing: Failing.exactOptional() });

interface Cursor {
  readonly endpointId: WebhookEndpointId;
  deliveredSeq: number;
  persistedSeq: number;
  persistedAt: number;
  /** Whether the stored row is behind this one. */
  dirty: boolean;
  failing?: Failing;
}

const RetryDoc = z.object({
  endpointId: z.string(),
  seq: z.int().min(1),
  attempts: z.int().min(1),
  firstAttemptAt: z.int(),
  nextAt: z.int(),
});
type RetryDoc = z.output<typeof RetryDoc>;

interface OutboxMemory {
  subscriptions?: { readonly list: readonly Subscription[]; readonly loadedAt: number; readonly atSeq: number };
  cursors?: Map<WebhookEndpointId, Cursor>;
  /** The earliest per-message retry, `null` when not known yet. */
  retryNextAt: number | undefined | null;
  pendingSince?: number;
  running: boolean;
  lastPruneAt: number;
}

const memories = new WeakMap<RoomState, OutboxMemory>();

function memoryOf(room: RoomState): OutboxMemory {
  let memory = memories.get(room);
  if (memory === undefined) {
    memory = { retryNextAt: null, running: false, lastPruneAt: 0 };
    memories.set(room, memory);
  }
  return memory;
}

function earliest(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

function coalesced(memory: OutboxMemory, nowMs: number): number {
  memory.pendingSince ??= nowMs;
  return memory.pendingSince + COALESCE_MS;
}

const RetryRow = z.object({ message_id: z.string(), doc: docColumn(RetryDoc) });
const CursorRow = z.object({ endpoint_id: z.string(), delivered_seq: z.int(), doc: docColumn(CursorDoc) });

function loadRetryNextAt(host: AlarmHost): number | undefined {
  let next: number | undefined;
  for (const row of host.sql.all(RetryRow, 'SELECT message_id, doc FROM webhook_retries')) {
    next = earliest(next, row.doc.nextAt);
  }
  return next;
}

/** When the outbox next has work: synchronous and from memory, since it runs after every command. */
export function outboxNextAt(host: AlarmHost, nowMs: number): number | undefined {
  if (!host.room.configured) return undefined;
  const memory = memoryOf(host.room);
  if (memory.running) return undefined;
  memory.retryNextAt ??= loadRetryNextAt(host);
  let next = memory.retryNextAt;
  const lastSeq = host.room.lastSeq;
  const subscriptions = memory.subscriptions;
  if (subscriptions === undefined || nowMs - subscriptions.loadedAt >= ENDPOINTS_TTL_MS) {
    // Endpoints unknown or stale: worth a look only if the log moved since the last one.
    if (subscriptions === undefined || lastSeq > subscriptions.atSeq) next = earliest(next, coalesced(memory, nowMs));
  }
  for (const cursor of memory.cursors?.values() ?? []) {
    if (cursor.failing !== undefined) next = earliest(next, cursor.failing.nextAt);
    else if (lastSeq > cursor.deliveredSeq) next = earliest(next, coalesced(memory, nowMs));
    if (cursor.dirty) next = earliest(next, cursor.persistedAt + PERSIST_EVERY_MS);
  }
  return next;
}

export interface OutboxRunOptions {
  /** Replaces D1's endpoint list (tests). */
  readonly subscriptions?: readonly Subscription[];
}

/** Delivers what's due: new log entries per endpoint, then the per-message retries. */
export async function runOutbox(host: AlarmHost, nowMs: number, options: OutboxRunOptions = {}): Promise<void> {
  if (!host.room.configured) return;
  const memory = memoryOf(host.room);
  if (memory.running) return;
  memory.running = true;
  delete memory.pendingSince;
  const deliveries: DeliveryView[] = [];
  try {
    const subscriptions = await loadSubscriptions(host, memory, nowMs, options);
    const cursors = loadCursors(host, memory, subscriptions, nowMs);
    const due = subscriptions.filter((subscription) => {
      const cursor = cursors.get(subscription.id);
      return cursor !== undefined && (cursor.failing === undefined || cursor.failing.nextAt <= nowMs);
    });
    const from = Math.min(...due.map((subscription) => cursors.get(subscription.id)?.deliveredSeq ?? 0));
    const batch = due.length === 0 ? [] : host.log.since(from, BATCH).entries;
    await Promise.all(
      due.map(async (subscription) => {
        const cursor = cursors.get(subscription.id);
        if (cursor !== undefined) await deliverEntries(host, subscription, cursor, batch, nowMs, deliveries);
      }),
    );
    await runRetries(host, memory, subscriptions, nowMs, deliveries);
    persistCursors(host, cursors, nowMs);
  } finally {
    memory.running = false;
  }
  await recordDeliveries(host.env.DB, deliveries);
  if (nowMs - memory.lastPruneAt >= PRUNE_EVERY_MS) {
    memory.lastPruneAt = nowMs;
    await pruneDeliveries(host.env.DB, [...(memory.cursors?.keys() ?? [])], nowMs);
  }
}

async function loadSubscriptions(
  host: AlarmHost,
  memory: OutboxMemory,
  nowMs: number,
  options: OutboxRunOptions,
): Promise<readonly Subscription[]> {
  if (options.subscriptions !== undefined) {
    memory.subscriptions = { list: options.subscriptions, loadedAt: nowMs, atSeq: host.room.lastSeq };
    return options.subscriptions;
  }
  const cached = memory.subscriptions;
  if (cached !== undefined && nowMs - cached.loadedAt < ENDPOINTS_TTL_MS) return cached.list;
  const atSeq = host.room.lastSeq;
  try {
    const eventId = host.room.eventId;
    const endpoints = await listWebhookEndpoints(host.env.DB);
    const list = endpoints
      .filter((endpoint) => endpoint.eventIds === undefined || endpoint.eventIds.includes(eventId))
      .map(
        (endpoint): Subscription => ({
          id: endpoint.id,
          url: endpoint.url,
          secrets: [
            endpoint.secret,
            ...(endpoint.previousSecret !== undefined &&
            endpoint.previousSecretExpiresAt !== undefined &&
            Date.parse(endpoint.previousSecretExpiresAt) > nowMs
              ? [endpoint.previousSecret]
              : []),
          ],
          types: new Set(endpoint.eventTypes),
          createdAtMs: Date.parse(endpoint.createdAt),
        }),
      );
    memory.subscriptions = { list, loadedAt: nowMs, atSeq };
    return list;
  } catch (error) {
    console.error('Could not read the webhook endpoints', error);
    return cached?.list ?? [];
  }
}

/** The stored cursors, plus a new one for an endpoint seen for the first time: it starts at its creation. */
function loadCursors(
  host: AlarmHost,
  memory: OutboxMemory,
  subscriptions: readonly Subscription[],
  nowMs: number,
): Map<WebhookEndpointId, Cursor> {
  if (memory.cursors === undefined) {
    const cursors = new Map<WebhookEndpointId, Cursor>();
    for (const row of host.sql.all(CursorRow, 'SELECT endpoint_id, delivered_seq, doc FROM webhook_cursors')) {
      const subscription = subscriptions.find((candidate) => candidate.id === row.endpoint_id);
      if (subscription === undefined) continue;
      cursors.set(subscription.id, {
        endpointId: subscription.id,
        deliveredSeq: row.delivered_seq,
        persistedSeq: row.delivered_seq,
        persistedAt: nowMs,
        dirty: false,
        ...(row.doc.failing === undefined ? {} : { failing: row.doc.failing }),
      });
    }
    memory.cursors = cursors;
  }
  const cursors = memory.cursors;
  for (const subscription of subscriptions) {
    if (cursors.has(subscription.id)) continue;
    const before = new Date(subscription.createdAtMs).toISOString();
    const start =
      host.sql.one(z.object({ s: z.int().nullable() }), 'SELECT max(last_seq) AS s FROM log WHERE at < ?', before)?.s ??
      0;
    cursors.set(subscription.id, {
      endpointId: subscription.id,
      deliveredSeq: start,
      persistedSeq: -1,
      persistedAt: nowMs,
      dirty: true,
    });
  }
  for (const id of cursors.keys()) {
    if (!subscriptions.some((subscription) => subscription.id === id)) cursors.delete(id);
  }
  return cursors;
}

function persistCursors(host: AlarmHost, cursors: ReadonlyMap<WebhookEndpointId, Cursor>, nowMs: number): void {
  for (const cursor of cursors.values()) {
    if (!cursor.dirty) continue;
    const due =
      cursor.persistedSeq < 0 ||
      cursor.deliveredSeq - cursor.persistedSeq >= PERSIST_EVERY_ENTRIES ||
      nowMs - cursor.persistedAt >= PERSIST_EVERY_MS;
    if (due) persistCursor(host, cursor, nowMs);
  }
}

function persistCursor(host: AlarmHost, cursor: Cursor, nowMs: number): void {
  host.sql.exec(
    `INSERT INTO webhook_cursors (endpoint_id, delivered_seq, doc) VALUES (?, ?, ?)
     ON CONFLICT (endpoint_id) DO UPDATE SET delivered_seq = excluded.delivered_seq, doc = excluded.doc`,
    cursor.endpointId,
    cursor.deliveredSeq,
    JSON.stringify(cursor.failing === undefined ? {} : { failing: cursor.failing }),
  );
  cursor.persistedSeq = cursor.deliveredSeq;
  cursor.persistedAt = nowMs;
  cursor.dirty = false;
}

function advance(cursor: Cursor, seq: number): void {
  if (seq <= cursor.deliveredSeq) return;
  cursor.deliveredSeq = seq;
  cursor.dirty = true;
}

// One message ---------------------------------------------------------------------------------------------------------

export type SendResult =
  | { readonly kind: 'delivered'; readonly status: number }
  /** The endpoint refused this message (a 4xx): retried on its own. */
  | { readonly kind: 'refused'; readonly status: number }
  /** The endpoint is down: it backs off as a whole. */
  | { readonly kind: 'unavailable'; readonly status?: number };

const ENDPOINT_DOWN_STATUSES = new Set([408, 425, 429]);

/** Signs and POSTs one message. Redirects aren't followed: an endpoint must answer where it was registered. */
export async function sendWebhook(
  subscription: Pick<Subscription, 'url' | 'secrets'>,
  messageId: string,
  body: string,
  nowMs: number,
): Promise<SendResult> {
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

/** The webhook body for a log entry, checked against the contract. `undefined` if the entry has none, or it's bad. */
export function webhookBody(eventId: EventId, entry: LogEntry): { readonly type: WebhookEventType; readonly body: string } | undefined {
  if (entry.webhook === undefined) return undefined;
  const parsed = WebhookPayload.safeParse({
    type: entry.webhook.type,
    timestamp: entry.at,
    eventId,
    seq: entry.seq,
    data: entry.webhook.data,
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

function delivery(
  subscription: Subscription,
  messageId: DeliveryView['messageId'],
  type: WebhookEventType,
  eventId: EventId,
  seq: number,
  attempt: number,
  status: DeliveryView['status'],
  nowMs: number,
  responseStatus?: number,
  nextAttemptAt?: number,
): DeliveryView {
  return {
    id: newId('webhookDelivery'),
    messageId,
    endpointId: subscription.id,
    type,
    eventId,
    seq,
    attempt,
    status,
    at: new Date(nowMs).toISOString(),
    ...(responseStatus === undefined ? {} : { responseStatus }),
    ...(nextAttemptAt === undefined ? {} : { nextAttemptAt: new Date(nextAttemptAt).toISOString() }),
  };
}

async function deliverEntries(
  host: AlarmHost,
  subscription: Subscription,
  cursor: Cursor,
  entries: readonly LogEntry[],
  nowMs: number,
  deliveries: DeliveryView[],
): Promise<void> {
  const eventId = host.room.eventId;
  for (const entry of entries) {
    if (entry.seq <= cursor.deliveredSeq) continue;
    const message = entry.webhook !== undefined && subscription.types.has(entry.webhook.type) ? webhookBody(eventId, entry) : undefined;
    if (message === undefined) {
      advance(cursor, entry.seq);
      continue;
    }
    const messageId = await messageIdFor(eventId, entry.seq, subscription.id, Date.parse(entry.at));
    const head = cursor.failing?.headSeq === entry.seq ? cursor.failing : undefined;
    const attempt = (head?.attempts ?? 0) + 1;
    if (nowMs - Date.parse(entry.at) > MAX_MESSAGE_AGE_MS) {
      deliveries.push(delivery(subscription, messageId, message.type, eventId, entry.seq, attempt, 'failed', nowMs));
      advance(cursor, entry.seq);
      continue;
    }
    const result = await sendWebhook(subscription, messageId, message.body, nowMs);
    if (result.kind === 'delivered') {
      deliveries.push(
        delivery(subscription, messageId, message.type, eventId, entry.seq, attempt, 'succeeded', nowMs, result.status),
      );
      advance(cursor, entry.seq);
      if (cursor.failing !== undefined) {
        delete cursor.failing;
        persistCursor(host, cursor, nowMs);
      }
      continue;
    }
    if (result.kind === 'refused') {
      const firstAttemptAt = head?.firstAttemptAt ?? nowMs;
      const nextAt = nextWebhookAttemptAt(firstAttemptAt, attempt);
      if (nextAt === undefined) {
        deliveries.push(
          delivery(subscription, messageId, message.type, eventId, entry.seq, attempt, 'failed', nowMs, result.status),
        );
      } else {
        saveRetry(host, messageId, { endpointId: subscription.id, seq: entry.seq, attempts: attempt, firstAttemptAt, nextAt });
        deliveries.push(
          delivery(subscription, messageId, message.type, eventId, entry.seq, attempt, 'pending', nowMs, result.status, nextAt),
        );
      }
      advance(cursor, entry.seq);
      if (cursor.failing !== undefined) {
        delete cursor.failing;
        persistCursor(host, cursor, nowMs);
      }
      continue;
    }
    // The endpoint is down: back off as a whole, and keep this message at the head.
    const firstAttemptAt = head?.firstAttemptAt ?? nowMs;
    const nextAt = nextWebhookAttemptAt(firstAttemptAt, attempt) ?? nowMs + LAST_DELAY_MS;
    cursor.failing = { headSeq: entry.seq, attempts: attempt, firstAttemptAt, nextAt };
    cursor.dirty = true;
    deliveries.push(
      delivery(subscription, messageId, message.type, eventId, entry.seq, attempt, 'pending', nowMs, result.status, nextAt),
    );
    persistCursor(host, cursor, nowMs);
    return;
  }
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
  memory: OutboxMemory,
  subscriptions: readonly Subscription[],
  nowMs: number,
  deliveries: DeliveryView[],
): Promise<void> {
  if (memory.retryNextAt === null) memory.retryNextAt = loadRetryNextAt(host);
  if (memory.retryNextAt === undefined || memory.retryNextAt > nowMs) return;
  const eventId = host.room.eventId;
  for (const row of host.sql.all(RetryRow, 'SELECT message_id, doc FROM webhook_retries')) {
    const retry = row.doc;
    if (retry.nextAt > nowMs) continue;
    const subscription = subscriptions.find((candidate) => candidate.id === retry.endpointId);
    const entry = host.log.since(retry.seq - 1, 1).entries[0];
    const wanted =
      subscription !== undefined &&
      entry?.seq === retry.seq &&
      entry.webhook !== undefined &&
      subscription.types.has(entry.webhook.type);
    const message = wanted ? webhookBody(eventId, entry) : undefined;
    // The endpoint was removed, or no longer wants it: nothing left to retry.
    if (subscription === undefined || entry === undefined || message === undefined) {
      host.sql.exec('DELETE FROM webhook_retries WHERE message_id = ?', row.message_id);
      continue;
    }
    const messageId = await messageIdFor(eventId, retry.seq, subscription.id, Date.parse(entry.at));
    const attempt = retry.attempts + 1;
    const result = await sendWebhook(subscription, messageId, message.body, nowMs);
    const responseStatus = result.status;
    if (result.kind === 'delivered') {
      host.sql.exec('DELETE FROM webhook_retries WHERE message_id = ?', row.message_id);
      deliveries.push(
        delivery(subscription, messageId, message.type, eventId, retry.seq, attempt, 'succeeded', nowMs, responseStatus),
      );
      continue;
    }
    const nextAt = nextWebhookAttemptAt(retry.firstAttemptAt, attempt);
    if (nextAt === undefined || nowMs - Date.parse(entry.at) > MAX_MESSAGE_AGE_MS) {
      host.sql.exec('DELETE FROM webhook_retries WHERE message_id = ?', row.message_id);
      deliveries.push(
        delivery(subscription, messageId, message.type, eventId, retry.seq, attempt, 'failed', nowMs, responseStatus),
      );
      continue;
    }
    saveRetry(host, row.message_id, { ...retry, attempts: attempt, nextAt });
    deliveries.push(
      delivery(subscription, messageId, message.type, eventId, retry.seq, attempt, 'pending', nowMs, responseStatus, nextAt),
    );
  }
  memory.retryNextAt = loadRetryNextAt(host);
}

/** What the tests read: the cursors as stored, and the retries waiting. */
export function outboxState(host: Pick<AlarmHost, 'sql'>): {
  readonly cursors: readonly { readonly endpointId: string; readonly deliveredSeq: number; readonly failing?: Failing }[];
  readonly retries: readonly RetryDoc[];
} {
  return {
    cursors: host.sql
      .all(CursorRow, 'SELECT endpoint_id, delivered_seq, doc FROM webhook_cursors')
      .map((row) => ({
        endpointId: row.endpoint_id,
        deliveredSeq: row.delivered_seq,
        ...(row.doc.failing === undefined ? {} : { failing: row.doc.failing }),
      })),
    retries: host.sql.all(RetryRow, 'SELECT message_id, doc FROM webhook_retries').map((row) => row.doc),
  };
}

/** Forgets the room's in-memory outbox state (tests: as if the room had been evicted). */
export function forgetOutbox(room: RoomState): void {
  memories.delete(room);
}
