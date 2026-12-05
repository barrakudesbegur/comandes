/**
 * What phones call: `GET /manifest` and `GET` / `HEAD /assets/:hash` (docs/plan-expo-cloud.md › The update Worker's
 * API). Both only read R2; the manifest request also logs the phone in D1, after the response.
 */
import { z } from 'zod';

import { recordClient } from './clients.ts';
import type { Config } from './env.ts';
import { problem } from './http.ts';
import { EXTENSIONS, ManifestRequestHeaders, manifestRequestHeaders, multipart, PROTOCOL_HEADERS } from './protocol.ts';
import { type AssetHash, keys, LaunchIndex, Pointer, UpdateRecord } from './records.ts';
import { readRecord } from './storage.ts';

/** "No update for you": the spec's empty multipart response, as a 204 with no body. */
function noUpdate(): Response {
  return new Response(null, { status: 204, headers: PROTOCOL_HEADERS });
}

function multipartResponse(parts: Parameters<typeof multipart>[0]): Response {
  const { contentType, body } = multipart(parts);
  return new Response(body, { status: 200, headers: { ...PROTOCOL_HEADERS, 'content-type': contentType } });
}

/** The `keyid` a phone expects, from `expo-expect-signature` (`sig, keyid="…", alg="…"`). */
function expectedKeyId(header: string | undefined): string | undefined {
  return header === undefined ? undefined : /keyid="([^"]*)"/u.exec(header)?.[1];
}

export async function serveManifest(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  config: Config,
): Promise<Response> {
  const parsed = ManifestRequestHeaders.safeParse(manifestRequestHeaders(request.headers));
  if (!parsed.success) {
    return problem(400, 'badHeaders', z.prettifyError(parsed.error), { ...PROTOCOL_HEADERS });
  }
  const headers = parsed.data;
  const platform = headers['expo-platform'];
  const runtime = headers['expo-runtime-version'];
  const current = headers['expo-current-update-id'];
  const embedded = headers['expo-embedded-update-id'];

  const clientId = headers['eas-client-id'];
  if (clientId !== undefined) {
    ctx.waitUntil(
      recordClient(
        env.DB,
        {
          clientId,
          platform,
          runtimeVersion: runtime,
          currentUpdateId: current,
          embeddedUpdateId: embedded,
          recentFailedUpdateIds: headers['expo-recent-failed-update-ids'] ?? [],
        },
        new Date(),
      ).catch((error: unknown) => {
        console.error('updates: logging the phone failed', error);
      }),
    );
  }
  const expected = expectedKeyId(headers['expo-expect-signature']);
  if (expected !== undefined && expected !== config.keyId) {
    // A build for another environment's certificate: it will refuse what we send. Worth a log line, not an error.
    console.warn(`updates: a ${platform} phone expects keyid ${expected}, this server signs with ${config.keyId}`);
  }

  const pointer = await readRecord(env.UPDATES, keys.pointer(platform, runtime), Pointer);
  if (pointer === undefined) return noUpdate();

  switch (pointer.kind) {
    case 'update': {
      if (pointer.updateId === current) return noUpdate();
      const record = await readRecord(env.UPDATES, keys.update(platform, runtime, pointer.updateId), UpdateRecord);
      if (record === undefined) {
        // The admin API refuses such a pointer, so this is a hand edit or a deleted record.
        console.error(`updates: ${keys.pointer(platform, runtime)} names a missing update ${pointer.updateId}`);
        return problem(500, 'missingUpdate', undefined, { ...PROTOCOL_HEADERS });
      }
      return multipartResponse([
        {
          name: 'manifest',
          contentType: 'application/json; charset=utf-8',
          signature: record.signature,
          body: record.manifest,
        },
        { name: 'extensions', contentType: 'application/json', body: EXTENSIONS },
      ]);
    }
    case 'rollBackToEmbedded': {
      // Already on its embedded update: nothing to roll back.
      if (current !== undefined && current === embedded) return noUpdate();
      return multipartResponse([
        {
          name: 'directive',
          contentType: 'application/json; charset=utf-8',
          signature: pointer.signature,
          body: pointer.directive,
        },
      ]);
    }
  }
}

const IMMUTABLE = 'public, max-age=31536000, immutable';
/** A full asset's response depends on whether a patch was asked for, and against what. */
const ASSET_VARY = 'A-IM, Expo-Current-Update-ID';

/** Whether an `A-IM` header (a list of instance manipulations, maybe with parameters) offers `bsdiff`. */
export function acceptsBsdiff(header: string | null): boolean {
  if (header === null) return false;
  return header.split(',').some((item) => item.split(';')[0]?.trim().toLowerCase() === 'bsdiff');
}

/**
 * The stored patch from the phone's running launch asset to `hash`, if the phone asked for one (`A-IM: bsdiff`), says
 * what it runs (`Expo-Current-Update-ID`, an update or embedded id with a `launch/` index), and we have that patch.
 * Patches are an optimisation: any failure here means the full asset.
 */
async function findPatch(
  request: Request,
  bucket: R2Bucket,
  hash: AssetHash,
): Promise<{ readonly patch: R2ObjectBody; readonly baseUpdateId: string } | undefined> {
  if (!acceptsBsdiff(request.headers.get('a-im'))) return undefined;
  const current = ManifestRequestHeaders.shape['expo-current-update-id'].safeParse(
    request.headers.get('expo-current-update-id') ?? undefined,
  );
  if (!current.success || current.data === undefined) return undefined;
  try {
    const index = await readRecord(bucket, keys.launch(current.data), LaunchIndex);
    if (index === undefined || index.launchAssetHash === hash) return undefined;
    const patch = await bucket.get(keys.patch(index.launchAssetHash, hash));
    return patch === null ? undefined : { patch, baseUpdateId: current.data };
  } catch (error) {
    console.error('updates: looking for a patch failed; serving the full asset', error);
    return undefined;
  }
}

function assetHeaders(object: R2Object): Headers {
  return new Headers({
    'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream',
    etag: object.httpEtag,
    'cache-control': IMMUTABLE,
    vary: ASSET_VARY,
  });
}

/**
 * `GET` / `HEAD /assets/:hash`. A `226 IM Used` with the bsdiff patch when there is one: the client checks `im:
 * bsdiff` (or the 226) and that `expo-base-update-id` equals the update it runs, applies the patch, checks the
 * result's hash, and falls back to a full download by itself if anything is off. Otherwise the full, immutable asset.
 * `HEAD` (the release scripts' "is it uploaded?") never answers with a patch.
 */
export async function serveAsset(request: Request, bucket: R2Bucket, hash: AssetHash): Promise<Response> {
  const head = request.method === 'HEAD';
  const found = head ? undefined : await findPatch(request, bucket, hash);
  if (found !== undefined) {
    return new Response(found.patch.body, {
      status: 226,
      headers: {
        'content-type': 'application/octet-stream',
        im: 'bsdiff',
        'expo-base-update-id': found.baseUpdateId,
        'cache-control': 'private, no-store',
        vary: ASSET_VARY,
      },
    });
  }

  const key = keys.asset(hash);
  if (head) {
    const object = await bucket.head(key);
    if (object === null) return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
    // A GET's length comes from the R2 stream; a HEAD has no body to take it from.
    const headers = assetHeaders(object);
    headers.set('content-length', String(object.size));
    return new Response(null, { status: 200, headers });
  }
  const object = await bucket.get(key);
  if (object === null) return problem(404, 'notFound', `No asset ${hash}.`);
  return new Response(object.body, { status: 200, headers: assetHeaders(object) });
}
