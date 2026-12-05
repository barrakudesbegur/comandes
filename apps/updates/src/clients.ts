/**
 * The phones' log in D1 (migrations/0001_clients.sql): each manifest request upserts its phone's row, keyed by
 * EAS-Client-ID, so `GET /admin/clients` shows who runs what, and which updates crashed on whom.
 */
import { z } from 'zod';

import { ClientRow, Platform, RuntimeVersion } from './records.ts';

export interface ClientCheck {
  readonly clientId: string;
  readonly platform: Platform;
  readonly runtimeVersion: string;
  readonly currentUpdateId: string | undefined;
  readonly embeddedUpdateId: string | undefined;
  readonly recentFailedUpdateIds: readonly string[];
}

export async function recordClient(db: D1Database, check: ClientCheck, now: Date): Promise<void> {
  await db
    .prepare(
      `INSERT INTO clients (client_id, platform, runtime_version, current_update_id, embedded_update_id,
         recent_failed_update_ids, last_seen)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT (client_id) DO UPDATE SET
         platform = excluded.platform,
         runtime_version = excluded.runtime_version,
         current_update_id = excluded.current_update_id,
         embedded_update_id = excluded.embedded_update_id,
         recent_failed_update_ids = excluded.recent_failed_update_ids,
         last_seen = excluded.last_seen`,
    )
    .bind(
      check.clientId,
      check.platform,
      check.runtimeVersion,
      check.currentUpdateId ?? null,
      check.embeddedUpdateId ?? null,
      JSON.stringify(check.recentFailedUpdateIds),
      now.toISOString(),
    )
    .run();
}

const JsonStringList = z
  .string()
  .transform((text, ctx) => {
    try {
      const parsed: unknown = JSON.parse(text);
      return parsed;
    } catch {
      ctx.issues.push({ code: 'custom', message: 'Not JSON.', input: text });
      return z.NEVER;
    }
  })
  .pipe(z.array(z.string()));

/** A `clients` row as D1 returns it, mapped to the admin shape. */
const DbClientRow = z
  .object({
    client_id: z.string(),
    platform: Platform,
    runtime_version: RuntimeVersion,
    current_update_id: z.string().nullable(),
    embedded_update_id: z.string().nullable(),
    recent_failed_update_ids: JsonStringList,
    last_seen: z.iso.datetime(),
  })
  .transform((row): ClientRow => ({
    clientId: row.client_id,
    platform: row.platform,
    runtimeVersion: row.runtime_version,
    currentUpdateId: row.current_update_id,
    embeddedUpdateId: row.embedded_update_id,
    recentFailedUpdateIds: row.recent_failed_update_ids,
    lastSeen: row.last_seen,
  }))
  .pipe(ClientRow);

export interface ClientFilter {
  readonly platform: Platform | undefined;
  readonly runtimeVersion: string | undefined;
  readonly limit: number;
}

/** The phones, last seen first. */
export async function listClients(db: D1Database, filter: ClientFilter): Promise<ClientRow[]> {
  const { results } = await db
    .prepare(
      `SELECT client_id, platform, runtime_version, current_update_id, embedded_update_id, recent_failed_update_ids,
         last_seen
       FROM clients
       WHERE (?1 IS NULL OR platform = ?1) AND (?2 IS NULL OR runtime_version = ?2)
       ORDER BY last_seen DESC, client_id
       LIMIT ?3`,
    )
    .bind(filter.platform ?? null, filter.runtimeVersion ?? null, filter.limit)
    .all();
  return z.array(DbClientRow).parse(results);
}
