/**
 * Content-hashed files (Vite's `/assets/*` in the customer app, Expo's `/_expo/static/*` and `/assets/*` in the
 * member web build): the file, or a 404 that nothing caches.
 *
 * Why the Worker runs for them (wrangler.jsonc › assets.run_worker_first): the assets' SPA fallback answers every
 * unknown path with index.html and 200, and `_headers` gives that answer the hashed paths' `immutable` Cache-Control.
 * A bundle name that isn't there (an old one, or a new one asked of an old version during a deploy) was then HTML
 * cached for a year under a JS URL, and the app stayed blank (docs/ops/deploy.md › Hashed assets). A hashed file is
 * never HTML, so an HTML answer is the fallback.
 */

/** The ASSETS binding, as far as this needs it (the tests pass a fake). */
export interface AssetFetcher {
  fetch: (request: Request) => Promise<Response>;
}

export async function serveHashedAsset(request: Request, assets: AssetFetcher): Promise<Response> {
  const response = await assets.fetch(request);
  if (response.status === 304) {
    // A 304 says nothing of what the file is: it could confirm a cached index.html. Ask again, without validators.
    const probe = await assets.fetch(new Request(request.url, { method: 'HEAD' }));
    return isFile(probe) ? response : notFound();
  }
  return isFile(response) ? response : notFound();
}

function isFile(response: Response): boolean {
  const type = response.headers.get('content-type') ?? '';
  return response.status < 400 && !type.startsWith('text/html');
}

/** Never cached, so the next request (after the deploy, or a reload) finds the file. */
function notFound(): Response {
  return new Response('Not found\n', {
    status: 404,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'text/plain; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    },
  });
}
