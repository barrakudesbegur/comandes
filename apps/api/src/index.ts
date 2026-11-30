import { app } from './app.ts';

/**
 * The comandes Worker. Everything under /v1 runs here (wrangler.jsonc › assets.run_worker_first); every other path
 * is the customer app's static files.
 */
export { EventRoom } from './room/event-room.ts';

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
