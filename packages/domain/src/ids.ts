import type { Brand } from './brand.ts';

/**
 * Ids: prefixed ULIDs in lowercase Crockford base32 (`ord_01jdq3…`), table ids, and the opaque tokens.
 *
 * Everything here is deterministic: the clock and the random bytes are passed in, so the API passes `Date.now` and
 * `crypto.getRandomValues`, and tests pass fixed values.
 */

/** Crockford's base32 alphabet, lowercase: no i, l, o or u. */
export const CROCKFORD_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

/** Supplies `length` random bytes. The API passes `(n) => crypto.getRandomValues(new Uint8Array(n))`. */
export type RandomBytes = (length: number) => Uint8Array;

/** Every kind of id, with its prefix. Clients treat ids as opaque; the prefix is for people reading logs. */
export const ID_PREFIXES = {
  event: 'evt',
  order: 'ord',
  line: 'lin',
  payment: 'pay',
  refund: 'ref',
  member: 'mem',
  product: 'prd',
  variant: 'var',
  option: 'opt',
  optionGroup: 'grp',
  category: 'cat',
  combination: 'cmb',
  menuEntry: 'ent',
  station: 'sta',
  cashBox: 'box',
  device: 'dev',
  customer: 'cus',
  apiClient: 'cli',
  invitation: 'inv',
  session: 'ses',
  webhookEndpoint: 'whe',
  webhookMessage: 'msg',
  webhookDelivery: 'whd',
  landmark: 'lmk',
  area: 'are',
  auditEntry: 'aud',
  priceChange: 'prc',
  purchasePrice: 'ppr',
  pushSubscription: 'psb',
  request: 'req',
  stockItem: 'sti',
  collaborator: 'clb',
} as const;

export type IdKind = keyof typeof ID_PREFIXES;
export function isIdKind(value: string): value is IdKind {
  return Object.hasOwn(ID_PREFIXES, value);
}
export const ID_KINDS: readonly IdKind[] = Object.keys(ID_PREFIXES).filter(isIdKind);
export type IdPrefix<K extends IdKind> = (typeof ID_PREFIXES)[K];
export type Id<K extends IdKind> = Brand<`${IdPrefix<K>}_${string}`, `Id:${K}`>;

export type EventId = Id<'event'>;
export type OrderId = Id<'order'>;
export type LineId = Id<'line'>;
export type PaymentId = Id<'payment'>;
export type RefundId = Id<'refund'>;
export type MemberId = Id<'member'>;
export type ProductId = Id<'product'>;
export type VariantId = Id<'variant'>;
export type OptionId = Id<'option'>;
export type OptionGroupId = Id<'optionGroup'>;
export type CategoryId = Id<'category'>;
export type CombinationId = Id<'combination'>;
export type MenuEntryId = Id<'menuEntry'>;
export type StockItemId = Id<'stockItem'>;
export type CollaboratorId = Id<'collaborator'>;
export type StationId = Id<'station'>;
export type CashBoxId = Id<'cashBox'>;
export type DeviceId = Id<'device'>;
export type CustomerId = Id<'customer'>;
export type ApiClientId = Id<'apiClient'>;
export type InvitationId = Id<'invitation'>;
export type SessionId = Id<'session'>;
export type WebhookEndpointId = Id<'webhookEndpoint'>;
export type WebhookMessageId = Id<'webhookMessage'>;
export type WebhookDeliveryId = Id<'webhookDelivery'>;
export type LandmarkId = Id<'landmark'>;
export type AreaId = Id<'area'>;
export type AuditEntryId = Id<'auditEntry'>;
export type PriceChangeId = Id<'priceChange'>;
export type PurchasePriceId = Id<'purchasePrice'>;
export type PushSubscriptionId = Id<'pushSubscription'>;
export type RequestId = Id<'request'>;

const ULID_BODY = '[0-7][0-9a-hjkmnp-tv-z]{25}';
const MAX_ULID_TIME = 2 ** 48 - 1;

/** The regular expression an id of `kind` matches, e.g. `^ord_[0-7][0-9a-hjkmnp-tv-z]{25}$`. */
export function idPattern(kind: IdKind): RegExp {
  return new RegExp(`^${ID_PREFIXES[kind]}_${ULID_BODY}$`, 'u');
}

const PATTERNS = new Map<IdKind, RegExp>(ID_KINDS.map((kind) => [kind, idPattern(kind)]));

