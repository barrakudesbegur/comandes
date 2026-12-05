/**
 * comandes-updates: the member app's update server (ADR 0016, docs/plan-expo-cloud.md › The update Worker's API).
 *
 *   GET        /manifest                                    phones: Expo's protocol v1 (src/phones.ts)
 *   GET, HEAD  /assets/:hash                                phones: immutable assets, or a bsdiff patch (226)
 *   PUT        /admin/assets/:hash                          release scripts (src/admin.ts), with the publish token
 *   PUT        /admin/updates/:platform/:runtime/:id
 *   GET        /admin/updates/:platform/:runtime?limit=N
 *   PUT        /admin/embedded/:platform/:runtime/:id
 *   GET        /admin/embedded/:platform/:runtime
 *   PUT        /admin/patches/:from/:to
 *   PUT, GET   /admin/pointers/:platform/:runtime
 *   GET        /admin/clients?platform=&runtime=
 *
 * Anything else is a 404; a known path with another method, a 405. Under /admin: 503 `publishingDisabled` while
 * PUBLISH_TOKEN isn't set, then 401 without the token, before any other answer.
 */
import {
  authorized,
  getClients,
  getPointer,
  listEmbedded,
  listUpdates,
  putAsset,
  putEmbedded,
  putPatch,
  putPointer,
  putUpdate,
} from './admin.ts';
import { configFrom } from './env.ts';
import { problem } from './http.ts';
import { serveAsset, serveManifest } from './phones.ts';
import { AssetHash } from './records.ts';

type Handler = () => Promise<Response>;

/** Logged once per isolate, not on every call. */
let publishingDisabledLogged = false;

/** One path's handlers by method. */
type Methods = Partial<Record<'GET' | 'HEAD' | 'PUT', Handler>>;

function dispatch(request: Request, methods: Methods): Promise<Response> {
  const method = request.method;
  const handler = method === 'GET' || method === 'HEAD' || method === 'PUT' ? methods[method] : undefined;
  if (handler !== undefined) return handler();
  return Promise.resolve(problem(405, 'methodNotAllowed', undefined, { allow: Object.keys(methods).join(', ') }));
}

function notFound(): Promise<Response> {
  return Promise.resolve(problem(404, 'notFound'));
}

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const segments = url.pathname.split('/').slice(1);
  const config = configFrom(env);
  const bucket = env.UPDATES;

  const [first, ...rest] = segments;
  if (first === 'manifest' && rest.length === 0) {
    return dispatch(request, { GET: () => serveManifest(request, env, ctx, config) });
  }
  if (first === 'assets' && rest.length === 1 && rest[0] !== undefined) {
    const hash = AssetHash.safeParse(rest[0]);
    if (!hash.success) return notFound();
    const serve = (): Promise<Response> => serveAsset(request, bucket, hash.data);
    return dispatch(request, { GET: serve, HEAD: serve });
  }
  if (first !== 'admin') return notFound();

  // Fail closed until the user sets PUBLISH_TOKEN (wrangler.jsonc). Phones are served either way.
  if (config.publishToken === undefined) {
    if (!publishingDisabledLogged) {
      publishingDisabledLogged = true;
      console.error('updates: PUBLISH_TOKEN is unset or shorter than 32 characters; /admin/* answers 503');
    }
    return problem(503, 'publishingDisabled', 'This server has no publish token yet.');
  }
  // Nothing under /admin answers, not even a 404, without the token.
  if (!(await authorized(request, config.publishToken))) {
    return problem(401, 'unauthorized', undefined, { 'www-authenticate': 'Bearer' });
  }
  const [kind, a, b, c, ...more] = rest;
  if (more.length > 0) return notFound();
  switch (kind) {
    case 'assets':
      if (a === undefined || b !== undefined) return notFound();
      return dispatch(request, { PUT: () => putAsset(request, bucket, a) });
    case 'patches':
      if (a === undefined || b === undefined || c !== undefined) return notFound();
      return dispatch(request, { PUT: () => putPatch(request, bucket, a, b) });
    case 'updates':
    case 'embedded': {
      if (a === undefined || b === undefined) return notFound();
      const runtime = { platform: a, runtime: b };
      if (c === undefined) {
        return dispatch(request, {
          GET: () => (kind === 'updates' ? listUpdates(url, bucket, runtime) : listEmbedded(bucket, runtime)),
        });
      }
      const update = { ...runtime, id: c };
      return dispatch(request, {
        PUT: () =>
          kind === 'updates' ? putUpdate(request, bucket, config, update) : putEmbedded(request, bucket, update),
      });
    }
    case 'pointers': {
      if (a === undefined || b === undefined || c !== undefined) return notFound();
      const runtime = { platform: a, runtime: b };
      return dispatch(request, {
        GET: () => getPointer(bucket, runtime),
        PUT: () => putPointer(request, bucket, config, runtime),
      });
    }
    case 'clients':
      if (a !== undefined) return notFound();
      return dispatch(request, { GET: () => getClients(url, env.DB) });
    default:
      return notFound();
  }
}

export default {
  // `Request`, not the incoming-request type: the tests call it with plain requests too.
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return await route(request, env, ctx);
    } catch (error) {
      console.error('updates: unhandled error', request.method, new URL(request.url).pathname, error);
      return problem(500, 'internal');
    }
  },
} satisfies ExportedHandler<Env>;
