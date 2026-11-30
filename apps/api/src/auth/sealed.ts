/**
 * Secrets the API must read back in clear (an API client's proof key), sealed before they go into D1: AES-256-GCM
 * with a key derived by HKDF-SHA256 from `SESSION_PEPPER`, so a copy of D1 alone reveals nothing. `SESSION_PEPPER`
 * is already a Worker secret that must stay stable (docs/ops/secrets.md); a separate secret would only add one more
 * way to lose these values. Each value is bound to where it's kept (`purpose`, as the additional data), so a sealed
 * value copied to another row doesn't open.
 *
 * Format: `v1.<iv>.<ciphertext>`, both standard base64.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const VERSION = 'v1';
const INFO = encoder.encode('comandes:sealed:v1');

const keys = new Map<string, Promise<CryptoKey>>();

function dataKey(pepper: string): Promise<CryptoKey> {
  let key = keys.get(pepper);
  if (key === undefined) {
    key = (async () => {
      const material = await crypto.subtle.importKey('raw', encoder.encode(pepper), 'HKDF', false, ['deriveKey']);
      return crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: INFO },
        material,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
      );
    })();
    keys.set(pepper, key);
  }
  return key;
}

/** Standard base64: never `_`, so a sealed value can't look like the start of a `csk_`, `ct_`… token. */
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(text)) return undefined;
  try {
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  } catch {
    return undefined;
  }
}

export async function seal(pepper: string, purpose: string, plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(purpose) },
    await dataKey(pepper),
    encoder.encode(plaintext),
  );
  return `${VERSION}.${toBase64(iv)}.${toBase64(new Uint8Array(sealed))}`;
}

/** The value, or `undefined` if it isn't a sealed value for this purpose (or was sealed under another pepper). */
export async function unseal(pepper: string, purpose: string, value: string): Promise<string | undefined> {
  const [version, ivText, dataText, ...rest] = value.split('.');
  if (version !== VERSION || ivText === undefined || dataText === undefined || rest.length > 0) return undefined;
  const iv = fromBase64(ivText);
  const data = fromBase64(dataText);
  if (iv === undefined || data === undefined) return undefined;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode(purpose) },
      await dataKey(pepper),
      data,
    );
    return decoder.decode(plain);
  } catch {
    return undefined;
  }
}

/**
 * Secrets inside a room's stored idempotent answers (a new customer token, a pay link): the room keeps the answer in
 * its own storage for 24 h to replay it, so the secret is stored sealed, with this prefix, and opened on replay.
 * Sealing is async, so it happens in a command's `prepare`, for the key the room claimed.
 */
const SEALED_PREFIX = 'sealed:';

const replayPurpose = (idempotencyKey: string): string => `room-idempotency:${idempotencyKey}`;

export async function sealForReplay(pepper: string, idempotencyKey: string, secret: string): Promise<string> {
  return `${SEALED_PREFIX}${await seal(pepper, replayPurpose(idempotencyKey), secret)}`;
}

/** A stored answer with its sealed secrets opened again (anything else is returned as it is). */
export async function openForReplay(pepper: string, idempotencyKey: string, stored: unknown): Promise<unknown> {
  if (typeof stored === 'string') {
    if (!stored.startsWith(SEALED_PREFIX)) return stored;
    const opened = await unseal(pepper, replayPurpose(idempotencyKey), stored.slice(SEALED_PREFIX.length));
    if (opened === undefined) throw new Error('A stored answer’s secret can’t be opened');
    return opened;
  }
  if (Array.isArray(stored)) {
    return Promise.all(stored.map((item: unknown) => openForReplay(pepper, idempotencyKey, item)));
  }
  if (typeof stored === 'object' && stored !== null) {
    const entries = await Promise.all(
      Object.entries(stored).map(
        async ([name, value]: [string, unknown]) => [name, await openForReplay(pepper, idempotencyKey, value)] as const,
      ),
    );
    return Object.fromEntries(entries);
  }
  return stored;
}
