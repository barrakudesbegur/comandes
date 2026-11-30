import {
  createIdFactory,
  type IdFactory,
  newToken,
  type RandomBytes,
  type Token,
  type TokenKind,
} from '@comandes/domain';

/**
 * Randomness, ids, opaque tokens and their hashes. Everything here is WebCrypto, cheap enough for Workers Free's
 * 10 ms of CPU: no slow password hashing (see docs/plan.md › Decisions log on PINs).
 */

export const randomBytes: RandomBytes = (length) => crypto.getRandomValues(new Uint8Array(length));

/** Monotonic ULID ids (`ord_…`). One factory per isolate keeps ids made in the same millisecond in order. */
export const newId: IdFactory = createIdFactory({ now: () => Date.now(), randomBytes });

export function token<K extends TokenKind>(kind: K): Token<K> {
  return newToken(kind, randomBytes);
}

const encoder = new TextEncoder();

function base64url(bytes: ArrayBuffer): string {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

const hmacKeys = new Map<string, Promise<CryptoKey>>();

function hmacKey(secret: string): Promise<CryptoKey> {
  let key = hmacKeys.get(secret);
  if (key === undefined) {
    key = crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    hmacKeys.set(secret, key);
  }
  return key;
}

export async function hmacSha256(secret: string, message: string): Promise<string> {
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(message));
  return base64url(signature);
}

/**
 * How every opaque token is stored: HMAC-SHA256 keyed with SESSION_PEPPER, base64url. A copy of D1 alone can't
 * confirm a token, and lookups stay a plain equality on an indexed column.
 */
export function hashToken(pepper: string, value: string): Promise<string> {
  return hmacSha256(pepper, `token:${value}`);
}

/** A PIN's hash: HMAC-SHA256(PIN_PEPPER, memberId:PIN). Salted by the member id; see the decisions log. */
export function hashPin(pepper: string, memberId: string, pin: string): Promise<string> {
  return hmacSha256(pepper, `pin:${memberId}:${pin}`);
}

/** Compares two strings in constant time (for hashes computed here). */
export function constantTimeEqual(a: string, b: string): boolean {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  if (left.byteLength !== right.byteLength) return false;
  return crypto.subtle.timingSafeEqual(left, right);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** A stable JSON string for hashing a request body: object keys sorted, `undefined` dropped. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, inner]) => inner !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, inner]) => [key, sortKeys(inner)]),
  );
}
