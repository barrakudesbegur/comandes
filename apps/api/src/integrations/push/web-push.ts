import { importJWK, SignJWT } from 'jose';
import { z } from 'zod';

import type { WebPushConfig } from '../../env.ts';
import type { WebPushPayload } from './planner.ts';

/**
 * Web Push for the customer app: the payload encrypted with RFC 8291 (`aes128gcm`, the only encoding Apple's push
 * service takes, and the standard one everywhere), and the sender identified with VAPID (RFC 8292: an ES256 JWT for
 * the push service's origin, plus comandes' public key). WebCrypto and jose only.
 *
 * `@pushforge/builder` was the plan (docs/spec/README.md › Stack), but its 2.0.5 encrypts with the older `aesgcm`
 * draft, which Safari's push service refuses (docs/plan.md › Decisions log). The VAPID secrets keep its format: the
 * private key is a JWK JSON string, the public key base64url.
 *
 * The payload is what the customer app's service worker shows: `{ title, body, url, tag }`, with the order id as
 * `tag` and as the push `Topic`, so a newer notice about the same order replaces the older one.
 */

export interface StoredSubscription {
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
}

export type WebPushResult = 'sent' | 'gone' | 'failed';

/** A notice is worth showing for an hour; after that the customer has the stream. */
const TTL_SECONDS = 3600;
const TIMEOUT_MS = 10_000;
/** The record size announced in the header. One record holds the whole payload. */
const RECORD_SIZE = 4096;
const VAPID_LIFETIME_SECONDS = 12 * 60 * 60;

const encoder = new TextEncoder();

export function base64urlDecode(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function base64urlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function concat(...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function hmac(key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, data));
}

/** HKDF-Expand for one block (every length here is at most 32). */
async function expand(
  prk: Uint8Array<ArrayBuffer>,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> {
  return (await hmac(prk, concat(info, new Uint8Array([1])))).slice(0, length);
}

async function rawKey(key: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  const exported = await crypto.subtle.exportKey('raw', key);
  if (!(exported instanceof ArrayBuffer)) throw new Error('A raw key export gave a JWK');
  return new Uint8Array(exported);
}

async function ecdhKeyPair(): Promise<CryptoKeyPair> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  if (!('privateKey' in pair)) throw new Error('ECDH key generation gave a single key');
  return pair;
}

export interface EncryptionKeys {
  /** The application server's one-time ECDH key pair. */
  readonly localKeys?: CryptoKeyPair;
  readonly salt?: Uint8Array<ArrayBuffer>;
}

/**
 * RFC 8291 § 3 and RFC 8188: one `aes128gcm` record with the header `salt ‖ rs ‖ idlen ‖ keyid`. The one-time key
 * pair and the salt are fresh for every message; the tests pass the RFC's own to check the output byte for byte.
 */
export async function encryptPayload(
  subscription: StoredSubscription,
  plaintext: Uint8Array,
  keys: EncryptionKeys = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = base64urlDecode(subscription.keys.p256dh);
  const authSecret = base64urlDecode(subscription.keys.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('A push subscription’s p256dh is not a P-256 key');
  if (authSecret.length !== 16) throw new Error('A push subscription’s auth secret is not 16 bytes');
  const local = keys.localKeys ?? (await ecdhKeyPair());
  const asPublic = await rawKey(local.publicKey);
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  // A variable, not a literal: workerd's types spell ECDH's `public` as `$public`, but the runtime reads `public`.
  const ecdh = { name: 'ECDH', public: uaKey };
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits(ecdh, local.privateKey, 256));
  const prkKey = await hmac(authSecret, ecdhSecret);
  const keyInfo = concat(encoder.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await expand(prkKey, keyInfo, 32);
  const salt = keys.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = await expand(prk, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await expand(prk, encoder.encode('Content-Encoding: nonce\0'), 12);
  if (plaintext.length + 1 + 16 > RECORD_SIZE) throw new Error('A push payload is too big for one record');
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  // The padding delimiter 0x02 marks the last (and only) record.
  const record = concat(plaintext, new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, record));
  const header = new Uint8Array(16 + 4 + 1);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  return concat(header, asPublic, ciphertext);
}

const PrivateJwk = z.object({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: z.string().min(1),
  y: z.string().min(1),
  d: z.string().min(1),
});

/** `Authorization: vapid t=<JWT>, k=<public key>` for the push service at `endpoint` (RFC 8292). */
export async function vapidAuthorization(config: WebPushConfig, endpoint: string, nowSeconds: number): Promise<string> {
  const jwk = PrivateJwk.parse(JSON.parse(config.privateKey));
  const key = await importJWK(jwk, 'ES256');
  const jwt = await new SignJWT({})
    .setProtectedHeader({ typ: 'JWT', alg: 'ES256' })
    .setAudience(new URL(endpoint).origin)
    .setExpirationTime(nowSeconds + VAPID_LIFETIME_SECONDS)
    .setSubject(config.subject)
    .sign(key);
  return `vapid t=${jwt}, k=${config.publicKey}`;
}

/** A push `Topic` is at most 32 URL-safe base64 characters; order ids (30) fit. */
function topicOf(tag: string | undefined): string | undefined {
  return tag !== undefined && /^[A-Za-z0-9_-]{1,32}$/u.test(tag) ? tag : undefined;
}

/**
 * The browsers' push services: a subscription's endpoint must be one of them, or comandes would POST wherever a
 * customer pointed it (a blind request relay). Exact hosts, and suffixes for the services with many hosts.
 */
const PUSH_HOSTS: ReadonlySet<string> = new Set([
  'fcm.googleapis.com',
  'web.push.apple.com',
  'updates.push.services.mozilla.com',
]);
const PUSH_HOST_SUFFIXES = ['.push.apple.com', '.push.services.mozilla.com', '.notify.windows.com'] as const;

/** Whether an endpoint is a known push service. Locally (dev and tests), hosts under the reserved `.test` too. */
export function isPushServiceEndpoint(endpoint: string, environment: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return false;
  const host = url.hostname.toLowerCase();
  if (environment === 'local' && host.endsWith('.test')) return true;
  return PUSH_HOSTS.has(host) || PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

export async function sendWebPush(
  config: WebPushConfig,
  subscription: StoredSubscription,
  payload: WebPushPayload,
): Promise<WebPushResult> {
  try {
    const endpoint = new URL(subscription.endpoint);
    if (endpoint.protocol !== 'https:') return 'gone';
    const body = await encryptPayload(subscription, encoder.encode(JSON.stringify(payload)));
    const topic = topicOf(payload.tag);
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        authorization: await vapidAuthorization(config, subscription.endpoint, Math.floor(Date.now() / 1000)),
        'content-encoding': 'aes128gcm',
        'content-type': 'application/octet-stream',
        ttl: String(TTL_SECONDS),
        urgency: 'high',
        ...(topic === undefined ? {} : { topic }),
      },
      body,
      // A push service answers itself; a redirect would send the request somewhere else.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel();
    if (response.status === 404 || response.status === 410) return 'gone';
    if (response.ok) return 'sent';
    console.warn('Web Push refused', { status: response.status, host: endpoint.host });
    return 'failed';
  } catch (error) {
    console.error('Web Push failed', error);
    return 'failed';
  }
}