export function isId<K extends IdKind>(kind: K, value: unknown): value is Id<K> {
  return typeof value === 'string' && (PATTERNS.get(kind)?.test(value) ?? false);
}

/** The id, branded, or `undefined` if it isn't a well-formed id of that kind. */
export function parseId<K extends IdKind>(kind: K, value: unknown): Id<K> | undefined {
  return isId(kind, value) ? value : undefined;
}

// A time-zero ULID is never issued to a person. Shared tablets can explicitly act as the station.
const unnamed = parseId('member', `mem_${'0'.repeat(26)}`);
if (unnamed === undefined) throw new Error('Invalid unnamed member id');
export const UNNAMED_MEMBER_ID = unnamed;

/** Which kind of id this is, from its prefix and shape. */
export function idKindOf(value: string): IdKind | undefined {
  return ID_KINDS.find((kind) => isId(kind, value));
}

/** Encodes bytes as Crockford base32, five bits per character, most significant bits first. */
export function encodeBase32(bytes: Uint8Array): string {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CROCKFORD_ALPHABET.charAt((buffer >> bits) & 31);
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += CROCKFORD_ALPHABET.charAt((buffer << (5 - bits)) & 31);
  return out;
}

function encodeTime(timeMs: number): string {
  if (!Number.isSafeInteger(timeMs) || timeMs < 0 || timeMs > MAX_ULID_TIME) {
    throw new RangeError(`A ULID time must be an integer from 0 to 2^48 - 1, got ${String(timeMs)}`);
  }
  let rest = timeMs;
  let out = '';
  for (let i = 0; i < 10; i += 1) {
    out = CROCKFORD_ALPHABET.charAt(rest % 32) + out;
    rest = Math.floor(rest / 32);
  }
  return out;
}

/** A lowercase ULID from a millisecond time and 10 random bytes. */
export function encodeUlid(timeMs: number, random: Uint8Array): string {
  if (random.length !== 10) throw new RangeError(`A ULID needs 10 random bytes, got ${String(random.length)}`);
  return encodeTime(timeMs) + encodeBase32(random);
}

/** The millisecond time an id was made at. */
export function idTime(id: Id<IdKind>): number {
  const body = id.slice(id.indexOf('_') + 1, id.indexOf('_') + 11);
  let time = 0;
  for (const char of body) time = time * 32 + CROCKFORD_ALPHABET.indexOf(char);
  return time;
}

export type IdFactory = <K extends IdKind>(kind: K) => Id<K>;

/**
 * Makes ids that sort by creation time, and stay in order within one millisecond (monotonic ULIDs): a second id in
 * the same millisecond, or after the clock went back, adds one to the previous random part.
 */
export function createIdFactory(options: { readonly now: () => number; readonly randomBytes: RandomBytes }): IdFactory {
  let lastTime = -1;
  let lastRandom: Uint8Array = new Uint8Array(10);
  return <K extends IdKind>(kind: K): Id<K> => {
    const now = options.now();
    if (now > lastTime) {
      lastTime = now;
      lastRandom = Uint8Array.from(options.randomBytes(10));
    } else {
      lastRandom = incrementBytes(lastRandom);
    }
    const id = `${ID_PREFIXES[kind]}_${encodeUlid(lastTime, lastRandom)}`;
    if (!isId(kind, id)) throw new Error(`Made a malformed id: ${id}`);
    return id;
  };
}

function incrementBytes(bytes: Uint8Array): Uint8Array {
  const next = Uint8Array.from(bytes);
  for (let i = next.length - 1; i >= 0; i -= 1) {
    const value = next[i] ?? 0;
    if (value < 255) {
      next[i] = value + 1;
      return next;
    }
    next[i] = 0;
  }
  throw new RangeError('Too many ids in one millisecond: the random part overflowed');
}

// Table ids ------------------------------------------------------------------------------------------------------

/** A table's id: 5 lowercase Crockford base32 characters, e.g. `k7m2q`. Printed in QR links, kept when a map is copied. */
export type TableId = Brand<string, 'TableId'>;

export const TABLE_ID_LENGTH = 5;
export const TABLE_ID_PATTERN = /^[0-9a-hjkmnp-tv-z]{5}$/u;

export function isTableId(value: unknown): value is TableId {
  return typeof value === 'string' && TABLE_ID_PATTERN.test(value);
}

