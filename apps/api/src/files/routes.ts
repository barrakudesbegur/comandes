import { Hono } from 'hono';

import type { Caller } from '../auth/caller.ts';
import type { Config } from '../env.ts';
import { ApiProblem } from '../http/problem.ts';
import { ILLUSTRATION_KEY_PATTERN, ILLUSTRATION_PREFIX, mediaTypeOf } from './illustrations.ts';

/**
 * `GET /v1/illustrations/{key}`: an illustration from R2 (the bucket has no public access: files go in and out only
 * through the Worker). `PUT /v1/illustrations/{key}`: an admin uploads one (the raw file as the body). SVGs are
 * served sandboxed, so a script inside one never runs.
 */

const MAX_BYTES = 2 * 1024 * 1024;

export const illustrationRoutes = new Hono<{ Bindings: Env; Variables: { config: Config; caller: Caller } }>();

illustrationRoutes.get('/:key', async (c) => {
  const key = c.req.param('key');
  if (!ILLUSTRATION_KEY_PATTERN.test(key)) throw new ApiProblem('notFound');
  const object = await c.env.FILES.get(`${ILLUSTRATION_PREFIX}${key}`);
  if (object === null) throw new ApiProblem('notFound');
  return new Response(object.body, {
    headers: {
      'content-type': mediaTypeOf(key) ?? 'application/octet-stream',
      'cache-control': 'public, max-age=86400',
      etag: object.httpEtag,
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'cross-origin-resource-policy': 'cross-origin',
    },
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
    throw new ApiProblem('validation', { issues: [{ path: ['key'], message: 'A key like product-cervesa.svg' }] });
  }
  const body = await c.req.arrayBuffer();
  if (body.byteLength === 0 || body.byteLength > MAX_BYTES) {
    throw new ApiProblem('validation', { issues: [{ path: ['body'], message: 'Up to 2 MB' }] });
  }
  await c.env.FILES.put(`${ILLUSTRATION_PREFIX}${key}`, body, { httpMetadata: { contentType: mediaType } });
  return c.body(null, 204);
});
