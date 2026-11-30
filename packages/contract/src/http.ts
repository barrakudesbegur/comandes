import { z } from 'zod';

import { ApprovalToken, MemberId } from './primitives.ts';
import { component } from './registry.ts';

/**
 * Request headers, pagination and the auth requirements of each operation.
 *
 * oRPC hands headers to the contract in lowercase, so the schemas use lowercase names; openapi.json shows them in
 * their usual spelling (HTTP header names are case-insensitive).
 */

/**
 * `Idempotency-Key` (draft-ietf-httpapi-idempotency-key-header-09): a Structured Field String, so quoted, e.g.
 * `"8e03978e-40d5-43e8-bc93-6894a57f9324"`. A bare value is accepted too. Use a fresh UUID per action, and send the
 * same key again when retrying it. Keys are kept 24 h; the same key with a different body gets
 * `idempotencyKeyReused` (422), and one still being processed `idempotencyKeyInUse` (409).
 */
export const IdempotencyKey = component(
  'IdempotencyKey',
  z.string().regex(/^(?:"[\w.~:-]{16,128}"|[\w.~:-]{16,128})$/u),
  { examples: ['"8e03978e-40d5-43e8-bc93-6894a57f9324"'], strategy: 'input' },
);

/** The key without the Structured Field quotes. */
export function idempotencyKeyValue(header: string): string {
  return header.startsWith('"') && header.endsWith('"') ? header.slice(1, -1) : header;
}

/**
 * `If-Match`: the `version` of what is being changed, as an entity tag (`"3"`; a bare `3` is accepted). A stale
 * version gets `versionConflict` (412) with the current one; a missing header `preconditionRequired` (428).
 */
export const IfMatch = component('IfMatch', z.string().regex(/^(?:"[1-9]\d{0,9}"|[1-9]\d{0,9})$/u), {
  examples: ['"3"'],
  strategy: 'input',
});

export function versionFromIfMatch(header: string): number {
  return Number(header.replaceAll('"', ''));
}

/** The entity tag for a version: `"3"`. Sent as `ETag` where a resource is saved whole (the venue map). */
export function etag(version: number): string {
  return `"${String(version)}"`;
}

export const ETag = component('ETag', z.string().regex(/^"[1-9]\d{0,9}"$/u), { examples: ['"3"'] });

/** Headers every mutating member request may carry. */
export const memberHeaders = {
  'comandes-csrf': z.literal('1').exactOptional().meta({
    description: 'Required when the session comes from the web cookie, against cross-site requests.',
  }),
  'comandes-acting-member': MemberId.exactOptional().meta({
    description:
      'Shared devices only: the member chosen on the device’s name picker. Actions are done in their name, marked ' +
      'as not verified (`selected`) in the audit log.',
  }),
  'comandes-approval': ApprovalToken.exactOptional().meta({
    description: 'A one-use approval from `POST /approvals`, for an action that needs a manager.',
  }),
};

export const idempotencyHeaders = { 'idempotency-key': IdempotencyKey };

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;

export const pageQuery = {
  cursor: z.string().min(1).max(512).exactOptional().meta({ description: 'From the previous page’s `nextCursor`.' }),
  limit: z.int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
};

/** A page of a list. `nextCursor` is absent on the last page. */
export function page<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    nextCursor: z.string().exactOptional().meta({ description: 'Absent on the last page.' }),
  });
}

/**
 * How a request can authenticate. An operation lists the ones it accepts; any one of them is enough.
 * - `public`: nothing.
 * - `client`: an app's publishable key (`Comandes-Client: cpk_…`).
 * - `customer`: a client key plus a customer token (`Authorization: Bearer ct_…`).
 * - `pay`: a pay token from a member's pay QR (`Authorization: Bearer ptk_…`).
 * - `member`: a member session (`Authorization: Bearer mat_…`), or on the web its cookie (with `Comandes-CSRF: 1`).
 * - `secret`: a server's secret key (`Authorization: Bearer csk_…`), limited by its scopes.
 * - `ticket`: a stream ticket (`?ticket=stk_…`), for `EventSource`.
 */
export const AUTH_KINDS = ['public', 'client', 'customer', 'pay', 'member', 'secret', 'ticket'] as const;
export type AuthKind = (typeof AUTH_KINDS)[number];

/** Who may call it, beyond being authenticated. For member operations only. */
export const ACCESS_LEVELS = ['everyday', 'manager', 'admin'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export interface RouteMeta {
  readonly auth: readonly AuthKind[];
  readonly access?: AccessLevel;
  /** Part of what quina-musical uses: frozen first. */
  readonly quina?: boolean;
}

export const SECURITY_SCHEMES = {
  clientKey: {
    type: 'apiKey',
    in: 'header',
    name: 'Comandes-Client',
    description:
      'An app’s publishable key (`cpk_…`). Sent by every customer-facing app on every request; CORS and rate limits ' +
      'apply to it. comandes’ own customer app, on the API’s origin, doesn’t send it.',
  },
  customerToken: {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'ct_…',
    description: 'A customer token, from `POST /events/{eventId}/customers` or the first order.',
  },
  payToken: {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'ptk_…',
    description: 'A pay token from a member’s pay QR: it reaches only that order, and only to pay it.',
  },
  memberSession: {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'mat_…',
    description:
      'A member session’s access token (`mat_…`), from `POST /auth/session` or `POST /auth/refresh`. Native apps and ' +
      'shared devices use it.',
  },
  memberCookie: {
    type: 'apiKey',
    in: 'cookie',
    name: '__Secure-comandes-session',
    description:
      'The member app’s web build: the session is an httpOnly cookie instead of a bearer token. Requests ' +
      'authenticated by it must also send `Comandes-CSRF: 1`.',
  },
  secretKey: {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'csk_…',
    description: 'A server’s secret key. What it may do is limited by its API client’s scopes.',
  },
  streamTicket: {
    type: 'apiKey',
    in: 'query',
    name: 'ticket',
    description: 'A short-lived ticket from `POST /stream-tickets`, for `EventSource`, which can’t send headers.',
  },
} as const;

export function securityFor(auth: readonly AuthKind[]): Record<string, string[]>[] {
  return auth.flatMap<Record<string, string[]>>((kind) => {
    switch (kind) {
      case 'public':
        return {};
      case 'client':
        return { clientKey: [] };
      case 'customer':
        return { clientKey: [], customerToken: [] };
      case 'pay':
        return { payToken: [] };
      case 'member':
        return [{ memberSession: [] }, { memberCookie: [] }];
      case 'secret':
        return { secretKey: [] };
      case 'ticket':
        return { streamTicket: [] };
    }
  });
}
