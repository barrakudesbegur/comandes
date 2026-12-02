import { SmartCoercionPlugin } from '@orpc/json-schema';
import { OpenAPIHandler } from '@orpc/openapi/fetch';
import { type AnyRouter, type Context as Context_, ORPCError } from '@orpc/server';
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4';
import { type Context, Hono } from 'hono';
import { z } from 'zod';

import { DeviceInput, toProblemBody } from '@comandes/contract';
import openapi from '@comandes/contract/openapi.json' with { type: 'json' };
import { parseId, type RequestId } from '@comandes/domain';

import type { ApiContext } from './api/context.ts';
import { signIn } from './api/procedures/auth.ts';
import { router } from './api/router.ts';
import { openStream } from './api/streams.ts';
import { type Caller, resolveCaller } from './auth/caller.ts';
import { constantTimeEqual } from './auth/crypto.ts';
import { getEvent } from './db/events.ts';
import { type Config, config, ConfigError } from './env.ts';
import { illustrationRoutes } from './files/routes.ts';
import { applyCors, preflight } from './http/cors.ts';
import { ApiProblem, internalProblem, PROBLEM_CONTENT_TYPE, problemResponse, toApiProblem } from './http/problem.ts';
import { limit } from './http/rate-limit.ts';
import { applySecurityHeaders, DOCS_CSP, DOCS_SCRIPT, requestIdFor } from './http/security.ts';
import { integrationRoutes } from './integrations/routes.ts';
import { callRoom, roomFor } from './room/stub.ts';
import { runSeed, SeedInput } from './seed/run.ts';

/**
 * The Worker's HTTP layer (Hono as glue):
 * 1. a request id, CORS preflights, the per-IP ceiling, the env;
 * 2. who is calling (`resolveCaller`: client key, session, secret key, customer token);
 * 3. the routes outside the contract: openapi.json, the docs, the dev login, illustrations, the live channels;
 * 4. everything else is the contract, served by oRPC's OpenAPIHandler under /v1;
 * 5. on the way out: problem+json, security headers, CORS headers, the request id.
 */

interface Variables {
  readonly requestId: RequestId;
  readonly config: Config;
  readonly caller: Caller;
}

/**
 * The OpenAPI handler's options, shared with the tests: smart coercion (query strings to numbers and booleans, and
 * `status=a&status=b` as well as `status[0]=a` to arrays), problem+json bodies, and every error as an ApiProblem.
 */
export function openApiHandler<T extends Context_>(procedures: AnyRouter): OpenAPIHandler<T> {
  return new OpenAPIHandler<T>(procedures, {
    plugins: [new SmartCoercionPlugin({ schemaConverters: [new ZodToJsonSchemaConverter()] })],
    customErrorResponseBodyEncoder: (error: ORPCError<string, unknown>) =>
      toProblemBody({ code: error.code, status: error.status, message: error.message, data: error.data }),
    clientInterceptors: [
      async (options) => {
        try {
          return await options.next();
        } catch (error) {
          const problem = toApiProblem(error);
          if (problem !== undefined) throw problem;
          if (error instanceof ORPCError && error.code === 'INTERNAL_SERVER_ERROR' && error.cause !== undefined) {
            console.error('Procedure failed', error.cause);
          } else {
            console.error('Procedure failed', error);
          }
          throw internalProblem();
        }
      },
    ],
  });
}

const handler = openApiHandler<ApiContext>(router);

/**
 * Sign-in (the review sign-in too: its password is long and random, and this keeps guessing at 30 a minute per IP)
 * and refresh, limited per IP by RL_AUTH. Not the dev login: it exists only with ENVIRONMENT=local (dev and the tests,
 * where every request comes from one IP and every test signs in).
 */
const AUTH_PATHS = new Set(['/v1/auth/session', '/v1/auth/review-session', '/v1/auth/refresh']);

/**
 * The routes that never read the member's session, so an expired or ended access token the app still sends (the
 * refresh always carries one) doesn't refuse them: the refresh, signing in, the dev login and the sign-in settings.
 */
const SESSIONLESS_PATHS = new Set([
  '/v1/auth/config',
  '/v1/auth/session',
  '/v1/auth/review-session',
  '/v1/auth/refresh',
  '/v1/auth/dev-session',
]);

export const app = new Hono<{ Bindings: Env; Variables: Variables }>();

