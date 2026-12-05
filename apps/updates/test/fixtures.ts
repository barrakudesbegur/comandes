/**
 * Test fixtures: a signing key and self-signed certificate made here with WebCrypto (never the real keys), update
 * records built the way the release scripts build them, and a way to call the Worker as phones and scripts do.
 */
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';

import { base64, sha256Base64url } from '../src/http.ts';
import worker from '../src/index.ts';
import type { AssetHash, EmbeddedRecord, Platform, UpdateRecord } from '../src/records.ts';

export const ORIGIN = 'https://updates.test';
export const KEY_ID = 'test-2026';
export const PUBLISH_TOKEN = 'test-publish-token-0123456789abcdef0123456789';

// --- DER, just enough to write a certificate ---

function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

function derLength(length: number): number[] {
  if (length < 0x80) return [length];
  const bytes: number[] = [];
  for (let rest = length; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest % 256);
  return [0x80 | bytes.length, ...bytes];
}

function tlv(tag: number, ...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const content = concat(parts);
  return concat([Uint8Array.of(tag, ...derLength(content.length)), content]);
}

export const ascii = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(new TextEncoder().encode(text));
const SHA256_WITH_RSA = tlv(
  0x30,
  Uint8Array.of(0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b),
  tlv(0x05),
);
const COMMON_NAME = Uint8Array.of(0x06, 0x03, 0x55, 0x04, 0x03);

function pem(label: string, der: Uint8Array): string {
  const lines = base64(der).match(/.{1,64}/gu) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const;

export interface Signer {
  readonly certificate: string;
  readonly keyId: string;
  /** The key itself, to check signatures without the Worker's certificate parsing. */
  readonly publicKey: CryptoKey;
  /** `sig="…", keyid="…"` over the text's UTF-8 bytes, as the release scripts write it. */
  sign: (text: string) => Promise<string>;
}

/**
 * A fresh RSA-2048 key and a self-signed X.509 certificate for it, shaped like the ones `expo-updates
 * codesigning:generate` writes (`version` omitted with `{ v1: true }`, to cover that form too).
 */
export async function makeSigner(keyId = KEY_ID, options: { v1?: boolean } = {}): Promise<Signer> {
  const keys = await crypto.subtle.generateKey(
    { ...RSA, modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1) },
    true,
    ['sign', 'verify'],
  );
  if (!('privateKey' in keys)) throw new Error('RSA keys come as a pair.');
  const exported = await crypto.subtle.exportKey('spki', keys.publicKey);
  if (!(exported instanceof ArrayBuffer)) throw new Error('spki exports as bytes.');
  const spki = new Uint8Array(exported);
  const name = tlv(0x30, tlv(0x31, tlv(0x30, COMMON_NAME, tlv(0x0c, ascii('comandes test')))));
  const validity = tlv(0x30, tlv(0x17, ascii('261201000000Z')), tlv(0x17, ascii('361201000000Z')));
  const version = options.v1 === true ? [] : [tlv(0xa0, tlv(0x02, Uint8Array.of(2)))];
  const tbs = tlv(0x30, ...version, tlv(0x02, Uint8Array.of(1)), SHA256_WITH_RSA, name, validity, name, spki);
  const signature = new Uint8Array(await crypto.subtle.sign(RSA.name, keys.privateKey, tbs));
  const certificate = tlv(0x30, tbs, SHA256_WITH_RSA, tlv(0x03, Uint8Array.of(0), signature));
  return {
    certificate: pem('CERTIFICATE', certificate),
    keyId,
    publicKey: keys.publicKey,
    sign: async (text) => {
      const sig = new Uint8Array(await crypto.subtle.sign(RSA.name, keys.privateKey, ascii(text)));
      return `sig="${base64(sig)}", keyid="${keyId}"`;
    },
  };
}

/** The Worker's own certificate in these tests. */
export const signer = await makeSigner();

// --- Calling the Worker ---

export interface CallOptions extends RequestInit {
  /** Admin calls send the publish token unless this is `null` (or another token). */
  readonly token?: string | null;
}

/**
 * Calls the Worker the way phones and scripts do, with the tests' certificate, and waits for its background work
 * (the D1 log) before returning.
 */
