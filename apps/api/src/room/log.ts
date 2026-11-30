import { z } from 'zod';

import { ApiClientId, CustomerId, DeviceId, MemberId, OrderId, RequestId as RequestIdSchema } from '@comandes/contract';
import { EVENT_LOG_ENTRY_TYPES, IDENTIFICATIONS, type RequestId, WEBHOOK_EVENT_TYPES } from '@comandes/domain';

import { docColumn, type RoomSql } from './sql.ts';
import type { RoomState } from './state.ts';
import type { LogActor, LogEntry, NewLogEntry } from './types.ts';

/**
 * The event log: every change gets the next `seq`. A command's entries are written as ONE row (`seq` is its first,
 * `last_seq` its last), so a command costs one log row however many entries it makes. The log is never pruned while
 * the event lives: a night is a few thousand rows, and any client can catch up from any `seq`.
 */

const LogActorSchema: z.ZodType<LogActor> = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('member'),
    memberId: MemberId,
    identification: z.enum(IDENTIFICATIONS),
    approverId: MemberId.exactOptional(),
    deviceId: DeviceId.exactOptional(),
  }),
  z.object({ kind: z.literal('customer'), customerId: CustomerId }),
  z.object({ kind: z.literal('apiClient'), apiClientId: ApiClientId }),
  z.object({ kind: z.literal('system') }),
]);

const Message = z.looseObject({ type: z.string() });

export const LogEntrySchema: z.ZodType<LogEntry> = z.object({
  seq: z.int().min(1),
  at: z.string(),
  type: z.enum(EVENT_LOG_ENTRY_TYPES),
  actor: LogActorSchema,
  requestId: RequestIdSchema.exactOptional(),
  members: Message.exactOptional(),
  public: Message.exactOptional(),
  customer: z
    .object({ customerId: CustomerId.exactOptional(), orderId: OrderId.exactOptional(), message: Message })
    .exactOptional(),
  webhook: z.object({ type: z.enum(WEBHOOK_EVENT_TYPES), data: z.record(z.string(), z.unknown()) }).exactOptional(),
  audit: z
    .object({
      action: z.string(),
      target: z.object({ kind: z.string(), id: z.string() }).exactOptional(),
      before: z.unknown().optional(),
      after: z.unknown().optional(),
      reason: z.string().exactOptional(),
    })
    .exactOptional(),
});

const LogRow = z.object({ seq: z.int(), last_seq: z.int(), entries: docColumn(z.array(LogEntrySchema)) });

/** Drops `undefined` fields, so stored entries match what `exactOptionalPropertyTypes` expects when read back. */
function compact<T extends object>(value: T): T {
  const parsed: unknown = JSON.parse(JSON.stringify(value));
  return parsed as T; // A JSON round trip of a T is a T without its undefined fields.
}

export class EventLog {
  #pending: LogEntry[] = [];

  readonly #sql: RoomSql;
  readonly #state: RoomState;

  constructor(sql: RoomSql, state: RoomState) {
    this.#sql = sql;
    this.#state = state;
  }

  /** Adds an entry to the current command. Returns its seq. Written by `flush`, in the same transaction. */
  append(
    entry: NewLogEntry,
    context: { readonly actor: LogActor; readonly at: string; readonly requestId?: RequestId },
  ): number {
    const seq = this.#state.lastSeq + this.#pending.length + 1;
    this.#pending.push(
      compact({
        ...entry,
        seq,
        at: context.at,
        actor: context.actor,
        ...(context.requestId === undefined ? {} : { requestId: context.requestId }),
      }),
    );
    return seq;
  }

  get pendingCount(): number {
    return this.#pending.length;
  }

  /** Writes the pending entries as one row and returns them. */
  flush(): readonly LogEntry[] {
    const entries = this.#pending;
    this.#pending = [];
    const first = entries[0];
    const last = entries.at(-1);
    if (first === undefined || last === undefined) return [];
    this.#sql.exec(
      'INSERT INTO log (seq, last_seq, at, entries) VALUES (?, ?, ?, ?)',
      first.seq,
      last.seq,
      first.at,
      JSON.stringify(entries),
    );
    this.#state.advanceSeq(last.seq);
    return entries;
  }

  discard(): void {
    this.#pending = [];
  }

  /** The entries after `seq`, oldest first, at most `limit` of them (and whether there were more). */
  since(seq: number, limit = 5000): { readonly entries: readonly LogEntry[]; readonly more: boolean } {
    // By the primary key, so a catch-up reads only what it returns plus the batch it starts in (docs/ops/load-test.md):
    // the batch holding `seq` begins at the largest `seq` not above it; the entries before `seq` are skipped below.
    const rows = this.#sql.all(
      LogRow,
      'SELECT seq, last_seq, entries FROM log WHERE seq >= coalesce((SELECT max(seq) FROM log WHERE seq <= ?), 0) ORDER BY seq',
      seq,
    );
    const entries: LogEntry[] = [];
    for (const row of rows) {
      for (const entry of row.entries) {
        if (entry.seq <= seq) continue;
        if (entries.length >= limit) return { entries, more: true };
        entries.push(entry);
      }
    }
    return { entries, more: false };
  }
}
