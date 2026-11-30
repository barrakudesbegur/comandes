/**
 * Customer proofs: how an API client's server (quina's cloud) tells which customer a phone is, without ever seeing the
 * phone's customer token (`ct_…`).
 *
 * The API returns `customerProof` with every issued customer (`POST …/customers`, an order's `customer`) and from
 * `GET …/customers/me`:
 *
 *   customerProof = base64url(HMAC-SHA256(proofKey, `${eventId}.${customerId}`)), with no `=` padding
 *
 * - `proofKey` is the API client's `cpr_…` key, used as it is: the UTF-8 bytes of the whole string, prefix included.
 *   The client whose `Comandes-Client` key made the request is the one whose proof key signs.
 * - The phone sends `customerId` and `customerProof` to its own server, which checks them with `verifyCustomerProof`
 *   and its proof key. A proof never expires and is only good for that event and that customer.
 *
 * WebCrypto only, so it runs in Workers, Node, Deno, Bun and browsers.
 */

const encoder = new TextEncoder();

/** A proof is 32 bytes of HMAC-SHA256: 43 base64url characters. */
export const CUSTOMER_PROOF_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

/** What a customer proof signs: `${eventId}.${customerId}`. */
export function customerProofMessage(eventId: string, customerId: string): string {
  return `${eventId}.${customerId}`;
}

function toBase64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function fromBase64url(value: string): Uint8Array<ArrayBuffer> | undefined {
  if (!CUSTOMER_PROOF_PATTERN.test(value)) return undefined;
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function hmacKey(proofKey: string, usage: 'sign' | 'verify') {
  return crypto.subtle.importKey('raw', encoder.encode(proofKey), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

/** The proof that `customerId` is a customer of `eventId`, signed with an API client's `cpr_…` proof key. */
export async function customerProof(proofKey: string, eventId: string, customerId: string): Promise<string> {
  const key = await hmacKey(proofKey, 'sign');
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(customerProofMessage(eventId, customerId)));
  return toBase64url(new Uint8Array(mac));
}

/**
 * Whether `proof` proves that `customerId` is a customer of `eventId` for this proof key. The comparison is
 * WebCrypto's HMAC verify, which takes the same time whatever the proof. Anything malformed is simply `false`.
 */
export async function verifyCustomerProof(
  proofKey: string,
  eventId: string,
  customerId: string,
  proof: string,
): Promise<boolean> {
  const signature = fromBase64url(proof);
  if (signature === undefined) return false;
  const key = await hmacKey(proofKey, 'verify');
  return crypto.subtle.verify('HMAC', key, signature, encoder.encode(customerProofMessage(eventId, customerId)));
}
