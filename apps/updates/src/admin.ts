/**
 * The release scripts' endpoints (`/admin/*`, `Authorization: Bearer <PUBLISH_TOKEN>`): uploads, records, patches and
 * pointers (docs/plan-expo-cloud.md › The update Worker's API).
 *
 * Every write is checked, so a leaked publish token can't ship code: an asset's bytes must hash to its name, an
 * update's manifest must be signed with the environment's key and name only uploaded assets, a pointer can only name
 * a stored update or a signed directive. The Worker holds no signing key.
 *
 * Answers: 201 `{ key }` when written, 200 `{ key }` when it was already there; errors `{ error, detail? }`.
 */
import { z } from 'zod';

import { checkSignature } from './certificate.ts';
import { listClients } from './clients.ts';
import type { Config } from './env.ts';
import { invalid, problem, readCapped, readJsonBody, sha256Base64url } from './http.ts';
import { ExpoManifest, RollBackToEmbeddedDirective } from './protocol.ts';
import {
  AssetHash,
  EmbeddedRecord,
  keys,
  LaunchIndex,
  Platform,
  Pointer,
  RuntimeVersion,
  UpdateId,
  UpdateRecord,
} from './records.ts';
import { exists, missing, newestRecords, readRecord, writeRecord } from './storage.ts';

/** Per asset or patch. A Hermes bundle is a few MB. */
export const MAX_ASSET_BYTES = 50 * 1024 * 1024;
/** Per JSON record: a manifest lists every asset, still well under this. */
export const MAX_RECORD_BYTES = 2 * 1024 * 1024;

const BSDIFF_MAGIC = 'BSDIFF40';

/** `type/subtype`, maybe with parameters. */
const ContentType = z
  .string()
  .max(255)
  .regex(/^[\w.+-]+\/[\w.+-]+(?:\s*;.*)?$/u);

function written(key: string, created: boolean): Response {
  return Response.json({ key }, { status: created ? 201 : 200 });
}

// --- Auth ---