export async function call(path: string, options: CallOptions = {}): Promise<Response> {
  const { token, ...init } = options;
  const headers = new Headers(init.headers);
  if (path.startsWith('/admin/') && token !== null && !headers.has('authorization')) {
    headers.set('authorization', `Bearer ${token ?? PUBLISH_TOKEN}`);
  }
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`${ORIGIN}${path}`, { ...init, headers }),
    { ...env, SIGNING_CERTIFICATE: signer.certificate },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

export function putJson(path: string, value: unknown, options: CallOptions = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  headers.set('content-type', 'application/json');
  return call(path, { ...options, method: 'PUT', headers, body: JSON.stringify(value) });
}

/** A JSON error's code. */
export async function errorCode(response: Response): Promise<unknown> {
  const body: unknown = await response.json();
  return typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
}

// --- Publishing, as the release scripts do ---

export interface Asset {
  readonly hash: AssetHash;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly contentType: string;
}

let counter = 0;
/** Unique names, so tests never share a runtime, an id or an asset. */
export function unique(prefix: string): string {
  counter += 1;
  return `${prefix}-${String(counter)}-${crypto.randomUUID().slice(0, 8)}`;
}

export async function makeAsset(content = unique('asset'), contentType = 'application/javascript'): Promise<Asset> {
  const bytes = ascii(content);
  return { hash: await sha256Base64url(bytes), bytes, contentType };
}

export async function uploadAsset(asset: Asset): Promise<Response> {
  return call(`/admin/assets/${asset.hash}`, {
    method: 'PUT',
    headers: { 'content-type': asset.contentType },
    body: asset.bytes,
  });
}

export interface ManifestOptions {
  readonly id?: string;
  readonly runtimeVersion?: string;
  readonly createdAt?: string;
  /** Reuse these assets instead of making new ones. */
  readonly launch?: Asset;
  readonly image?: Asset;
  /** Change the manifest object before it's serialised and signed. */
  readonly edit?: (manifest: ManifestShape) => void;
}

/** A manifest as the release scripts build it, loosely typed so tests can break it. */
export interface ManifestShape {
  id: string;
  createdAt: string;
  runtimeVersion: string;
  launchAsset: unknown;
  assets: unknown[];
  metadata: unknown;
  extra: unknown;
}

/** An update for `platform`/`runtime` with a launch asset and one image, signed by `by`. */
export async function makeUpdate(
  platform: Platform,
  runtime: string,
  by: Signer = signer,
  options: ManifestOptions = {},
): Promise<{ readonly record: UpdateRecord; readonly launch: Asset; readonly image: Asset }> {
  const launch = options.launch ?? (await makeAsset(unique('bundle')));
  const image = options.image ?? (await makeAsset(unique('png'), 'image/png'));
  const id = options.id ?? crypto.randomUUID();
  const createdAt = options.createdAt ?? new Date().toISOString();
  const manifestObject: ManifestShape = {
    id,
    createdAt,
    runtimeVersion: options.runtimeVersion ?? runtime,
    launchAsset: {
      hash: launch.hash,
      key: launch.hash,
      contentType: 'application/javascript',
      fileExtension: '.bundle',
      url: `${ORIGIN}/assets/${launch.hash}`,
    },
    assets: [
      {
        hash: image.hash,
        key: image.hash,
        contentType: 'image/png',
        fileExtension: '.png',
        url: `${ORIGIN}/assets/${image.hash}`,
      },
    ],
    metadata: {},
    extra: { expoClient: { name: 'comandes', slug: 'comandes' } },
  };
  options.edit?.(manifestObject);
  const manifest = JSON.stringify(manifestObject);
  const record: UpdateRecord = {
    id,
    platform,
    runtimeVersion: runtime,
    createdAt,
    manifest,
    signature: await by.sign(manifest),
    launchAssetHash: launch.hash,
    assetHashes: [launch.hash, image.hash],
    message: 'test update',
  };
  return { record, launch, image };
}

/** Uploads the update's assets and stores its record. */
export async function publish(update: Awaited<ReturnType<typeof makeUpdate>>): Promise<Response> {
  await uploadAsset(update.launch);
  await uploadAsset(update.image);
  const { record } = update;
  return putJson(`/admin/updates/${record.platform}/${record.runtimeVersion}/${record.id}`, record);
}

export function pointTo(platform: Platform, runtime: string, updateId: string): Promise<Response> {
  return putJson(`/admin/pointers/${platform}/${runtime}`, { kind: 'update', updateId });
}

