import { app } from './app.ts';
import { serveHashedAsset } from './http/assets.ts';

/**
 * The comandes Worker. It runs for /v1/* and /assets/* (wrangler.jsonc › assets.run_worker_first); every other path
 * is the customer app's static files. /v1 is the API (app.ts); /assets/* is the customer app's hashed files, or a 404
 * that nothing caches instead of the SPA's index.html (src/http/assets.ts).
 */
export { EventRoom } from './room/event-room.ts';

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) =>
    new URL(request.url).pathname.startsWith('/assets/')
      ? serveHashedAsset(request, env.ASSETS)
      : app.fetch(request, env, ctx),
} satisfies ExportedHandler<Env>;
