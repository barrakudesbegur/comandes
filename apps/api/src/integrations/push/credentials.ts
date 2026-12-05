import { z } from 'zod';

import type { RoomState } from '../../room/state.ts';

/**
 * The push providers' short-lived credentials: the APNs provider token (./apns.ts) and Google's access token
 * (./fcm.ts). Each is kept in memory and in the room's storage (`meta`, one row each, written only when a new one is
 * made), so a room that wakes again reuses what it had instead of minting anew: Apple refuses a provider token
 * refreshed more than once in 20 minutes (`TooManyProviderTokenUpdates`). Reads are checked with the caller's schema,
 * like any storage read.
 */

export type CredentialKey = 'push.apns' | 'push.fcm';

export interface CredentialStore {
  read: <T>(key: CredentialKey, schema: z.ZodType<T>) => T | undefined;
  write: (key: CredentialKey, value: unknown) => void;
}

const MetaRow = z.object({ value: z.string() });

const memories = new WeakMap<RoomState, Map<CredentialKey, unknown>>();

function parse<T>(schema: z.ZodType<T>, value: unknown): T | undefined {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** The room's store: memory first, then its `meta` row. */
export function roomCredentials(room: RoomState): CredentialStore {
  let memory = memories.get(room);
  if (memory === undefined) {
    memory = new Map();
    memories.set(room, memory);
  }
  const cache = memory;
  return {
    read(key, schema) {
      if (cache.has(key)) return parse(schema, cache.get(key));
      const row = room.sql.one(MetaRow, 'SELECT value FROM meta WHERE key = ?', key);
      if (row === undefined) return undefined;
      let value: unknown;
      try {
        value = JSON.parse(row.value);
      } catch {
        return undefined;
      }
      const parsed = parse(schema, value);
      if (parsed !== undefined) cache.set(key, parsed);
      return parsed;
    },
    write(key, value) {
      cache.set(key, value);
      room.sql.exec(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        key,
        JSON.stringify(value),
      );
    },
  };
}

/** A store in memory only (tests). */
export function memoryCredentials(): CredentialStore & { readonly values: Map<CredentialKey, unknown> } {
  const values = new Map<CredentialKey, unknown>();
  return {
    values,
    read: (key, schema) => (values.has(key) ? parse(schema, values.get(key)) : undefined),
    write: (key, value) => {
      values.set(key, value);
    },
  };
}
