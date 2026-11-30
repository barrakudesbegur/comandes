import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect } from 'vitest';

import { parseId } from '@comandes/domain';

import type { EventRoom } from '../src/room/event-room.ts';
import { roomFor } from '../src/room/stub.ts';
import type { RoomCaller } from '../src/room/types.ts';
import { call, devLogin, expectStatus, field, idempotencyKey, type Member, ORIGIN, text, unique } from './helpers.ts';

/** Fixtures for event features: a catalog, stations, menu entries, secret keys, shared devices. */

export function eventIdOf(raw: string) {
  const id = parseId('event', raw);
  if (id === undefined) throw new Error(`Not an event id: ${raw}`);
  return id;
}

/** Headers for a POST that creates something. */
export function creating(member: Member, extra: Record<string, string> = {}): Record<string, string> {
  return { ...member.auth, 'idempotency-key': idempotencyKey(), ...extra };
}

/** What the customer app sends: same origin, so no `Comandes-Client` is needed. */
export const CUSTOMER_APP = { origin: ORIGIN };

export type Person = Member & { readonly email: string };

/** A member signed in on a personal device: an admin (who may do everything a manager may), or not. */
export async function person(options: { readonly admin?: boolean } = {}): Promise<Person> {
  const email = `${unique(options.admin === true ? 'admin' : 'm')}@barrakudesbegur.org`;
  return { ...(await devLogin(email, options)), email };
}

export async function createCategory(owner: Member, name = 'Begudes'): Promise<string> {
  const result = await call('/categories', { method: 'POST', headers: creating(owner), json: { name } });
  expectStatus(result, 201);
  return text(result.body, 'id');
}

export interface ProductBody {
  readonly name: string;
  readonly categoryId: string;
  readonly alcohol?: boolean;
  readonly variants: readonly { readonly name: string; readonly defaultPriceCents: number }[];
  readonly optionGroups?: readonly {
    readonly name: string;
    readonly min: number;
    readonly max?: number;
    readonly options: readonly { readonly name: string; readonly defaultPriceDeltaCents: number }[];
  }[];
}

export interface CatalogProduct {
  readonly id: string;
  readonly variantIds: readonly string[];
  readonly optionIds: readonly string[];
  readonly body: unknown;
}

export async function createProduct(owner: Member, product: ProductBody): Promise<CatalogProduct> {
  const result = await call('/products', {
    method: 'POST',
    headers: creating(owner),
    json: { alcohol: false, optionGroups: [], combinations: [], ...product },
  });
  expectStatus(result, 201);
  const variants = field(result.body, 'variants');
  const groups = field(result.body, 'optionGroups');
  if (!Array.isArray(variants) || !Array.isArray(groups)) throw new Error('A product without variants');
  return {
    id: text(result.body, 'id'),
    variantIds: variants.map((_, index) => text(variants, index, 'id')),
    optionIds: groups.flatMap((_, g) => {
      const options = field(groups, g, 'options');
      return Array.isArray(options) ? options.map((__, o) => text(options, o, 'id')) : [];
    }),
    body: result.body,
  };
}

export async function createStation(owner: Member, eventId: string, name = 'Barra'): Promise<string> {
  const result = await call(`/events/${eventId}/stations`, {
    method: 'POST',
    headers: creating(owner),
    json: { name },
  });
  expectStatus(result, 201);
  return text(result.body, 'id');
}

export async function addEntry(
  owner: Member,
  eventId: string,
  body: Record<string, unknown> & { readonly productId: string; readonly stationId: string },
): Promise<{ readonly id: string; readonly body: unknown }> {
  const result = await call(`/events/${eventId}/menu/entries`, {
    method: 'POST',
    headers: creating(owner),
    json: body,
  });
  expectStatus(result, 201);
  return { id: text(result.body, 'id'), body: result.body };
}

/** An API client with a secret key, limited to these scopes. */
export async function secretKey(
  owner: Member,
  scopes: readonly unknown[],
): Promise<{ readonly clientId: string; readonly auth: Record<string, string> }> {
  const result = await call('/api-clients', {
    method: 'POST',
    headers: creating(owner),
    json: { name: unique('quina'), allowedOrigins: [], scopes },
  });
  expectStatus(result, 201);
  return {
    clientId: text(result.body, 'client', 'id'),
    auth: { authorization: `Bearer ${text(result.body, 'secretKey')}` },
  };
}

/** Sets a member's PIN (managers need one to approve on a shared device). */
export async function setPin(who: Member, pin = '4826'): Promise<string> {
  const result = await call('/me/pin', { method: 'PUT', headers: who.auth, json: { pin } });
  expect({ status: result.status, body: result.body }).toMatchObject({ status: 204 });
  return pin;
}

/**
 * Enrolls a fresh device as a shared device of a station, by a manager signing in on it. Returns its session headers;
 * add `comandes-acting-member` per request.
 */
export async function sharedDevice(manager: Person, eventId: string, stationId: string) {
  const onDevice = await devLogin(manager.email);
  const result = await call(`/events/${eventId}/shared-devices`, {
    method: 'POST',
    headers: onDevice.auth,
    json: { stationId, name: 'Tauleta barra' },
  });
  expectStatus(result, 201);
  return { authorization: `Bearer ${text(result.body, 'session', 'accessToken')}` };
}

/** A one-use approval from a manager's PIN, typed on that device. */
export async function approval(
  device: Record<string, string>,
  body: {
    readonly memberId: string;
    readonly pin: string;
    readonly action: string;
    readonly eventId: string;
    readonly targetId?: string;
  },
): Promise<string> {
  const result = await call('/approvals', {
    method: 'POST',
    headers: { ...device, 'idempotency-key': idempotencyKey() },
    json: body,
  });
  expectStatus(result, 201);
  return text(result.body, 'approval');
}

/** A member caller as the room sees it, for calling room commands directly (and reading their rows written). */
export function managerCaller(manager: Member): RoomCaller {
  const memberId = parseId('member', manager.id);
  const deviceId = parseId('device', manager.deviceId);
  if (memberId === undefined || deviceId === undefined) throw new Error('Not a member');
  return {
    kind: 'member',
    member: { id: memberId, kind: 'barrakudes', status: 'active', admin: true },
    isManager: true,
    device: { id: deviceId, kind: 'personal' },
    sessionId: 'test',
  };
}

/** The room's last log row's entries (what streams and webhooks get). */
export async function lastLogEntries(eventId: string): Promise<unknown[]> {
  return runInDurableObject(roomFor(env, eventIdOf(eventId)), (_room: EventRoom, state) => {
    const rows = state.storage.sql.exec('SELECT entries FROM log ORDER BY seq DESC LIMIT 1').toArray();
    const entries = rows[0]?.['entries'];
    if (typeof entries !== 'string') return [];
    const parsed: unknown = JSON.parse(entries);
    return Array.isArray(parsed) ? parsed.map((entry: unknown) => entry) : [];
  });
}
