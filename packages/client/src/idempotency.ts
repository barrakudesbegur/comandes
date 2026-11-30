/**
 * `Idempotency-Key` and `If-Match`.
 *
 * Every POST, PUT, PATCH and DELETE gets an `Idempotency-Key` (draft-ietf-httpapi-idempotency-key-header). The client
 * makes one per call and sends the same one on each of that call's retries, so the server does the change once and
 * replays its answer. A mutation that's queued to ride out a drop (ADR 0007) must keep its key with it: make one with
 * `newIdempotencyKey()` when the member taps, store it with the mutation, and pass it as `idempotencyKey` each time
 * it's sent, even after the app restarts.
 */

const KEY_PATTERN = /^[\w.~:-]{16,128}$/u;

/** The platform's WebCrypto. Absent in bare React Native, though the DOM types say it's always there. */
function platformCrypto(): Crypto | undefined {
  return globalThis.crypto;
}

/** A fresh key: a random UUID. */
export function newIdempotencyKey(): string {
  const crypto = platformCrypto();
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
  if (typeof crypto?.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    // RFC 9562 version 4: the version nibble, then the variant bits.
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  throw new Error(
    'No crypto.getRandomValues here. In React Native, import "react-native-get-random-values" first, or pass ' +
      '`idempotencyKey` to createComandesClient.',
  );
}

/** The header value: a Structured Field String, so quoted. */
export function idempotencyKeyHeader(key: string): string {
  if (!KEY_PATTERN.test(key)) {
    throw new TypeError('An Idempotency-Key is 16 to 128 letters, digits or `_.~:-` (a UUID is fine).');
  }
  return `"${key}"`;
}

/** A version, or anything that has one (an order, the venue map). */
export type VersionLike = number | { readonly version: number };

/** The `If-Match` value for a version: `ifMatch(order)` → `"3"`. */
export function ifMatch(version: VersionLike): string {
  const value = typeof version === 'number' ? version : version.version;
  if (!Number.isInteger(value) || value < 1) throw new TypeError(`Not a version: ${String(value)}`);
  return `"${String(value)}"`;
}
