import { Hono } from 'hono';

/**
 * The comandes Worker. Everything under /v1 runs here (wrangler.jsonc › assets.run_worker_first); every other
 * path is the customer app's static files.
 */
export { EventRoom } from './event-room.ts';

const app = new Hono<{ Bindings: Env }>().basePath('/v1');

app.get('/health', (c) => c.json({ status: 'ok' }));

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
