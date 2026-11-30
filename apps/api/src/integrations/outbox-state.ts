import { z } from 'zod';

import type { RoomSql } from '../room/sql.ts';
import type { RoomState } from '../room/state.ts';

/**
 * How far the room's outboxes got in the event log: each webhook endpoint's cursor (and its back-off while it's
 * down) and the push cursor. It's ONE row (the room's `meta`, key `integrations.outbox`), written at most once per
 * outbox run and only when something was sent or a failure changed. Rows written are the budget (docs/plan.md ›
 * Decisions log), and a hibernatable room is evicted 10 s after its last request, so state kept only in memory would
 * be lost often: one row per run is the price of never sending a push twice.
 */

export const OUTBOX_META_KEY = 'integrations.outbox';

export const Failing = z.object({
  /** The message being retried: the endpoint's next one. */
  headSeq: z.int().min(0),
  attempts: z.int().min(1),
  firstAttemptAt: z.int(),
  nextAt: z.int(),
});
export type Failing = z.output<typeof Failing>;

const EndpointCursor = z.object({ seq: z.int().min(0), failing: Failing.exactOptional() });

export const OutboxDoc = z.object({
  push: z.object({ seq: z.int().min(0) }).exactOptional(),
  endpoints: z.record(z.string(), EndpointCursor).default({}),
});
export type OutboxDoc = z.output<typeof OutboxDoc>;

interface Stored {
  doc: OutboxDoc;
  dirty: boolean;
}

const stores = new WeakMap<RoomState, Stored>();

const MetaRow = z.object({ value: z.string() });

function load(sql: RoomSql): OutboxDoc {
  const row = sql.one(MetaRow, 'SELECT value FROM meta WHERE key = ?', OUTBOX_META_KEY);
  if (row === undefined) return { endpoints: {} };
  const parsed = OutboxDoc.safeParse(JSON.parse(row.value));
  if (!parsed.success) {
    console.error('The outbox state does not match its schema: starting over', parsed.error.issues.slice(0, 3));
    return { endpoints: {} };
  }
  return parsed.data;
}

/** The room's outbox state, read from storage the first time after a wake. Mutate it, then `markDirty`. */
export function outboxDoc(room: RoomState): OutboxDoc {
  let stored = stores.get(room);
  if (stored === undefined) {
    stored = { doc: load(room.sql), dirty: false };
    stores.set(room, stored);
  }
  return stored.doc;
}

export function markDirty(room: RoomState): void {
  const stored = stores.get(room);
  if (stored !== undefined) stored.dirty = true;
}

/** Writes the state if it changed. Called once at the end of an outbox run. */
export function flushOutbox(room: RoomState): void {
  const stored = stores.get(room);
  if (stored?.dirty !== true) return;
  room.sql.exec(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    OUTBOX_META_KEY,
    JSON.stringify(stored.doc),
  );
  stored.dirty = false;
}

/** Forgets what's in memory, as an eviction would (tests). */
export function forgetOutboxState(room: RoomState): void {
  stores.delete(room);
}
