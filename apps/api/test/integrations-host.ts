import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { exportPKCS8, generateKeyPair } from 'jose';
import { vi } from 'vitest';

import { type ApnsConfig, type Config, config } from '../src/env.ts';
import type { AlarmHost } from '../src/room/alarms.ts';
import type { EventRoom } from '../src/room/event-room.ts';
import { RoomIdempotency } from '../src/room/idempotency.ts';
import { EventLog } from '../src/room/log.ts';
import { RoomSql } from '../src/room/sql.ts';
import { RoomState } from '../src/room/state.ts';
import { roomFor } from '../src/room/stub.ts';
import type { NewLogEntry } from '../src/room/types.ts';
import { eventIdOf } from './event-fixtures.ts';

/**
 * Runs W3's alarm work inside an event's room with a clock the test controls: a fresh view of the room's storage
 * (its own RoomState, so the in-memory outbox state starts as after an eviction), the room's real alarm removed so
 * it doesn't run alongside, and a config the test can switch integrations on in.
 */
export function inRoom<T>(
  eventId: string,
  work: (host: AlarmHost, state: DurableObjectState) => Promise<T>,
  overrides: Partial<Config> = {},
): Promise<T> {
  return runInDurableObject(roomFor(env, eventIdOf(eventId)), async (_room: EventRoom, state) => {
    await state.storage.deleteAlarm();
    const sql = new RoomSql(state.storage.sql);
    const room = new RoomState(sql);
    room.load();
    const host: AlarmHost = {
      room,
      sql,
      log: new EventLog(sql, room),
      idempotency: new RoomIdempotency(sql),
      config: { ...config(env), ...overrides },
      env,
      system: () => Promise.resolve(),
    };
    return work(host, state);
  });
}

/** Appends entries to the room's log, as a command would (one log row). */
export function appendEntries(host: AlarmHost, entries: readonly NewLogEntry[], at: string): void {
  for (const entry of entries) host.log.append(entry, { actor: { kind: 'system' }, at });
  host.log.flush();
}

/** APNs credentials with a fresh ES256 key, and the public half to check what it signed. */
export async function apnsKey() {
  const pair = await generateKeyPair('ES256', { extractable: true });
  const apns: ApnsConfig = {
    teamId: 'TEAM123456',
    keyId: 'KEY1234567',
    privateKey: await exportPKCS8(pair.privateKey),
  };
  return { apns, publicKey: pair.publicKey };
}

export interface Captured {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: string;
  readonly raw: Uint8Array<ArrayBuffer>;
}

const realFetch = globalThis.fetch.bind(globalThis);

/** Stubs fetch for URLs starting with `prefix`; anything else goes to the real fetch. */
export function stubFetch(prefix: string, handler: (request: Captured) => Response | Promise<Response>): Captured[] {
  const captured: Captured[] = [];
  const original = realFetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    if (!request.url.startsWith(prefix)) return original(request);
    const raw = new Uint8Array(await request.arrayBuffer());
    const entry = {
      url: request.url,
      method: request.method,
      headers: request.headers,
      body: new TextDecoder().decode(raw),
      raw,
    };
    captured.push(entry);
    return handler(entry);
  });
  return captured;
}
