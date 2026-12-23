import { Hono } from 'hono';

import type { Caller } from '../auth/caller.ts';
import type { Config } from '../env.ts';
import { fakePageRoute, fakePayRoute } from './paycomet/fake-page.ts';
import { paycometNotificationRoute } from './paycomet/notification.ts';
import { paycometReturnRoute } from './paycomet/return.ts';
import { redsysCheckRoute } from './redsys/check.ts';
import { fakeRedsysPageRoute, fakeRedsysResultRoute } from './redsys/fake-page.ts';
import { redsysNotificationRoute } from './redsys/notification.ts';
import { redsysPayPageRoute } from './redsys/pay-page.ts';
import { redsysReturnRoute } from './redsys/return.ts';
import { stripeWebhook } from './stripe/webhook.ts';

/**
 * W3's raw HTTP routes, outside the contract, mounted at `/v1` by app.ts before the oRPC handler (behind the same
 * request id, per-IP limit and caller resolution). The Stripe webhook needs the raw body for its signature.
 * PAYCOMET's (ADR 0015): its signed notification (a form POST), the customer's return from its page, and the local
 * fake's page (a 404 wherever the fake is off). Redsys's (ADR 0017): comandes' page that posts the signed form to
 * Redsys, its signed notification, the customer's return, and the local fake's page.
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

integrationRoutes.get('/redsys/pay/:ref', (c) => redsysPayPageRoute(c.env, c.req.param('ref')));

integrationRoutes.post('/redsys/notifications', (c) => redsysNotificationRoute(c.env, c.req.raw));

integrationRoutes.get('/redsys/return/:ref/:result', (c) =>
  redsysReturnRoute(c.env, c.req.raw, c.req.param('ref'), c.req.param('result'), (promise) => {
    c.executionCtx.waitUntil(promise);
  }),
);

// The customer's bank, back from its check of a card typed in our own form (ADR 0021): their browser posts it.
integrationRoutes.post('/redsys/check/:ref', (c) =>
  redsysCheckRoute(c.env, c.req.raw, c.req.param('ref'), (promise) => {
    c.executionCtx.waitUntil(promise);
  }),
);

integrationRoutes.post('/redsys/fake/realizarPago', (c) => fakeRedsysPageRoute(c.env, c.req.raw));
integrationRoutes.post('/redsys/fake/realizarPago/result', (c) => fakeRedsysResultRoute(c.env, c.req.raw));
