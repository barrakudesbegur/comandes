import type { EventId, ProductId } from './ids.ts';

/**
 * API clients: an app or a server that uses the API. Its publishable key (`cpk_`) identifies a customer-facing app
 * (CORS, rate limits); its secret key (`csk_`) lets a server act, limited by the client's scopes.
 *
 * Scopes name catalog products rather than menu entries, because entries are new for every event while the products
 * stay: quina's cloud keeps its key from the rehearsal to the Quina and next year.
 */
export const MENU_ENTRY_SCOPE_FIELDS = ['prices', 'availability', 'soldOutOptionIds'] as const;
export type MenuEntryScopeField = (typeof MENU_ENTRY_SCOPE_FIELDS)[number];

/**
 * The fields of a menu entry PATCH that ride on a scope field rather than having their own: a price label is set
 * together with the price (ADR 0013), so whoever may change `prices` may set it, with no scope of its own.
 */
const SCOPE_OF_PATCH_FIELD: ReadonlyMap<string, MenuEntryScopeField> = new Map([['priceLabel', 'prices']]);

/** The scope field a PATCH field needs, or `undefined` when no secret key may change it (members only). */
export function scopeFieldOf(patchField: string): MenuEntryScopeField | undefined {
  const own = MENU_ENTRY_SCOPE_FIELDS.find((field) => field === patchField);
  return own ?? SCOPE_OF_PATCH_FIELD.get(patchField);
}

export const API_CLIENT_SCOPE_KINDS = ['menuEntries', 'orders'] as const;
export type ApiClientScopeKind = (typeof API_CLIENT_SCOPE_KINDS)[number];

export type ApiClientScope =
  /** Change these fields of the menu entries of these products. No `eventIds` means at every event. */
  | {
      readonly kind: 'menuEntries';
      readonly productIds: readonly ProductId[];
      readonly fields: readonly MenuEntryScopeField[];
      readonly eventIds?: readonly EventId[];
    }
  /**
   * Read the orders placed through this same client (one by id, and the changes since a time), to catch up on missed
   * webhooks, which tell it about the same orders only. Never the bar's, the customer app's or another app's.
   */
  | { readonly kind: 'orders'; readonly eventIds?: readonly EventId[] };

function coversEvent(scope: { readonly eventIds?: readonly EventId[] }, eventId: EventId): boolean {
  return scope.eventIds === undefined || scope.eventIds.includes(eventId);
}

/** Whether a secret key may change these fields of a menu entry. Every field must be covered by one scope. */
export function mayChangeMenuEntry(
  scopes: readonly ApiClientScope[],
  entry: { readonly eventId: EventId; readonly productId: ProductId },
  fields: readonly MenuEntryScopeField[],
): boolean {
  return fields.every((field) =>
    scopes.some(
      (scope) =>
        scope.kind === 'menuEntries' &&
        coversEvent(scope, entry.eventId) &&
        scope.productIds.includes(entry.productId) &&
        scope.fields.includes(field),
    ),
  );
}

export function mayReadOrders(scopes: readonly ApiClientScope[], eventId: EventId): boolean {
  return scopes.some((scope) => scope.kind === 'orders' && coversEvent(scope, eventId));
}

// Webhooks (Standard Webhooks) --------------------------------------------------------------------------------

export const WEBHOOK_HEADERS = {
  id: 'webhook-id',
  timestamp: 'webhook-timestamp',
  signature: 'webhook-signature',
} as const;

/** Receivers should refuse a timestamp further than this from their clock, against replays. */
export const WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS = 5 * 60;

/** Delays between attempts after the first one fails, about 24 h in all. */
export const WEBHOOK_RETRY_DELAYS_MS: readonly number[] = [
  5_000,
  5 * 60_000,
  30 * 60_000,
  2 * 3_600_000,
  5 * 3_600_000,
  10 * 3_600_000,
  6 * 3_600_000,
];

/** When to try again after `failedAttempts` failures, or `undefined` once the retries are used up. */
export function nextWebhookAttemptAt(firstAttemptAtMs: number, failedAttempts: number): number | undefined {
  if (failedAttempts < 1 || failedAttempts > WEBHOOK_RETRY_DELAYS_MS.length) return undefined;
  const delays = WEBHOOK_RETRY_DELAYS_MS.slice(0, failedAttempts);
  return firstAttemptAtMs + delays.reduce((total, delay) => total + delay, 0);
}

/** What gets signed: `{webhook-id}.{webhook-timestamp}.{body}`, with the timestamp in whole seconds. */
export function webhookSignedContent(messageId: string, timestampSeconds: number, body: string): string {
  return `${messageId}.${String(timestampSeconds)}.${body}`;
}

/** Reads a `webhook-signature` header: space-separated `v1,<base64>` signatures (several while a secret rotates). */
export function parseWebhookSignatures(header: string): readonly string[] {
  return header
    .split(' ')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('v1,'))
    .map((part) => part.slice(3))
    .filter((signature) => signature !== '');
}
