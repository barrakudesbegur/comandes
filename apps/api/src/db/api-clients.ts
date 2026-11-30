import { z } from 'zod';

import {
  ApiClientId as ApiClientIdSchema,
  ApiClientScope as ApiClientScopeContract,
  EventId as EventIdSchema,
  WebhookEndpointId as WebhookEndpointIdSchema,
} from '@comandes/contract';
import { type ApiClientId, type ApiClientScope, type MemberId, WEBHOOK_EVENT_TYPES } from '@comandes/domain';

import { newId } from '../auth/crypto.ts';
import { all, bool, first, json, nullableJson, nullableText, orNull, run, toBool } from './sql.ts';

/** API clients, their keys and webhook endpoints (D1). The secret key is only ever stored as its hash. */

/** comandes' own customer app, matched by origin (same-origin requests) with no publishable key. Seeded by 0001_init. */
export const CUSTOMER_WEB_CLIENT_ID = 'cli_0000000000000000000000cweb' as const;

/** Scopes as the contract spells them (mutable arrays, like every API output). */
export const ApiClientScopeSchema = ApiClientScopeContract;
export type ApiClientScopeRecord = z.output<typeof ApiClientScopeContract>;

const Origins = z.array(z.string());

const ApiClientRow = z
  .object({
    id: ApiClientIdSchema,
    name: z.string(),
    kind: z.enum(['firstParty', 'thirdParty']),
    publishable_key: nullableText,
    secret_key_hint: nullableText,
    has_secret: bool,
    allowed_origins: json(Origins),
    scopes: json(z.array(ApiClientScopeSchema)),
    uses_comandes_push: bool,
    status: z.enum(['active', 'disabled']),
    created_at: z.string(),
    updated_at: z.string(),
  })
  .transform((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    publishableKey: row.publishable_key,
    secretKeyHint: row.secret_key_hint,
    hasSecretKey: row.has_secret,
    allowedOrigins: row.allowed_origins,
    scopes: row.scopes,
    usesComandesPush: row.uses_comandes_push,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
export type ApiClientRecord = z.output<typeof ApiClientRow>;

const COLUMNS =
  'id, name, kind, publishable_key, secret_key_hint, (secret_key_hash IS NOT NULL) AS has_secret, allowed_origins, scopes, ' +
  'uses_comandes_push, status, created_at, updated_at';

export function getApiClient(db: D1Database, id: ApiClientId): Promise<ApiClientRecord | undefined> {
  return first(db, ApiClientRow, `SELECT ${COLUMNS} FROM api_clients WHERE id = ?`, [id]);
}

export function apiClientByPublishableKey(db: D1Database, key: string): Promise<ApiClientRecord | undefined> {
  return first(db, ApiClientRow, `SELECT ${COLUMNS} FROM api_clients WHERE publishable_key = ?`, [key]);
}

export function apiClientBySecretHash(db: D1Database, hash: string): Promise<ApiClientRecord | undefined> {
  return first(db, ApiClientRow, `SELECT ${COLUMNS} FROM api_clients WHERE secret_key_hash = ?`, [hash]);
}

export function listApiClients(db: D1Database): Promise<ApiClientRecord[]> {
  return all(db, ApiClientRow, `SELECT ${COLUMNS} FROM api_clients ORDER BY created_at, id`);
}

export interface NewApiClient {
  readonly name: string;
  readonly publishableKey?: string;
  readonly secretKeyHash?: string;
  readonly secretKeyHint?: string;
  readonly allowedOrigins: readonly string[];
  readonly scopes: readonly ApiClientScope[];
  readonly usesComandesPush: boolean;
  readonly createdBy?: MemberId;
}

export async function insertApiClient(db: D1Database, input: NewApiClient, now: string): Promise<ApiClientRecord> {
  const id = newId('apiClient');
  await run(
    db,
    `INSERT INTO api_clients (id, name, kind, publishable_key, secret_key_hash, secret_key_hint, allowed_origins, scopes,
       uses_comandes_push, status, created_at, updated_at, created_by)
     VALUES (?, ?, 'thirdParty', ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
    [
      id,
      input.name,
      orNull(input.publishableKey),
      orNull(input.secretKeyHash),
      orNull(input.secretKeyHint),
      JSON.stringify(input.allowedOrigins),
      JSON.stringify(input.scopes),
      toBool(input.usesComandesPush),
      now,
      now,
      orNull(input.createdBy),
    ],
  );
  const client = await getApiClient(db, id);
  if (client === undefined) throw new Error('The API client just created is missing');
  return client;
}

export interface ApiClientUpdate {
  readonly name?: string;
  readonly allowedOrigins?: readonly string[];
  readonly scopes?: readonly ApiClientScope[];
  readonly usesComandesPush?: boolean;
  readonly status?: 'active' | 'disabled';
  readonly publishableKey?: string;
  readonly secretKeyHash?: string;
  readonly secretKeyHint?: string;
}

export async function updateApiClient(
  db: D1Database,
  id: ApiClientId,
  update: ApiClientUpdate,
  now: string,
): Promise<void> {
  const sets: string[] = [];
  const params: (string | number)[] = [];
  const add = (column: string, value: string | number | undefined) => {
    if (value === undefined) return;
    sets.push(`${column} = ?`);
    params.push(value);
  };
  add('name', update.name);
  add('allowed_origins', update.allowedOrigins === undefined ? undefined : JSON.stringify(update.allowedOrigins));
  add('scopes', update.scopes === undefined ? undefined : JSON.stringify(update.scopes));
  add('uses_comandes_push', update.usesComandesPush === undefined ? undefined : toBool(update.usesComandesPush));
  add('status', update.status);
  add('publishable_key', update.publishableKey);
  add('secret_key_hash', update.secretKeyHash);
  add('secret_key_hint', update.secretKeyHint);
  if (sets.length === 0) return;
  add('updated_at', now);
  await run(db, `UPDATE api_clients SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
}

// Proof keys --------------------------------------------------------------------------------------------------------

/** The client's sealed proof key (src/auth/sealed.ts), if it has one. */
export async function sealedProofKey(db: D1Database, id: ApiClientId): Promise<string | undefined> {
  const row = await first(db, z.object({ proof_key: nullableText }), 'SELECT proof_key FROM api_clients WHERE id = ?', [
    id,
  ]);
  return row?.proof_key;
}

/**
 * Stores a sealed proof key. `onlyIfMissing`: keeps one another request stored first (two first uses at once), and
 * says whether this one was stored.
 */
export async function setSealedProofKey(
  db: D1Database,
  id: ApiClientId,
  sealed: string,
  options: { readonly onlyIfMissing: boolean },
): Promise<boolean> {
  const changed = await run(
    db,
    `UPDATE api_clients SET proof_key = ? WHERE id = ?${options.onlyIfMissing ? ' AND proof_key IS NULL' : ''}`,
    [sealed, id],
  );
  return changed > 0;
}

/** Every origin any active client allows, for CORS preflights (which carry no key). */
export async function allAllowedOrigins(db: D1Database): Promise<Set<string>> {
  const rows = await all(
    db,
    z.object({ allowed_origins: json(Origins) }),
    `SELECT allowed_origins FROM api_clients WHERE status = 'active'`,
  );
  return new Set(rows.flatMap((row) => row.allowed_origins));
}

// Webhook endpoints ---------------------------------------------------------------------------------------------------

const EndpointRow = z
  .object({
    id: WebhookEndpointIdSchema,
    api_client_id: ApiClientIdSchema,
    url: z.string(),
    secret: z.string(),
    event_types: json(z.array(z.enum(WEBHOOK_EVENT_TYPES))),
    event_ids: nullableJson(z.array(EventIdSchema)),
    status: z.enum(['active', 'disabled']),
    previous_secret: nullableText,
    previous_secret_expires_at: nullableText,
    created_at: z.string(),
    updated_at: z.string(),
  })
  .transform((row) => ({
    id: row.id,
    apiClientId: row.api_client_id,
    previousSecret: row.previous_secret,
    previousSecretExpiresAt: row.previous_secret_expires_at,
    url: row.url,
    secret: row.secret,
    eventTypes: row.event_types,
    eventIds: row.event_ids,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
export type WebhookEndpointRecord = z.output<typeof EndpointRow>;

export function listWebhookEndpoints(db: D1Database, apiClientId?: ApiClientId): Promise<WebhookEndpointRecord[]> {
  return apiClientId === undefined
    ? all(db, EndpointRow, `SELECT * FROM webhook_endpoints WHERE status = 'active' ORDER BY id`)
    : all(db, EndpointRow, 'SELECT * FROM webhook_endpoints WHERE api_client_id = ? ORDER BY id', [apiClientId]);
}

export async function insertWebhookEndpoint(
  db: D1Database,
  input: {
    /** Made by the caller when it needs the id first (to seal the secret for this endpoint). */
    readonly id?: string;
    readonly apiClientId: ApiClientId;
    readonly url: string;
    readonly secret: string;
    readonly eventTypes: readonly string[];
    readonly eventIds?: readonly string[];
    readonly enabled?: boolean;
  },
  now: string,
): Promise<WebhookEndpointRecord> {
  const id = input.id ?? newId('webhookEndpoint');
  await run(
    db,
    `INSERT INTO webhook_endpoints (id, api_client_id, url, secret, event_types, event_ids, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.apiClientId,
      input.url,
      input.secret,
      JSON.stringify(input.eventTypes),
      input.eventIds === undefined ? null : JSON.stringify(input.eventIds),
      input.enabled === false ? 'disabled' : 'active',
      now,
      now,
    ],
  );
  const endpoint = await first(db, EndpointRow, 'SELECT * FROM webhook_endpoints WHERE id = ?', [id]);
  if (endpoint === undefined) throw new Error('The webhook endpoint just created is missing');
  return endpoint;
}

export async function getWebhookEndpoint(
  db: D1Database,
  clientId: ApiClientId,
  id: string,
): Promise<WebhookEndpointRecord | undefined> {
  return first(db, EndpointRow, 'SELECT * FROM webhook_endpoints WHERE id = ? AND api_client_id = ?', [id, clientId]);
}

export async function updateWebhookEndpoint(
  db: D1Database,
  id: string,
  update: {
    readonly url?: string;
    readonly eventTypes?: readonly string[];
    readonly enabled?: boolean;
    readonly secret?: string;
    readonly previousSecret?: string;
    readonly previousSecretExpiresAt?: string;
  },
  now: string,
): Promise<void> {
  const sets: string[] = [];
  const params: (string | number)[] = [];
  const add = (column: string, value: string | undefined) => {
    if (value === undefined) return;
    sets.push(`${column} = ?`);
    params.push(value);
  };
  add('url', update.url);
  add('event_types', update.eventTypes === undefined ? undefined : JSON.stringify(update.eventTypes));
  add('status', update.enabled === undefined ? undefined : update.enabled ? 'active' : 'disabled');
  add('secret', update.secret);
  add('previous_secret', update.previousSecret);
  add('previous_secret_expires_at', update.previousSecretExpiresAt);
  add('updated_at', now);
  await run(db, `UPDATE webhook_endpoints SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
}

export async function deleteWebhookEndpoint(db: D1Database, id: string): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM webhook_deliveries WHERE endpoint_id = ?').bind(id),
    db.prepare('DELETE FROM webhook_endpoints WHERE id = ?').bind(id),
  ]);
}
