import { Hono } from 'hono';

import { ILLUSTRATION_KEY_PATTERN, isHashedIllustrationKey } from '@comandes/domain';

import type { Caller } from '../auth/caller.ts';
import type { Config } from '../env.ts';
import { ApiProblem } from '../http/problem.ts';
import { cacheControlFor, hashedKeyFor, ILLUSTRATION_PREFIX, mediaTypeOf } from './illustrations.ts';

/**
 * `GET /v1/illustrations/{key}`: an illustration from R2 (the bucket has no public access: files go in and out only
 * through the Worker). A hashed key (`product-xarrup.3f9a1c0b7d22.svg`) is cached for a year, immutable: it names
 * one file for good. A legacy one (`product-xarrup.svg`) is `no-cache`: kept, but checked with its ETag every time
 * (a 304 when it's the same). SVGs are served sandboxed, so a script inside one never runs.
 *
 * `PUT /v1/illustrations/{key}`: an admin uploads one (the raw file as the body). A hashed key must be its body's
 * hash; the same file again is a harmless 204. Uploading tells no menu: what shows a drawing names it by key, so a
 * new drawing reaches the menus when its product (or category) is saved naming the new key.
 */

const MAX_BYTES = 2 * 1024 * 1024;

const HEADERS = {
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'cross-origin-resource-policy': 'cross-origin',
} as const;

export const illustrationRoutes = new Hono<{ Bindings: Env; Variables: { config: Config; caller: Caller } }>();

illustrationRoutes.get('/:key', async (c) => {
  const key = c.req.param('key');
  if (!ILLUSTRATION_KEY_PATTERN.test(key)) throw new ApiProblem('notFound');
  // R2 answers the condition: the object without its body when the ETag matches.
  const conditional = new Headers();
  const ifNoneMatch = c.req.header('if-none-match');
  if (ifNoneMatch !== undefined) conditional.set('if-none-match', ifNoneMatch);
  const object = await c.env.FILES.get(`${ILLUSTRATION_PREFIX}${key}`, { onlyIf: conditional });
  if (object === null) throw new ApiProblem('notFound');
  const headers = { ...HEADERS, 'cache-control': cacheControlFor(key), etag: object.httpEtag };
  if (!('body' in object)) return new Response(null, { status: 304, headers });
  return new Response(object.body, {
    headers: { ...headers, 'content-type': mediaTypeOf(key) ?? 'application/octet-stream' },
  });
});

illustrationRoutes.put('/:key', async (c) => {
  const { credential } = c.get('caller');
  if (credential.kind !== 'session') throw new ApiProblem('unauthorized');
  if (!credential.account.admin || credential.device.kind === 'shared') {
    throw new ApiProblem('forbidden', { action: 'catalog.edit' });
  }
  const key = c.req.param('key');
  const mediaType = mediaTypeOf(key);
  if (!ILLUSTRATION_KEY_PATTERN.test(key) || mediaType === undefined) {
    throw new ApiProblem('validation', {
      issues: [{ path: ['key'], message: 'A key like product-cervesa.3f9a1c0b7d22.svg' }],
    });
  }
  const body = await c.req.arrayBuffer();
  if (body.byteLength === 0 || body.byteLength > MAX_BYTES) {
    throw new ApiProblem('validation', { issues: [{ path: ['body'], message: 'Up to 2 MB' }] });
  }
  if (isHashedIllustrationKey(key) && (await hashedKeyFor(key, body)) !== key) {
    throw new ApiProblem('validation', {
      issues: [{ path: ['key'], message: 'The hash must be the file’s: the first 12 hex characters of its SHA-256' }],
    });
  }
  await c.env.FILES.put(`${ILLUSTRATION_PREFIX}${key}`, body, { httpMetadata: { contentType: mediaType } });
  return c.body(null, 204);
});