app.use('*', async (c, next) => {
  const requestId = requestIdFor(c.req.raw);
  c.set('requestId', requestId);
  await next();
  // WebSocket upgrades (101) carry no headers we may change.
  if (c.res.status === 101) return;
  const response = new Response(c.res.body, c.res);
  applySecurityHeaders(response.headers, requestId);
  if (c.req.path === '/v1/docs') response.headers.set('content-security-policy', DOCS_CSP);
  try {
    await applyCors(c.req.raw, response.headers, c.env.DB, config(c.env));
  } catch {
    // CORS headers are best effort; a broken env already answered 500.
  }
  c.res = response;
});

app.onError((error, c) => {
  const requestId = c.get('requestId');
  if (error instanceof ConfigError) console.error(error.message);
  const problem = toApiProblem(error);
  if (problem === undefined) console.error('Unhandled error', { requestId, error });
  return problemResponse(problem ?? internalProblem(), { instance: c.req.path, requestId });
});

app.notFound((c) =>
  problemResponse(new ApiProblem('notFound'), { instance: c.req.path, requestId: c.get('requestId') }),
);

app.options('/v1/*', (c) => preflight(c.req.raw, c.env.DB, config(c.env)));

app.use('/v1/*', async (c, next) => {
  const cfg = config(c.env);
  c.set('config', cfg);
  const ip = c.req.header('cf-connecting-ip') ?? '0.0.0.0';
  await limit(c.env, 'RL_IP', ip);
  if (AUTH_PATHS.has(c.req.path)) await limit(c.env, 'RL_AUTH', ip);
  const caller = await resolveCaller(
    c.req.raw,
    c.env,
    cfg,
    c.get('requestId'),
    (promise) => {
      c.executionCtx.waitUntil(promise);
    },
    { ignoreMemberSession: SESSIONLESS_PATHS.has(c.req.path) },
  );
  if (caller.credential.kind === 'customer') await limit(c.env, 'RL_CUSTOMER', caller.credential.tokenHash);
  if (caller.credential.kind === 'secret') await limit(c.env, 'RL_SECRET', caller.credential.client.id);
  c.set('caller', caller);
  await next();
});

// The API description and its docs ---------------------------------------------------------------------------------

app.get('/v1/openapi.json', (c) => {
  const document = { ...openapi, servers: [{ url: `${c.get('config').publicOrigin}/v1` }] };
  return c.json(document, 200, { 'cache-control': 'public, max-age=300' });
});

