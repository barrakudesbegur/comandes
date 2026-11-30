import { exports } from 'cloudflare:workers';
import { expect } from 'vitest';

/**
 * Calling the Worker the way clients do. The Worker runs in the same isolate as the tests (cloudflare:workers ›
 * exports), so a `fetch` stub also stubs the Worker's own outbound calls (the fake Access in auth tests).
 */

export const ORIGIN = 'http://localhost:8787';
export const MEMBER_WEB_ORIGIN = 'http://localhost:8081';
export const ACCESS_ISSUER = 'https://access.test/cdn-cgi/access/sso/oidc/test-client';
export const ACCESS_CLIENT_ID = 'test-client';

export interface Call {
  readonly status: number;
  readonly headers: Headers;
  readonly body: unknown;
  readonly response: Response;
}

export async function call(path: string, init: RequestInit & { readonly json?: unknown } = {}): Promise<Call> {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(init.json);
  }
  const { json: _json, ...rest } = init;
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}/v1${path}`, { ...rest, headers, ...(body === undefined ? {} : { body }) }),
  );
  const streaming =
    response.status === 101 || (response.headers.get('content-type') ?? '').includes('text/event-stream');
  const text = streaming ? '' : await response.clone().text();
  let parsed: unknown = text;
  try {
    parsed = text === '' ? undefined : JSON.parse(text);
  } catch {
    // Not JSON (SSE, HTML).
  }
  return { status: response.status, headers: response.headers, body: parsed, response };
}

export function field(value: unknown, ...path: (string | number)[]): unknown {
  let current: unknown = value;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) {
      throw new Error(`No ${path.join('.')} in ${JSON.stringify(value)}`);
    }
    current = (current as Record<string | number, unknown>)[key]; // Checked just above: a JSON object or array.
  }
  return current;
}

/** A string field of a JSON response (throws if it isn't one). */
export function text(value: unknown, ...path: (string | number)[]): string {
  const found = field(value, ...path);
  if (typeof found !== 'string') throw new Error(`${path.join('.')} is not a string in ${JSON.stringify(value)}`);
  return found;
}

/** Checks the status, showing the body when it's not the expected one. */
export function expectStatus(result: Call, status: number): void {
  if (result.status !== status) {
    throw new Error(`Expected ${String(status)}, got ${String(result.status)}: ${JSON.stringify(result.body)}`);
  }
  expect(result.status).toBe(status);
}

let counter = 0;
export function unique(prefix: string): string {
  counter += 1;
  return `${prefix}-${String(Date.now() % 100000)}-${String(counter)}`;
}

export function idempotencyKey(): string {
  return crypto.randomUUID();
}

export interface Member {
  readonly id: string;
  readonly token: string;
  readonly refreshToken: string;
  readonly deviceId: string;
  readonly auth: Record<string, string>;
}

/** Signs in through the local dev login (ENVIRONMENT=local), as a bearer (native) client. */
export async function devLogin(
  email: string,
  options: { readonly admin?: boolean; readonly name?: string } = {},
): Promise<Member> {
  const result = await call('/auth/dev-session', {
    method: 'POST',
    json: { email, ...options, device: { platform: 'ios', name: 'test' } },
  });
  expectStatus(result, 201);
  const token = text(result.body, 'accessToken');
  return {
    id: text(result.body, 'member', 'id'),
    token,
    refreshToken: text(result.body, 'refreshToken'),
    deviceId: text(result.body, 'device', 'id'),
    auth: { authorization: `Bearer ${token}` },
  };
}

export async function admin(): Promise<Member> {
  return devLogin(`${unique('admin')}@barrakudesbegur.org`, { admin: true });
}

export async function createEvent(
  owner: Member,
  name = 'Prova',
): Promise<{ readonly id: string; readonly slug: string }> {
  const slug = unique('event');
  const result = await call('/events', {
    method: 'POST',
    headers: { ...owner.auth, 'idempotency-key': idempotencyKey() },
    json: { slug, name },
  });
  expectStatus(result, 201);
  return { id: text(result.body, 'id'), slug };
}

/** A fake organization, never real data (the repo is public). */
export async function fillOrganization(owner: Member): Promise<void> {
  const result = await call('/organization', {
    method: 'PUT',
    headers: owner.auth,
    json: { name: 'Barrakudes (prova)', taxId: 'G00000000', address: 'Begur', email: 'prova@example.org' },
  });
  expectStatus(result, 200);
}
