/**
 * Google Play: the Android Publisher API with the service account (docs/ops/mobile.md › 7), as EAS Submit did it:
 * an edit, the bundle, R8's mapping, the track's release, then the commit. A failed edit is deleted, so nothing
 * half-done stays in the Console.
 */
import { createPrivateKey, sign } from 'node:crypto';

import { z } from 'zod';

import { ReleaseError } from './config.ts';
import { describeError, log, warn } from './proc.ts';
import type { ServiceAccount } from './secrets.ts';
import type { Fetch } from './worker.ts';

const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const UPLOAD = 'https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications';

function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** The service account's signed assertion (RS256), traded for an access token (RFC 7523). */
export function serviceAccountAssertion(account: ServiceAccount, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000);
  const head = base64UrlJson({ alg: 'RS256', typ: 'JWT', kid: account.private_key_id });
  const body = base64UrlJson({ iss: account.client_email, scope: SCOPE, aud: account.token_uri, iat, exp: iat + 3600 });
  const signature = sign('sha256', Buffer.from(`${head}.${body}`), createPrivateKey(account.private_key));
  return `${head}.${body}.${signature.toString('base64url')}`;
}

const TokenResponse = z.object({ access_token: z.string().min(1) });

export async function playAccessToken(account: ServiceAccount, fetchImpl: Fetch = fetch): Promise<string> {
  const response = await fetchImpl(account.token_uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: serviceAccountAssertion(account, new Date()),
    }).toString(),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    throw new ReleaseError(
      `Google refused the service account's token (${String(response.status)}): ${(await response.text()).slice(0, 500)}`,
    );
  }
  return TokenResponse.parse(await response.json()).access_token;
}

export type PlayTrack = 'internal' | 'production';

/** `edits.tracks.update`: the whole track becomes this one release, rolled out to everyone. */
export function trackRelease(track: PlayTrack, versionCode: number): unknown {
  return { track, releases: [{ versionCodes: [String(versionCode)], status: 'completed' }] };
}

export interface PlayUpload {
  readonly packageName: string;
  readonly track: PlayTrack;
  readonly versionCode: number;
  readonly aab: Uint8Array;
  readonly aabSha256Hex: string;
  readonly mapping: Uint8Array | undefined;
  /** Tests only: the mapping size limit (MAX_DEOBFUSCATION_BYTES). */
  readonly maxMappingBytes?: number;
}

const Edit = z.object({ id: z.string().min(1) });
const Bundle = z.object({ versionCode: z.number().int(), sha256: z.string().optional() });

export class PlayClient {
  readonly #token: string;
  readonly #fetch: Fetch;

  constructor(token: string, fetchImpl: Fetch = fetch) {
    this.#token = token;
    this.#fetch = fetchImpl;
  }

  async call(
    method: string,
    url: string,
    body?: { readonly json: unknown } | { readonly bytes: Uint8Array },
  ): Promise<unknown> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.#token}` };
    let payload: string | Uint8Array<ArrayBuffer> | undefined;
    if (body !== undefined && 'json' in body) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body.json);
    } else if (body !== undefined) {
      headers['content-type'] = 'application/octet-stream';
      // A copy on its own ArrayBuffer, as fetch's body types want.
      payload = new Uint8Array(body.bytes);
    }
    const response = await this.#fetch(url, {
      method,
      headers,
      ...(payload === undefined ? {} : { body: payload }),
      signal: AbortSignal.timeout(15 * 60_000),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new ReleaseError(
        `${method} ${url.replace(/\?.*$/u, '')}: Play answered ${String(response.status)}. ${text.slice(0, 2000)}`,
      );
    }
    return text === '' ? undefined : JSON.parse(text);
  }
}

export function insertEditUrl(packageName: string): string {
  return `${API}/${encodeURIComponent(packageName)}/edits`;
}

/** The requests of one edit, in order (also what the tests check). */
export function playUrls(packageName: string, editId: string, versionCode: number, track: PlayTrack) {
  const app = encodeURIComponent(packageName);
  return {
    bundle: `${UPLOAD}/${app}/edits/${editId}/bundles?uploadType=media`,
    mapping: `${UPLOAD}/${app}/edits/${editId}/apks/${String(versionCode)}/deobfuscationFiles/proguard?uploadType=media`,
    track: `${API}/${app}/edits/${editId}/tracks/${track}`,
    commit: `${API}/${app}/edits/${editId}:commit`,
    delete: `${API}/${app}/edits/${editId}`,
  } as const;
}

/**
 * The largest deobfuscation file the API takes: `mediaUpload.maxSize` of `edits.deobfuscationfiles.upload` in Google's
 * discovery document (2,097,152,000 bytes, read 5 Dec 2026). Play Console's help gives 800 MB for debug symbols, and
 * older docs said 300 MB; our R8 mapping was 187 MB. Neither documents a compressed ProGuard mapping (ReTrace reads
 * plain text), so it's sent as it is.
 */
export const MAX_DEOBFUSCATION_BYTES = 2_097_152_000;

/**
 * R8's mapping.txt, for readable crash reports. Never worth failing a release over: a file over the limit is skipped,
 * and a refused upload only warns (the edit goes on without it).
 */
async function uploadMapping(
  client: PlayClient,
  url: string,
  mapping: Uint8Array | undefined,
  maxBytes: number,
): Promise<void> {
  if (mapping === undefined) {
    warn('No mapping.txt (R8 off?): crash reports stay obfuscated.');
    return;
  }
  const size = `${(mapping.byteLength / 1024 / 1024).toFixed(0)} MB`;
  if (mapping.byteLength > maxBytes) {
    warn(`mapping.txt is ${size}, over the Play API's limit: not uploaded, crash reports stay obfuscated.`);
    return;
  }
  try {
    await client.call('POST', url, { bytes: mapping });
    log(`  mapping.txt uploaded (${size}).`);
  } catch (error) {
    warn(
      `mapping.txt (${size}) wasn't uploaded, so crash reports stay obfuscated; the release goes on. ${describeError(error)}`,
    );
  }
}

export async function uploadToPlay(client: PlayClient, upload: PlayUpload): Promise<void> {
  const { id: editId } = Edit.parse(await client.call('POST', insertEditUrl(upload.packageName), { json: {} }));
  const urls = playUrls(upload.packageName, editId, upload.versionCode, upload.track);
  try {
    const bundle = Bundle.parse(await client.call('POST', urls.bundle, { bytes: upload.aab }));
    if (bundle.versionCode !== upload.versionCode) {
      throw new ReleaseError(`Play read versionCode ${String(bundle.versionCode)}, not ${String(upload.versionCode)}.`);
    }
    if (bundle.sha256 !== undefined && bundle.sha256.toLowerCase() !== upload.aabSha256Hex) {
      throw new ReleaseError("Play's SHA-256 of the bundle isn't ours.");
    }
    log(`  bundle ${String(bundle.versionCode)} uploaded.`);
    await uploadMapping(client, urls.mapping, upload.mapping, upload.maxMappingBytes ?? MAX_DEOBFUSCATION_BYTES);
    await client.call('PUT', urls.track, { json: trackRelease(upload.track, upload.versionCode) });
    await client.call('POST', urls.commit);
    log(`  committed to the ${upload.track} track.`);
  } catch (error) {
    await client.call('DELETE', urls.delete).catch(() => undefined);
    throw error;
  }
}
