/**
 * The update Worker's API, as the release scripts use it (docs/plan-expo-cloud.md › The update Worker's API).
 * `/admin/*` takes `Authorization: Bearer <publish token>`; `/assets/*` and `/manifest` are public, as phones see
 * them. The Worker checks every write itself (hashes, signatures, that assets exist), so the token alone can't ship
 * code. Responses are checked with the shared schemas (apps/updates/src/records.ts).
 */
import { z } from 'zod';

import {
  ClientRow,
  EmbeddedRecord,
  Pointer,
  UpdateRecord,
  type AssetHash,
  type Platform,
  type RuntimeVersion,
} from '../../../apps/updates/src/records.ts';
import { ReleaseError } from './config.ts';
import { sha256Base64Url } from './manifest.ts';

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const ATTEMPTS = 3;
const UPLOAD_TIMEOUT_MS = 5 * 60_000;
const READ_TIMEOUT_MS = 60_000;

/** A list endpoint's body: the records themselves, or wrapped in an object under `key`. */
function parseList<T>(schema: z.ZodType<T>, key: string, body: unknown, what: string): T[] {
  const list = z.array(schema);
  const direct = list.safeParse(body);
  if (direct.success) return direct.data;
  const wrapped = z.object({ [key]: list }).safeParse(body);
  const records = wrapped.success ? wrapped.data[key] : undefined;
  if (records === undefined) {
    throw new ReleaseError(`${what}: the update Worker answered ${z.prettifyError(direct.error)}`);
  }
  return records;
}

export class UpdatesClient {
  readonly origin: string;
  readonly #token: string | undefined;
  readonly #fetch: Fetch;

  constructor(origin: string, token: string | undefined, fetchImpl: Fetch = fetch) {
    this.origin = origin;
    this.#token = token;
    this.#fetch = fetchImpl;
  }