/** Whether the request carries the publish token. Compared as SHA-256 digests in constant time. */
export async function authorized(request: Request, publishToken: string): Promise<boolean> {
  const presented = /^Bearer (\S+)$/u.exec(request.headers.get('authorization') ?? '')?.[1];
  if (presented === undefined) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(presented)),
    crypto.subtle.digest('SHA-256', encoder.encode(publishToken)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

// --- Assets and patches ---

export async function putAsset(request: Request, bucket: R2Bucket, hashParam: string): Promise<Response> {
  const hash = AssetHash.safeParse(hashParam);
  if (!hash.success) return invalid('badPath', hash.error);
  const contentType = ContentType.safeParse(request.headers.get('content-type'));
  if (!contentType.success) return problem(400, 'badContentType', 'Send the asset’s Content-Type.');
  const bytes = await readCapped(request, MAX_ASSET_BYTES);
  if (bytes === undefined) return problem(413, 'tooLarge', `At most ${String(MAX_ASSET_BYTES)} bytes.`);
  const actual = await sha256Base64url(bytes);
  if (actual !== hash.data) return problem(400, 'hashMismatch', `The body’s SHA-256 is ${actual}.`);

  const key = keys.asset(hash.data);
  // Content-addressed: if it's there, it's these bytes.
  if (await exists(bucket, key)) return written(key, false);
  await bucket.put(key, bytes, { httpMetadata: { contentType: contentType.data } });
  return written(key, true);
}

export async function putPatch(
  request: Request,
  bucket: R2Bucket,
  fromParam: string,
  toParam: string,
): Promise<Response> {
  const path = z.object({ from: AssetHash, to: AssetHash }).safeParse({ from: fromParam, to: toParam });
  if (!path.success) return invalid('badPath', path.error);
  const { from, to } = path.data;
  if (from === to) return problem(400, 'samePatchEnds', 'A patch goes between two different assets.');
  const bytes = await readCapped(request, MAX_ASSET_BYTES);
  if (bytes === undefined) return problem(413, 'tooLarge', `At most ${String(MAX_ASSET_BYTES)} bytes.`);
  if (new TextDecoder().decode(bytes.subarray(0, BSDIFF_MAGIC.length)) !== BSDIFF_MAGIC) {
    return problem(400, 'notBsdiff', 'A patch is classic bsdiff: it starts with BSDIFF40.');
  }
  const absent = await missing(bucket, [keys.asset(from), keys.asset(to)]);
  if (absent.length > 0) return problem(409, 'missingAssets', absent.join(', '));

  const key = keys.patch(from, to);
  const created = !(await exists(bucket, key));
  await bucket.put(key, bytes, { httpMetadata: { contentType: 'application/octet-stream' } });
  return written(key, created);
}

// --- Updates and embedded updates ---

const UpdatePath = z.object({ platform: Platform, runtime: RuntimeVersion, id: UpdateId });
const RuntimePath = z.object({ platform: Platform, runtime: RuntimeVersion });

function listOrNone(items: readonly string[]): string {
  return items.length > 0 ? items.join(', ') : 'none';
}

/** What's wrong between a record and the manifest it carries, if anything. */
function manifestMismatch(record: UpdateRecord, manifest: ExpoManifest, origin: string): string | undefined {
  if (manifest.id !== record.id) return `The manifest's id is ${manifest.id}.`;
  if (manifest.runtimeVersion !== record.runtimeVersion) {
    return `The manifest's runtimeVersion is ${manifest.runtimeVersion}.`;
  }
  if (manifest.launchAsset.hash !== record.launchAssetHash) {
    return `The manifest's launch asset is ${manifest.launchAsset.hash}.`;
  }
  const all = [manifest.launchAsset, ...manifest.assets];
  const named = new Set(all.map((asset) => asset.hash));
  const listed = new Set(record.assetHashes);
  const unlisted = [...named].filter((hash) => !listed.has(hash));
  const extra = [...listed].filter((hash) => !named.has(hash));
  if (unlisted.length > 0 || extra.length > 0) {
    return `assetHashes differs from the manifest: missing ${listOrNone(unlisted)}, extra ${listOrNone(extra)}.`;
  }
  // The phone downloads each asset from its url: it must be this server's, by hash.
  const wrongUrl = all.find((asset) => asset.url !== `${origin}/assets/${asset.hash}`);
  if (wrongUrl !== undefined) return `${wrongUrl.url} isn't ${origin}/assets/${wrongUrl.hash}.`;
  return undefined;
}

/** An id's launch asset never changes: phones may already be patching against it. */
async function launchConflict(bucket: R2Bucket, id: UpdateId, launchAssetHash: AssetHash): Promise<boolean> {
  const index = await readRecord(bucket, keys.launch(id), LaunchIndex);
  return index !== undefined && index.launchAssetHash !== launchAssetHash;
}

export async function putUpdate(
  request: Request,
  bucket: R2Bucket,
  config: Config,
  params: { platform: string; runtime: string; id: string },
): Promise<Response> {
  const path = UpdatePath.safeParse(params);
  if (!path.success) return invalid('badPath', path.error);
  const body = await readJsonBody(request, MAX_RECORD_BYTES);
  if (!body.ok) return body.response;
  const parsed = UpdateRecord.safeParse(body.value);
  if (!parsed.success) return invalid('badRecord', parsed.error);
  const record = parsed.data;
  const { platform, runtime, id } = path.data;
  if (record.platform !== platform || record.runtimeVersion !== runtime || record.id !== id) {
    return problem(400, 'pathMismatch', 'The record’s platform, runtimeVersion and id must match the path.');
  }

  let manifestJson: unknown;
  try {
    manifestJson = JSON.parse(record.manifest);
  } catch {
    return problem(400, 'badManifest', 'manifest is not JSON.');
  }
  const manifest = ExpoManifest.safeParse(manifestJson);
  if (!manifest.success) return invalid('badManifest', manifest.error);
  const mismatch = manifestMismatch(record, manifest.data, new URL(request.url).origin);
  if (mismatch !== undefined) return problem(400, 'manifestMismatch', mismatch);

  const signature = await checkSignature(config.certificate, config.keyId, record.manifest, record.signature);
  if (!signature.ok) {
    return problem(400, signature.reason, `The manifest must be signed with the ${config.keyId} key.`);
  }

  const absent = await missing(
    bucket,
    [...new Set(record.assetHashes)].map((hash) => keys.asset(hash)),
  );
  if (absent.length > 0) return problem(409, 'missingAssets', absent.join(', '));

  const key = keys.update(platform, runtime, id);
  const existing = await readRecord(bucket, key, UpdateRecord);
  if (existing !== undefined && (existing.manifest !== record.manifest || existing.signature !== record.signature)) {
    return problem(409, 'updateExists', `${id} is already published with another manifest.`);
  }
  if (await launchConflict(bucket, id, record.launchAssetHash)) {
    return problem(409, 'launchConflict', `${id} already names another launch asset.`);
  }

  await writeRecord(bucket, keys.launch(id), { launchAssetHash: record.launchAssetHash } satisfies LaunchIndex);
  await writeRecord(bucket, key, record, { createdAt: record.createdAt });
  return written(key, existing === undefined);
}

export async function putEmbedded(
  request: Request,
  bucket: R2Bucket,
  params: { platform: string; runtime: string; id: string },
): Promise<Response> {
  const path = UpdatePath.safeParse(params);
  if (!path.success) return invalid('badPath', path.error);
  const body = await readJsonBody(request, MAX_RECORD_BYTES);
  if (!body.ok) return body.response;
  const parsed = EmbeddedRecord.safeParse(body.value);
  if (!parsed.success) return invalid('badRecord', parsed.error);
  const record = parsed.data;
  const { platform, runtime, id } = path.data;
  if (record.platform !== platform || record.runtimeVersion !== runtime || record.id !== id) {
    return problem(400, 'pathMismatch', 'The record’s platform, runtimeVersion and id must match the path.');
  }
  const absent = await missing(bucket, [keys.asset(record.launchAssetHash)]);
  if (absent.length > 0) return problem(409, 'missingAssets', absent.join(', '));
  if (await launchConflict(bucket, id, record.launchAssetHash)) {
    return problem(409, 'launchConflict', `${id} already names another launch asset.`);
  }

  const key = keys.embedded(platform, runtime, id);
  const created = !(await exists(bucket, key));
  await writeRecord(bucket, keys.launch(id), { launchAssetHash: record.launchAssetHash } satisfies LaunchIndex);
  await writeRecord(bucket, key, record, { recordedAt: record.recordedAt });
  return written(key, created);
}

const ListQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) });

