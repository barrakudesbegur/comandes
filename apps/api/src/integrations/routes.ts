import { Hono } from 'hono';

import type { Caller } from '../auth/caller.ts';
import type { Config } from '../env.ts';
import { stripeWebhook } from './stripe/webhook.ts';

/**
 * W3's raw HTTP routes, outside the contract, mounted at `/v1` by app.ts before the oRPC handler (behind the same
 * request id, per-IP limit and caller resolution). The Stripe webhook needs the raw body for its signature.
 */
export const integrationRoutes = new Hono<{ Bindings: Env; Variables: { config: Config; caller: Caller } }>();

integrationRoutes.post('/stripe/webhook', (c) =>
  stripeWebhook(c.env, c.req.raw, (promise) => {
    c.executionCtx.waitUntil(promise);
  }),
);