  async #request(
    method: string,
    path: string,
    init: { body?: Uint8Array | string; headers?: Record<string, string>; admin?: boolean } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = { ...init.headers };
    if (init.admin === true) {
      if (this.#token === undefined) throw new ReleaseError(`${method} ${path} needs the publish token.`);
      headers['authorization'] = `Bearer ${this.#token}`;
    }
    const timeout = init.body === undefined ? READ_TIMEOUT_MS : UPLOAD_TIMEOUT_MS;
    let lastError: unknown;
    // Every call here is idempotent (content-addressed PUTs, reads), so a dropped connection or a 5xx is retried.
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      try {
        const response = await this.#fetch(`${this.origin}${path}`, {
          method,
          headers,
          ...(init.body === undefined
            ? {}
            : { body: typeof init.body === 'string' ? init.body : new Uint8Array(init.body) }),
          signal: AbortSignal.timeout(timeout),
        });
        if (response.status < 500 || attempt === ATTEMPTS) return response;
        lastError = new ReleaseError(`${method} ${path}: ${String(response.status)}`);
      } catch (error) {
        lastError = error;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000 * 3 ** (attempt - 1)));
    }
    const reason = lastError instanceof Error ? lastError.message : String(lastError);
    throw new ReleaseError(`${method} ${this.origin}${path} failed: ${reason}`);
  }

  async #expectOk(response: Response, what: string): Promise<void> {
    if (response.ok) return;
    const text = (await response.text()).slice(0, 2000);
    throw new ReleaseError(`${what}: the update Worker answered ${String(response.status)}. ${text}`);
  }

  async #json(path: string, what: string): Promise<unknown> {
    const response = await this.#request('GET', path, { admin: true });
    await this.#expectOk(response, what);
    return response.json();
  }

  async #putJson(path: string, body: unknown, what: string): Promise<void> {
    const response = await this.#request('PUT', path, {
      admin: true,
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    });
    await this.#expectOk(response, what);
  }

  /** `HEAD /assets/:hash`: whether the Worker already has a file. */
  async hasAsset(hash: AssetHash): Promise<boolean> {
    const response = await this.#request('HEAD', `/assets/${hash}`);
    if (response.status === 404) return false;
    await this.#expectOk(response, `HEAD /assets/${hash}`);
    return true;
  }

  /** `GET /assets/:hash`, checked against its hash. */
  async getAsset(hash: AssetHash): Promise<Buffer> {
    const response = await this.#request('GET', `/assets/${hash}`);
    await this.#expectOk(response, `GET /assets/${hash}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (sha256Base64Url(bytes) !== hash) throw new ReleaseError(`GET /assets/${hash} served other bytes.`);
    return bytes;
  }

  async putAsset(hash: AssetHash, bytes: Uint8Array, contentType: string): Promise<void> {
    const response = await this.#request('PUT', `/admin/assets/${hash}`, {
      admin: true,
      body: bytes,
      headers: { 'content-type': contentType },
    });
    await this.#expectOk(response, `PUT /admin/assets/${hash}`);
  }

  async putUpdate(record: UpdateRecord): Promise<void> {
    const checked = UpdateRecord.parse(record);
    await this.#putJson(
      `/admin/updates/${checked.platform}/${checked.runtimeVersion}/${checked.id}`,
      checked,
      'Storing the update',
    );
  }

  async putEmbedded(record: EmbeddedRecord): Promise<void> {
    const checked = EmbeddedRecord.parse(record);
    await this.#putJson(
      `/admin/embedded/${checked.platform}/${checked.runtimeVersion}/${checked.id}`,
      checked,
      "Recording the build's embedded update",
    );
  }

  async putPatch(from: AssetHash, to: AssetHash, patch: Uint8Array): Promise<void> {
    const response = await this.#request('PUT', `/admin/patches/${from}/${to}`, {
      admin: true,
      body: patch,
      headers: { 'content-type': 'application/octet-stream' },
    });
    await this.#expectOk(response, `PUT /admin/patches/${from}/${to}`);
  }

  async putPointer(platform: Platform, runtime: RuntimeVersion, pointer: Pointer): Promise<void> {
    await this.#putJson(`/admin/pointers/${platform}/${runtime}`, Pointer.parse(pointer), 'Moving the pointer');
  }

  /** What phones on that runtime get now, or undefined if nothing was ever published. */
  async getPointer(platform: Platform, runtime: RuntimeVersion): Promise<Pointer | undefined> {
    const response = await this.#request('GET', `/admin/pointers/${platform}/${runtime}`, { admin: true });
    if (response.status === 404) return undefined;
    await this.#expectOk(response, 'Reading the pointer');
    return Pointer.parse(await response.json());
  }

  /** The runtime's latest update records (the Worker gives up to 50), newest first. */
  async listUpdates(platform: Platform, runtime: RuntimeVersion, limit = 50): Promise<UpdateRecord[]> {
    const body = await this.#json(
      `/admin/updates/${platform}/${runtime}?limit=${String(limit)}`,
      'Listing the updates',
    );
    return parseList(UpdateRecord, 'updates', body, 'Listing the updates').toSorted((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
  }

  /** The runtime's embedded updates (one per build), or undefined if the Worker doesn't list them. */
  async listEmbedded(platform: Platform, runtime: RuntimeVersion): Promise<EmbeddedRecord[] | undefined> {
    const response = await this.#request('GET', `/admin/embedded/${platform}/${runtime}`, { admin: true });
    if (response.status === 404 || response.status === 405) return undefined;
    await this.#expectOk(response, 'Listing the embedded updates');
    return parseList(EmbeddedRecord, 'embedded', await response.json(), 'Listing the embedded updates').toSorted(
      (a, b) => b.recordedAt.localeCompare(a.recordedAt),
    );
  }

  async listClients(): Promise<ClientRow[]> {
    return parseList(
      ClientRow,
      'clients',
      await this.#json('/admin/clients', 'Listing the phones'),
      'Listing the phones',
    );
  }

  /** A public GET, as a phone makes it. */
  async phoneGet(path: string, headers: Record<string, string>): Promise<Response> {
    return this.#request('GET', path, { headers });
  }
}