/**
 * Reads a table id typed or scanned by a person, the Crockford way: case is ignored, `i` and `l` read as `1`, `o` as
 * `0`, and hyphens and spaces are dropped. Returns `undefined` if it still isn't a table id.
 */
export function normalizeTableId(input: string): TableId | undefined {
  const cleaned = input.trim().toLowerCase().replaceAll(/[\s-]/gu, '').replaceAll(/[il]/gu, '1').replaceAll('o', '0');
  return isTableId(cleaned) ? cleaned : undefined;
}

/** A new table id that isn't in `taken`. 32^5 (about 33.5 million) ids, so a few retries at most. */
export function newTableId(randomBytes: RandomBytes, taken: ReadonlySet<string>): TableId {
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const id = encodeBase32(randomBytes(4)).slice(0, TABLE_ID_LENGTH);
    if (isTableId(id) && !taken.has(id)) return id;
  }
  throw new Error('Could not find a free table id after 64 attempts');
}

// Tokens ---------------------------------------------------------------------------------------------------------

/** Opaque secrets, each with its own prefix so a leaked one is recognisable. Stored hashed, never logged. */
export const TOKEN_PREFIXES = {
  /** A customer's capability for their own orders at one event. */
  customer: 'ct',
  /** An API client's publishable key, sent as `Comandes-Client`. Not secret. */
  publishableKey: 'cpk',
  /** An API client's secret key, for servers. */
  secretKey: 'csk',
  /** A one-use approval from a manager's PIN. */
  approval: 'apr',
  /** Pays what one order still owes, from a member's pay QR. */
  pay: 'ptk',
  /** A short-lived ticket to open a stream with `?ticket=`. */
  streamTicket: 'stk',
  /** A member session's access token: opaque, short-lived. Shared devices use the same session tokens. */
  access: 'mat',
  /** A member session's refresh token. Rotates on every use. */
  refresh: 'rtk',
  /**
   * An API client's proof key: signs `customerProof`, so the client's server can tell which customer a phone is
   * without ever seeing its customer token. Shown once, on create and on rotating it.
   */
  proofKey: 'cpr',
} as const;

export type TokenKind = keyof typeof TOKEN_PREFIXES;
export type Token<K extends TokenKind> = Brand<`${(typeof TOKEN_PREFIXES)[K]}_${string}`, `Token:${K}`>;
export type CustomerToken = Token<'customer'>;
export type PublishableKey = Token<'publishableKey'>;
export type SecretKey = Token<'secretKey'>;
export type ApprovalToken = Token<'approval'>;
export type PayToken = Token<'pay'>;
export type StreamTicket = Token<'streamTicket'>;
export type AccessToken = Token<'access'>;
export type RefreshToken = Token<'refresh'>;
export type ProofKey = Token<'proofKey'>;

/** 20 random bytes: 160 bits, above the 128 the spec asks for, and exactly 32 base32 characters. */
export const TOKEN_BYTES = 20;
const TOKEN_BODY = '[0-9a-hjkmnp-tv-z]{32}';

export function tokenPattern(kind: TokenKind): RegExp {
  return new RegExp(`^${TOKEN_PREFIXES[kind]}_${TOKEN_BODY}$`, 'u');
}

const TOKEN_PATTERNS = new Map<TokenKind, RegExp>();

export function isToken<K extends TokenKind>(kind: K, value: unknown): value is Token<K> {
  if (typeof value !== 'string') return false;
  let pattern = TOKEN_PATTERNS.get(kind);
  if (pattern === undefined) {
    pattern = tokenPattern(kind);
    TOKEN_PATTERNS.set(kind, pattern);
  }
  return pattern.test(value);
}

export function newToken<K extends TokenKind>(kind: K, randomBytes: RandomBytes): Token<K> {
  const token = `${TOKEN_PREFIXES[kind]}_${encodeBase32(randomBytes(TOKEN_BYTES))}`;
  if (!isToken(kind, token)) throw new Error(`Made a malformed ${kind} token`);
  return token;
}

/** A Standard Webhooks signing secret: `whsec_` and the base64 of 24 to 64 random bytes. */
export type WebhookSecret = Brand<`whsec_${string}`, 'WebhookSecret'>;
export const WEBHOOK_SECRET_PATTERN = /^whsec_[A-Za-z0-9+/]{32,88}={0,2}$/u;

export function isWebhookSecret(value: unknown): value is WebhookSecret {
  return typeof value === 'string' && WEBHOOK_SECRET_PATTERN.test(value);
}
