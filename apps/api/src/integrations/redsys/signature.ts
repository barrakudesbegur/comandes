import { createCipheriv } from 'node:crypto';

import { constantTimeEqual } from '../../auth/crypto.ts';
import type { RedsysConfig, RedsysSignatureVersion } from '../../env.ts';

/**
 * Redsys's signatures (ADR 0017), all keyed per order from the terminal's one key:
 *
 * - `HMAC_SHA512_V2`, Redsys's current version (pagosonline.redsys.es › Firmar una operación; redirection manual v4.2
 *   §6.1): AES-128-CBC of `Ds_Order` with the key's first 16 characters as text, a zero IV and PKCS#7 padding; the
 *   derived key is the Base64 *text* of that (as Redsys's own PHP library uses it); HMAC-SHA512 of the
 *   `Ds_MerchantParameters` string; Base64URL without padding. WebCrypto does all of it.
 * - `HMAC_SHA256_V1` (REST manual v4.0.1, annex 2): 3DES-CBC of `Ds_Order`, NUL-padded to 8 bytes, with the key
 *   Base64-decoded and a zero IV; HMAC-SHA256 of the parameters keyed with those bytes; Base64 (requests) or
 *   URL-safe Base64 with `=` kept (notifications). WebCrypto has no 3DES; workerd's `node:crypto` does
 *   (`nodejs_compat`), checked against Node's OpenSSL and Redsys's published example.
 * - The query service (Consulta SOAP) signs the whole `<Version Ds_Version="0.0">…</Version>` element with V1's key,
 *   HMAC-SHA256, Base64.
 *
 * test/redsys.test.ts reproduces Redsys's published examples for each.
 */

const encoder = new TextEncoder();

/** The versions we read: what we send, and `HMAC_SHA512_V1` (V2 with `=` kept), which Redsys may answer with. */
export type ReadableVersion = RedsysSignatureVersion | 'HMAC_SHA512_V1';

