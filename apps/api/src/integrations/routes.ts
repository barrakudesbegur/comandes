import { Hono } from 'hono';

import type { Caller } from '../auth/caller.ts';
import type { Config } from '../env.ts';
import { fakePageRoute, fakePayRoute } from './paycomet/fake-page.ts';
import { paycometNotificationRoute } from './paycomet/notification.ts';
import { paycometReturnRoute } from './paycomet/return.ts';
import { stripeWebhook } from './stripe/webhook.ts';

/**
 * W3's raw HTTP routes, outside the contract, mounted at `/v1` by app.ts before the oRPC handler (behind the same
 * request id, per-IP limit and caller resolution). The Stripe webhook needs the raw body for its signature.
 * PAYCOMET's (ADR 0015): its signed notification (a form POST), the customer's return from its page, and the local
 * fake's page (a 404 wherever the fake is off).
 */
export const integrationRoutes = new Hono<{ Bindings: Env; Variables: { config: Config; caller: Caller } }>();

integrationRoutes.post('/stripe/webhook', (c) =>
  stripeWebhook(c.env, c.req.raw, (promise) => {
    c.executionCtx.waitUntil(promise);
  }),
);

integrationRoutes.post('/paycomet/notifications', (c) => paycometNotificationRoute(c.env, c.req.raw));

integrationRoutes.get('/paycomet/return/:ref', (c) =>
  paycometReturnRoute(c.env, c.req.raw, c.req.param('ref'), (promise) => {
    c.executionCtx.waitUntil(promise);
  }),
);

integrationRoutes.get('/paycomet/fake/:ref', (c) => fakePageRoute(c.env, c.req.param('ref')));
integrationRoutes.post('/paycomet/fake/:ref', (c) => fakePayRoute(c.env, c.req.param('ref'), c.req.raw));
