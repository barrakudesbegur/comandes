import { localDevOrigin } from '../auth/caller.ts';
import { allAllowedOrigins } from '../db/api-clients.ts';
import type { Config } from '../env.ts';

/**
 * CORS (api.md › Requests):
 * - each API client lists its allowed origins (its publishable key is checked against them in `resolveCaller`);
 * - our own member web origins get `Access-Control-Allow-Credentials` (the session cookie), and nobody else does;
 * - same-origin requests (the customer app) need no CORS at all;
 * - preflights answer with `Access-Control-Max-Age: 86400`, since `Comandes-Client` and `Authorization` make every
 *   call preflighted.
 * A preflight carries no key, so it's checked against the union of every client's origins (cached 60 s).
 */

const ALLOWED_HEADERS = [
  'authorization',
  'content-type',
  'comandes-client',
  'comandes-acting-member',
  'comandes-approval',
  'comandes-csrf',
  'comandes-request-id',
  'idempotency-key',
  'if-match',
  'last-event-id',
].join(', ');

const EXPOSED_HEADERS = ['comandes-request-id', 'retry-after', 'etag', 'location'].join(', ');
const ALLOWED_METHODS = 'GET, POST, PUT, PATCH, DELETE';

let originCache: { readonly origins: Set<string>; readonly at: number } | undefined;
const ORIGIN_CACHE_MS = 60 * 1000;

async function clientOrigins(db: D1Database): Promise<Set<string>> {
  if (originCache !== undefined && Date.now() - originCache.at < ORIGIN_CACHE_MS) return originCache.origins;
  const origins = await allAllowedOrigins(db);
  originCache = { origins, at: Date.now() };
  return origins;
}

export function forgetCachedOrigins(): void {
  originCache = undefined;
}

export type OriginKind = 'member' | 'client' | 'none';

export async function originKind(db: D1Database, config: Config, origin: string): Promise<OriginKind> {
  if (config.memberWebOrigins.includes(origin)) return 'member';
  if (localDevOrigin(config, origin)) return 'client';
  return (await clientOrigins(db)).has(origin) ? 'client' : 'none';
}

/** The answer to a preflight: 204 with the CORS headers, or 403 for an origin nobody allowed. */
export async function preflight(request: Request, db: D1Database, config: Config): Promise<Response> {
  const origin = request.headers.get('origin');
  if (origin === null) return new Response(null, { status: 204 });
  const kind = await originKind(db, config, origin);
  if (kind === 'none') return new Response(null, { status: 403, headers: { vary: 'Origin' } });
  const headers = new Headers({
    'access-control-allow-origin': origin,
    'access-control-allow-methods': ALLOWED_METHODS,
    'access-control-allow-headers': ALLOWED_HEADERS,
    'access-control-max-age': '86400',
    vary: 'Origin',
  });
  if (kind === 'member') headers.set('access-control-allow-credentials', 'true');
  return new Response(null, { status: 204, headers });
}

/** Adds the CORS headers to an actual response (for a cross-origin request from an allowed origin). */
export async function applyCors(request: Request, headers: Headers, db: D1Database, config: Config): Promise<void> {
  const origin = request.headers.get('origin');
  headers.append('vary', 'Origin');
  if (origin === null || origin === config.publicOrigin) return;
  const kind = await originKind(db, config, origin);
  if (kind === 'none') return;
  headers.set('access-control-allow-origin', origin);
  headers.set('access-control-expose-headers', EXPOSED_HEADERS);
  if (kind === 'member') headers.set('access-control-allow-credentials', 'true');
}
