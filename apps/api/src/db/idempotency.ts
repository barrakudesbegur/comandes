import { z } from 'zod';

import { idempotencyKeyValue } from '@comandes/contract';

import { canonicalJson, sha256Hex } from '../auth/crypto.ts';
import { seal, unseal } from '../auth/sealed.ts';
import { ApiProblem } from '../http/problem.ts';
import { first, run } from './sql.ts';

/**
 * `Idempotency-Key` for requests that don't go to an EventRoom (draft-ietf-httpapi-idempotency-key-header): the first
 * request with a key runs and its output is kept 24 h; a retry with the same key and body gets that output again;
 * the same key with another body gets `idempotencyKeyReused`, and one still running `idempotencyKeyInUse`.
 * EventRoom commands keep their keys in the room, in the same transaction as their writes (src/room/idempotency.ts).
 */

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

const sealPurpose = (scope: string, key: string): string => `idempotency:${scope}:${key}`;

const KeyRow = z.object({
  request_hash: z.string(),
  status: z.enum(['pending', 'done']),
  response: z.string().nullable(),
  expires_at: z.string(),
});

/**
 * Stored answers are sealed (src/auth/sealed.ts): some carry a secret shown once (a new `csk_` or `cpr_` key, a
 * webhook signing secret, an approval), and D1 otherwise keeps only hashes of those. A retry gets the answer back.
 */
export interface IdempotencyRequest {
  /** Who is asking: a session, a device or an API client. */
  readonly scope: string;
  /** The `Idempotency-Key` header as sent (quotes allowed). */
  readonly header: string;
  /** What identifies the request: the operation and its input. */
  readonly fingerprint: unknown;
  /** Seals the stored answers (SESSION_PEPPER). */
  readonly pepper: string;
}

/**
 * Runs `work` once per key. Its output must be JSON-serializable; a replay returns the stored copy. A failure
 * releases the key, so a retry runs again.
 */
export async function idempotent<T>(db: D1Database, request: IdempotencyRequest, work: () => Promise<T>): Promise<T> {
  const key = idempotencyKeyValue(request.header);
  const hash = await sha256Hex(canonicalJson(request.fingerprint));
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + IDEMPOTENCY_TTL_MS).toISOString();
  await run(db, 'DELETE FROM idempotency_keys WHERE scope = ? AND key = ? AND expires_at < ?', [
    request.scope,
    key,
    nowIso,
  ]);
  const claimed = await run(
    db,
    `INSERT INTO idempotency_keys (scope, key, request_hash, status, created_at, expires_at) VALUES (?, ?, ?, 'pending', ?, ?)
     ON CONFLICT DO NOTHING`,
    [request.scope, key, hash, nowIso, expiresAt],
  );
  if (claimed === 0) {
    const existing = await first(
      db,
      KeyRow,
      'SELECT request_hash, status, response, expires_at FROM idempotency_keys WHERE scope = ? AND key = ?',
      [request.scope, key],
    );
    if (existing === undefined) return idempotent(db, request, work);
    if (existing.request_hash !== hash) throw new ApiProblem('idempotencyKeyReused');
    if (existing.status === 'pending' || existing.response === null) throw new ApiProblem('idempotencyKeyInUse');
    // Answers stored before they were sealed are plain JSON, and expire within a day.
    const text =
      existing.response.startsWith('{') || existing.response === 'null'
        ? existing.response
        : await unseal(request.pepper, sealPurpose(request.scope, key), existing.response);
    if (text === undefined) throw new Error(`The stored answer for ${request.scope} can't be opened`);
    const stored: unknown = JSON.parse(text);
    return stored as T; // Stored by this function from a `T` (JSON round trip of the same operation's output).
  }
  try {
    const result = await work();
    const sealed = await seal(request.pepper, sealPurpose(request.scope, key), JSON.stringify(result ?? null));
    await run(db, `UPDATE idempotency_keys SET status = 'done', response = ? WHERE scope = ? AND key = ?`, [
      sealed,
      request.scope,
      key,
    ]);
    return result;
  } catch (error) {
    await run(db, 'DELETE FROM idempotency_keys WHERE scope = ? AND key = ?', [request.scope, key]);
    throw error;
  }
}

/**
 * Remembers a request by its key without keeping its output, for work whose output must never be stored (a session
 * refresh's tokens). A retry with the same key for the same request is then recognised by `isRemembered`.
 */
export async function remember(
  db: D1Database,
  request: { readonly scope: string; readonly header: string; readonly requestHash: string },
  expiresAt: string,
  now: string,
): Promise<void> {
  await run(
    db,
    `INSERT INTO idempotency_keys (scope, key, request_hash, status, created_at, expires_at)
     VALUES (?, ?, ?, 'done', ?, ?)
     ON CONFLICT (scope, key) DO UPDATE SET request_hash = excluded.request_hash, status = 'done', response = NULL,
       created_at = excluded.created_at, expires_at = excluded.expires_at`,
    [request.scope, idempotencyKeyValue(request.header), request.requestHash, now, expiresAt],
  );
}

/** Whether this key was remembered for this same request, and hasn't expired. */
export async function isRemembered(
  db: D1Database,
  request: { readonly scope: string; readonly header: string; readonly requestHash: string },
  now: string,
): Promise<boolean> {
  const row = await first(
    db,
    z.object({ request_hash: z.string() }),
    'SELECT request_hash FROM idempotency_keys WHERE scope = ? AND key = ? AND expires_at > ?',
    [request.scope, idempotencyKeyValue(request.header), now],
  );
  return row?.request_hash === request.requestHash;
}
