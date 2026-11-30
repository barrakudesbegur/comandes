import { z } from 'zod';

import type { RoomSql } from './sql.ts';
import type { RoomCaller } from './types.ts';

/**
 * The room's Idempotency-Key records: written in the same transaction as the command they belong to, so a retry
 * either finds the first answer or runs as if it was the first. Kept 24 h; the alarm clears expired ones in
 * batches. Keys are scoped to the caller (device, customer, app), so two callers' keys never meet.
 */

export const ROOM_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

const Row = z.object({ request_hash: z.string(), response: z.string(), expires_at: z.int() });
const MinRow = z.object({ next: z.int().nullable() });

export function idempotencyScope(caller: RoomCaller): string {
  switch (caller.kind) {
    case 'member':
      return `dev:${caller.device.id}`;
    case 'customer':
      return `cus:${caller.tokenHash}`;
    case 'pay':
      return `pay:${caller.tokenHash}`;
    case 'client':
      // Phones with no token yet: one app's callers are many people, so their keys are kept apart by IP too. A key
      // replayed from elsewhere then makes its own customer instead of handing out someone else's token.
      return `cli:${caller.apiClientId}:${caller.ip}`;
    case 'secret':
      return `sec:${caller.apiClientId}`;
    case 'system':
      return 'sys';
  }
}

export class RoomIdempotency {
  readonly #inFlight = new Set<string>();
  #nextExpiry: number | undefined | null = null;

  readonly #sql: RoomSql;

  constructor(sql: RoomSql) {
    this.#sql = sql;
  }

  find(key: string, nowMs: number): { readonly hash: string; readonly response: unknown } | undefined {
    const row = this.#sql.one(Row, 'SELECT request_hash, response, expires_at FROM idempotency WHERE key = ?', key);
    if (row === undefined || row.expires_at <= nowMs) return undefined;
    const response: unknown = JSON.parse(row.response);
    return { hash: row.request_hash, response };
  }

  /** Marks a key as being worked on (while a command waits for `prepare`). False if it already is. */
  claim(key: string): boolean {
    if (this.#inFlight.has(key)) return false;
    this.#inFlight.add(key);
    return true;
  }

  release(key: string): void {
    this.#inFlight.delete(key);
  }

  record(key: string, command: string, hash: string, response: unknown, nowMs: number): void {
    const expiresAt = nowMs + ROOM_IDEMPOTENCY_TTL_MS;
    this.#sql.exec(
      `INSERT INTO idempotency (key, command, request_hash, response, expires_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET command = excluded.command, request_hash = excluded.request_hash,
         response = excluded.response, expires_at = excluded.expires_at`,
      key,
      command,
      hash,
      JSON.stringify(response ?? null),
      expiresAt,
    );
    if (this.#nextExpiry === null || this.#nextExpiry === undefined || expiresAt < this.#nextExpiry) {
      this.#nextExpiry = expiresAt;
    }
  }

  /** When the oldest record expires, for the alarm. */
  nextExpiry(): number | undefined {
    if (this.#nextExpiry === null) {
      this.#nextExpiry = this.#sql.one(MinRow, 'SELECT min(expires_at) AS next FROM idempotency')?.next ?? undefined;
    }
    return this.#nextExpiry;
  }

  /** Deletes expired records. Each one deleted is a row written, so this runs in hourly batches. */
  clearExpired(nowMs: number): number {
    const deleted = this.#sql.exec('DELETE FROM idempotency WHERE expires_at <= ? RETURNING key', nowMs).length;
    this.#nextExpiry = null;
    return deleted;
  }
}