export function isReadableVersion(value: string): value is ReadableVersion {
  return value === 'HMAC_SHA512_V2' || value === 'HMAC_SHA512_V1' || value === 'HMAC_SHA256_V1';
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Base64 in either alphabet, padded or not, to bytes; `undefined` if it isn't Base64. */
export function fromBase64(value: string): Uint8Array | undefined {
  const standard = value.trim().replaceAll('-', '+').replaceAll('_', '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(standard)) return undefined;
  const padded = standard.padEnd(standard.length + ((4 - (standard.length % 4)) % 4), '=');
  try {
    const binary = atob(padded);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/** Base64URL without padding: how V2 sends parameters and signatures. */
export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

/** A signature in one form, for comparing: Base64URL without padding. */
function normalise(signature: string): string {
  return signature.trim().replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

async function hmac(hash: 'SHA-256' | 'SHA-512', key: Uint8Array, data: string): Promise<Uint8Array> {
  const imported = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', imported, encoder.encode(data)));
}

/**
 * The terminal's key for a version: V1 and the query sign with the 3DES key («SHA-256» in Canales), V2 with the
 * SHA-512 one (the same key on a test terminal).
 */
export function keyFor(redsys: Pick<RedsysConfig, 'secretKey' | 'sha512Key'>, version: ReadableVersion): string {
  return version === 'HMAC_SHA256_V1' ? redsys.secretKey : redsys.sha512Key;
}

/**
 * V2's key for one order: the Base64 text of AES-128-CBC(order), keyed with the key's first 16 characters (fewer are
 * padded with `0`s on the right), as Redsys's «Firmar una operación» says.
 */
export async function orderKeyV2(secretKey: string, order: string): Promise<string> {
  const aesKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secretKey.slice(0, 16).padEnd(16, '0')),
    'AES-CBC',
    false,
    ['encrypt'],
  );
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-CBC', iv: new Uint8Array(16) },
    aesKey,
    encoder.encode(order),
  );
  return toBase64(new Uint8Array(encrypted));
}

/** V1's key for one order: 3DES-CBC(order), NUL-padded to a multiple of 8, with the Base64-decoded key. */
export function orderKeyV1(secretKey: string, order: string): Uint8Array {
  const key = fromBase64(secretKey);
  if (key?.length !== 24) throw new RangeError('A Redsys key decodes to 24 bytes');
  const data = encoder.encode(order);
  const padded = new Uint8Array(Math.ceil(data.length / 8) * 8);
  padded.set(data);
  const cipher = createCipheriv('des-ede3-cbc', key, new Uint8Array(8));
  cipher.setAutoPadding(false);
  const head = cipher.update(padded);
  const tail = cipher.final();
  const derived = new Uint8Array(head.length + tail.length);
  derived.set(head);
  derived.set(tail, head.length);
  return derived;
}

/** The signature of a parameters string (as sent, or as received), in the form `version` sends it. */
export async function sign(
  version: ReadableVersion,
  secretKey: string,
  order: string,
  merchantParameters: string,
): Promise<string> {
  if (version === 'HMAC_SHA256_V1') {
    return toBase64(await hmac('SHA-256', orderKeyV1(secretKey, order), merchantParameters));
  }
  const mac = await hmac('SHA-512', encoder.encode(await orderKeyV2(secretKey, order)), merchantParameters);
  return version === 'HMAC_SHA512_V2' ? toBase64Url(mac) : toBase64(mac).replaceAll('+', '-').replaceAll('/', '_');
}

/** Whether two signatures are the same, in constant time, whatever Base64 form each came in. */
export function sameSignature(ours: string, given: string): boolean {
  return constantTimeEqual(normalise(ours), normalise(given));
}

/** Whether `given` signs these parameters for this order, in constant time, whatever Base64 form it came in. */
export async function verify(
  version: ReadableVersion,
  secretKey: string,
  order: string,
  merchantParameters: string,
  given: string,
): Promise<boolean> {
  return sameSignature(await sign(version, secretKey, order, merchantParameters), given);
}

/** The query service's signature of its `<Version …>…</Version>` element. */
export async function signSoap(secretKey: string, order: string, versionElement: string): Promise<string> {
  return toBase64(await hmac('SHA-256', orderKeyV1(secretKey, order), versionElement));
}

// Parameters -------------------------------------------------------------------------------------------------------

/** `Ds_MerchantParameters` for a request: minified JSON, Base64URL without padding (V2) or Base64 (V1). */
/** A request's parameters: strings, and objects of strings (`DS_MERCHANT_EMV3DS`). */
export type RedsysParameters = Readonly<Record<string, string | Readonly<Record<string, string>>>>;

export function encodeParameters(version: RedsysSignatureVersion, parameters: RedsysParameters): string {
  const bytes = encoder.encode(JSON.stringify(parameters));
  return version === 'HMAC_SHA512_V2' ? toBase64Url(bytes) : toBase64(bytes);
}

/**
 * Redsys's parameters, from `Ds_MerchantParameters` in either Base64 alphabet: keys in lower case (Redsys sends
 * `Ds_Order` or `DS_ORDER`), string values URL-decoded (`Ds_Date` comes as `10%2F12%2F2019`). Fields it adds later
 * (`Ds_Control_…`) come along and are ignored by whoever reads it; an object (`Ds_EMV3DS`) comes as its JSON.
 * `undefined` when it isn't Base64 JSON of an object.
 */
export function decodeParameters(merchantParameters: string): Record<string, string> | undefined {
  const bytes = fromBase64(merchantParameters);
  if (bytes === undefined) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return undefined;
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(json)) {
    if (typeof value === 'string') fields[key.toLowerCase()] = urlDecoded(value);
    else if (typeof value === 'number') fields[key.toLowerCase()] = String(value);
    // An object (`Ds_EMV3DS`) as its JSON, for whoever reads it.
    else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      fields[key.toLowerCase()] = JSON.stringify(value);
    }
  }
  return fields;
}

function urlDecoded(value: string): string {
  if (!value.includes('%')) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