export async function recordEmbedded(
  platform: Platform,
  runtime: string,
  launch: Asset,
  id: string = crypto.randomUUID(),
): Promise<{ readonly response: Response; readonly record: EmbeddedRecord }> {
  await uploadAsset(launch);
  const record: EmbeddedRecord = {
    id,
    platform,
    runtimeVersion: runtime,
    launchAssetHash: launch.hash,
    buildNumber: 1_000_000,
    recordedAt: new Date().toISOString(),
  };
  const response = await putJson(`/admin/embedded/${platform}/${runtime}/${id}`, record);
  return { response, record };
}

/** The headers a phone sends with its manifest request (FileDownloader.swift / .kt). */
export function phoneHeaders(platform: Platform, runtime: string, extra: Record<string, string> = {}): HeadersInit {
  return {
    accept: 'multipart/mixed,application/expo+json,application/json',
    'expo-protocol-version': '1',
    'expo-api-version': '1',
    'expo-platform': platform,
    'expo-runtime-version': runtime,
    'expo-updates-environment': 'BARE',
    'expo-json-error': 'true',
    'expo-expect-signature': `sig, keyid="${KEY_ID}", alg="rsa-v1_5-sha256"`,
    ...extra,
  };
}

// --- Reading a multipart response back, the way iOS's reader does ---

export interface ParsedPart {
  readonly headers: Readonly<Record<string, string>>;
  /** The part's exact bytes. */
  readonly body: Uint8Array;
}

function indexOf(haystack: Uint8Array, needle: Uint8Array, from: number): number {
  outer: for (let i = from; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/**
 * Splits a multipart body on its boundary with the delimiters UpdatesMultipartStreamReader looks for: `--b` CRLF
 * first, CRLF `--b` CRLF between parts, CRLF `--b--` CRLF at the end (it must be there). Header names are kept as sent.
 */
export function parseMultipart(contentType: string | null, body: Uint8Array): ParsedPart[] {
  const boundary = /^multipart\/mixed; boundary=([^;\s]+)$/u.exec(contentType ?? '')?.[1];
  if (boundary === undefined) throw new Error(`Not multipart/mixed: ${contentType ?? 'none'}`);
  const first = ascii(`--${boundary}\r\n`);
  const next = ascii(`\r\n--${boundary}\r\n`);
  const close = ascii(`\r\n--${boundary}--\r\n`);
  if (indexOf(body, first, 0) !== 0) throw new Error('The body must start with the first delimiter.');
  const closeAt = indexOf(body, close, 0);
  if (closeAt === -1 || closeAt + close.length !== body.length) {
    throw new Error('The body must end with CRLF --b-- CRLF.');
  }

  const chunks: Uint8Array[] = [];
  let start = first.length;
  for (;;) {
    const at = indexOf(body, next, start);
    if (at === -1 || at > closeAt) {
      chunks.push(body.subarray(start, closeAt));
      break;
    }
    chunks.push(body.subarray(start, at));
    start = at + next.length;
  }
  return chunks.map((chunk) => {
    const split = indexOf(chunk, ascii('\r\n\r\n'), 0);
    if (split === -1) throw new Error('A part without headers.');
    const headerText = new TextDecoder().decode(chunk.subarray(0, split));
    const headers: Record<string, string> = {};
    for (const line of headerText.split('\r\n')) {
      const colon = line.indexOf(':');
      headers[line.slice(0, colon)] = line.slice(colon + 1).trim();
    }
    return { headers, body: chunk.subarray(split + 4) };
  });
}

/** The name in a part's `content-disposition: form-data; name="…"`. */
export function partName(part: ParsedPart): string | undefined {
  return /^form-data; name="([^"]+)"$/u.exec(part.headers['content-disposition'] ?? '')?.[1];
}

/** Verifies an `expo-signature` over `bytes` with the signer's key, as the phone does with its certificate. */
export async function verifies(by: Signer, signatureHeader: string, bytes: Uint8Array<ArrayBuffer>): Promise<boolean> {
  const sig = /^sig="([^"]+)", keyid="([^"]+)"$/u.exec(signatureHeader);
  if (sig?.[1] === undefined || sig[2] !== by.keyId) return false;
  const signature = Uint8Array.from(atob(sig[1]), (char) => char.charCodeAt(0));
  return crypto.subtle.verify(RSA.name, by.publicKey, signature, bytes);
}