export async function listUpdates(
  url: URL,
  bucket: R2Bucket,
  params: { platform: string; runtime: string },
): Promise<Response> {
  const path = RuntimePath.safeParse(params);
  if (!path.success) return invalid('badPath', path.error);
  const query = ListQuery.safeParse({ limit: url.searchParams.get('limit') ?? undefined });
  if (!query.success) return invalid('badQuery', query.error);
  const prefix = keys.updatesPrefix(path.data.platform, path.data.runtime);
  return Response.json(await newestRecords(bucket, prefix, 'createdAt', query.data.limit, UpdateRecord));
}

/** Every embedded update of a platform and runtime (one per build), newest first. */
export async function listEmbedded(bucket: R2Bucket, params: { platform: string; runtime: string }): Promise<Response> {
  const path = RuntimePath.safeParse(params);
  if (!path.success) return invalid('badPath', path.error);
  const prefix = keys.embeddedPrefix(path.data.platform, path.data.runtime);
  return Response.json(await newestRecords(bucket, prefix, 'recordedAt', Number.MAX_SAFE_INTEGER, EmbeddedRecord));
}

// --- Pointers ---

export async function putPointer(
  request: Request,
  bucket: R2Bucket,
  config: Config,
  params: { platform: string; runtime: string },
): Promise<Response> {
  const path = RuntimePath.safeParse(params);
  if (!path.success) return invalid('badPath', path.error);
  const body = await readJsonBody(request, MAX_RECORD_BYTES);
  if (!body.ok) return body.response;
  const parsed = Pointer.safeParse(body.value);
  if (!parsed.success) return invalid('badPointer', parsed.error);
  const pointer = parsed.data;
  const { platform, runtime } = path.data;

  switch (pointer.kind) {
    case 'update': {
      if (!(await exists(bucket, keys.update(platform, runtime, pointer.updateId)))) {
        return problem(409, 'missingUpdate', `No update ${pointer.updateId} for ${platform} ${runtime}.`);
      }
      break;
    }
    case 'rollBackToEmbedded': {
      let directiveJson: unknown;
      try {
        directiveJson = JSON.parse(pointer.directive);
      } catch {
        return problem(400, 'badDirective', 'directive is not JSON.');
      }
      const directive = RollBackToEmbeddedDirective.safeParse(directiveJson);
      if (!directive.success) return invalid('badDirective', directive.error);
      const signature = await checkSignature(config.certificate, config.keyId, pointer.directive, pointer.signature);
      if (!signature.ok) {
        return problem(400, signature.reason, `The directive must be signed with the ${config.keyId} key.`);
      }
      break;
    }
  }

  const key = keys.pointer(platform, runtime);
  const created = !(await exists(bucket, key));
  await writeRecord(bucket, key, pointer);
  return written(key, created);
}

export async function getPointer(bucket: R2Bucket, params: { platform: string; runtime: string }): Promise<Response> {
  const path = RuntimePath.safeParse(params);
  if (!path.success) return invalid('badPath', path.error);
  const pointer = await readRecord(bucket, keys.pointer(path.data.platform, path.data.runtime), Pointer);
  return pointer === undefined ? problem(404, 'notFound', 'Nothing published yet.') : Response.json(pointer);
}

// --- Phones ---

const ClientsQuery = z.object({
  platform: Platform.optional(),
  runtime: RuntimeVersion.optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(1000),
});

export async function getClients(url: URL, db: D1Database): Promise<Response> {
  const query = ClientsQuery.safeParse({
    platform: url.searchParams.get('platform') ?? undefined,
    runtime: url.searchParams.get('runtime') ?? undefined,
    limit: url.searchParams.get('limit') ?? undefined,
  });
  if (!query.success) return invalid('badQuery', query.error);
  const { platform, runtime, limit } = query.data;
  return Response.json(await listClients(db, { platform, runtimeVersion: runtime, limit }));
}