app.get('/v1/docs', (c) =>
  c.html(
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Comandes API</title>
  </head>
  <body>
    <script id="api-reference" data-url="/v1/openapi.json"></script>
    <script src="${DOCS_SCRIPT.url}" integrity="${DOCS_SCRIPT.integrity}" crossorigin="anonymous"></script>
  </body>
</html>`,
    200,
    { 'cache-control': 'public, max-age=300' },
  ),
);

// Local development login -------------------------------------------------------------------------------------------

const DevSessionInput = z.object({
  email: z.email(),
  name: z.string().trim().min(1).max(80).optional(),
  admin: z.boolean().optional(),
  device: DeviceInput.optional(),
});

function apiContext(c: Context<{ Bindings: Env; Variables: Variables }>, resHeaders: Headers): ApiContext {
  return {
    env: c.env,
    config: c.get('config'),
    request: c.req.raw,
    requestId: c.get('requestId'),
    caller: c.get('caller'),
    now: new Date(),
    resHeaders,
    waitUntil: (promise) => {
      c.executionCtx.waitUntil(promise);
    },
  };
}

/** `POST /v1/auth/dev-session`: signs in as any email, without Access. Only when ENVIRONMENT=local. */
app.post('/v1/auth/dev-session', async (c) => {
  if (!c.get('config').devLogin) throw new ApiProblem('notFound');
  const parsed = DevSessionInput.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) {
    throw new ApiProblem('validation', {
      issues: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })),
    });
  }
  const resHeaders = new Headers();
  const session = await signIn(
    apiContext(c, resHeaders),
    { email: parsed.data.email, ...(parsed.data.name === undefined ? {} : { name: parsed.data.name }) },
    parsed.data.device ?? { platform: 'web', name: 'dev' },
    {
      trustAnyEmail: true,
      method: 'devLogin',
      ...(parsed.data.admin === undefined ? {} : { admin: parsed.data.admin }),
    },
  );
  const response = c.json(session, 201);
  for (const [name, value] of resHeaders) response.headers.append(name, value);
  return response;
});

// The seed (local and staging) ---------------------------------------------------------------------------------

/** The internal routes answer only with the seed token, which production never has; anyone else gets a 404. */
function requireSeedToken(c: Context<{ Bindings: Env; Variables: Variables }>): void {
  const token = c.get('config').seedToken;
  const given = c.req.header('comandes-seed-token');
  if (token === undefined || given === undefined || !constantTimeEqual(given, token)) throw new ApiProblem('notFound');
}

/** Loads the test data (src/seed/). */
app.post('/v1/internal/seed', async (c) => {
  requireSeedToken(c);
  const parsed = SeedInput.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    throw new ApiProblem('validation', { issues: [{ path: ['files'], message: 'Not a map of files' }] });
  }
  return c.json(await runSeed(c.env, c.get('config'), parsed.data, c.get('requestId')));
});

/**
 * Writes an event's Google Sheet now, as the Worker itself: what a manager's «Actualitza el full» does, for checking
 * the Sheets setup on staging, which has no dev login (docs/ops/sheets-template.md).
 */
app.post('/v1/internal/events/:eventId/sheet/sync', async (c) => {
  requireSeedToken(c);
  const eventId = parseId('event', c.req.param('eventId'));
  if (eventId === undefined || (await getEvent(c.env.DB, eventId)) === undefined) throw new ApiProblem('notFound');
  const result = await callRoom(
    c.env,
    eventId,
    'sheets.sync',
    {},
    { caller: { kind: 'system' }, requestId: c.get('requestId') },
  );
  return c.json(result.value);
});

/** Local only: an event room's rows written since it woke, in total and per command (load/, the load test). */
app.get('/v1/internal/rooms/:eventId/stats', async (c) => {
  if (c.get('config').environment !== 'local') throw new ApiProblem('notFound');
  const eventId = parseId('event', c.req.param('eventId'));
  if (eventId === undefined) throw new ApiProblem('notFound');
  return c.json(await roomFor(c.env, eventId).stats());
});

// Files and live channels -------------------------------------------------------------------------------------------

app.route('/v1/illustrations', illustrationRoutes);
app.route('/v1', integrationRoutes);

app.get('/v1/events/:eventId/stream', (c) =>
  openStream(c.env, c.get('config'), c.req.raw, c.get('caller'), c.req.param('eventId'), 'public'),
);
app.get('/v1/events/:eventId/customers/me/stream', (c) =>
  openStream(c.env, c.get('config'), c.req.raw, c.get('caller'), c.req.param('eventId'), 'customer'),
);
app.get('/v1/events/:eventId/live', (c) =>
  openStream(c.env, c.get('config'), c.req.raw, c.get('caller'), c.req.param('eventId'), 'live'),
);

// The contract ----------------------------------------------------------------------------------------------------

app.all('/v1/*', async (c) => {
  const resHeaders = new Headers();
  const context = apiContext(c, resHeaders);
  const { matched, response } = await handler.handle(c.req.raw, { prefix: '/v1', context });
  if (!matched) throw new ApiProblem('notFound');
  const out = new Response(response.body, response);
  for (const [name, value] of resHeaders) out.headers.append(name, value);
  if (out.status >= 400 && out.headers.get('content-type')?.includes('json') === true) {
    const body: unknown = await out.json();
    const enriched =
      typeof body === 'object' && body !== null
        ? { ...body, instance: c.req.path, requestId: context.requestId }
        : body;
    const problem = new Response(JSON.stringify(enriched), out);
    problem.headers.set('content-type', PROBLEM_CONTENT_TYPE);
    const retry =
      typeof enriched === 'object' && enriched !== null && 'retryAfterSeconds' in enriched
        ? enriched.retryAfterSeconds
        : undefined;
    if (typeof retry === 'number') problem.headers.set('retry-after', String(retry));
    else if (out.status === 503 || out.status === 429) problem.headers.set('retry-after', '30');
    else if (
      typeof enriched === 'object' &&
      enriched !== null &&
      'code' in enriched &&
      enriched.code === 'idempotencyKeyInUse'
    ) {
      problem.headers.set('retry-after', '1');
    }
    return problem;
  }
  return out;
});
