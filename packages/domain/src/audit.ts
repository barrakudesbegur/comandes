import type { Identification } from './enums.ts';
import type { ApiClientId, CustomerId, DeviceId, EventId, MemberId, RequestId } from './ids.ts';

/**
 * The audit log (domain.md › Audit): every change, sign-in, PIN failure and denied request is appended, and never
 * changed or deleted. Tokens, PINs and codes are never logged.
 */
export const AUDIT_OUTCOMES = ['succeeded', 'denied', 'failed'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

export type AuditActor =
  | { readonly kind: 'member'; readonly memberId: MemberId; readonly identification: Identification }
  | { readonly kind: 'customer'; readonly customerId: CustomerId }
  | { readonly kind: 'apiClient'; readonly apiClientId: ApiClientId }
  | { readonly kind: 'system' };

/** Non-action audit entries; every permission action (`permissions.ts`) is an audit action too. */
export const AUDIT_EVENTS = [
  'session.signedIn',
  'session.refreshed',
  'session.signedOut',
  'pin.set',
  'pin.failed',
  'pin.locked',
  'approval.granted',
  'request.denied',
] as const;
export type AuditEvent = (typeof AUDIT_EVENTS)[number];

export interface AuditContext {
  readonly requestId: RequestId;
  readonly deviceId?: DeviceId;
  readonly eventId?: EventId;
}

/** Field names whose values are secrets. `redactSecrets` drops them anywhere in a before/after snapshot. */
export const SECRET_FIELD_NAMES: ReadonlySet<string> = new Set([
  'token',
  'pin',
  'pinHash',
  'code',
  'secret',
  'secretKey',
  'secretKeyHash',
  'clientSecret',
  'refreshToken',
  'accessToken',
  'signingSecret',
  'proofKey',
  'password',
  'idToken',
]);

/** A copy of a JSON value without any secret fields, for an audit entry's before and after. */
export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !SECRET_FIELD_NAMES.has(key))
      .map(([key, inner]) => [key, redactSecrets(inner)]),
  );
}
