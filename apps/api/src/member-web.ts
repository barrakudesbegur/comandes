import { serveHashedAsset } from './http/assets.ts';

/**
 * The member web build's Worker (apps/member-web/wrangler.jsonc › main). It lives here so it's typechecked, linted and
 * tested with the API. It runs only for the hashed paths (assets.run_worker_first there): their file, or a 404 that
 * nothing caches instead of the SPA's index.html (src/http/assets.ts). Everything else, and the `_headers` with the
 * CSP, stays Cloudflare's static assets.
 */

export interface MemberWebEnv {
  readonly ASSETS: Fetcher;
}

/** The paths apps/member-web/wrangler.jsonc sends here, and scripts/deploy.ts marks immutable. */
export const MEMBER_WEB_HASHED_PREFIXES = ['/_expo/static/', '/assets/'] as const;

export default {
  fetch: (request: Request, env: MemberWebEnv) => {
    const { pathname } = new URL(request.url);
    return MEMBER_WEB_HASHED_PREFIXES.some((prefix) => pathname.startsWith(prefix))
      ? serveHashedAsset(request, env.ASSETS)
      : env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<MemberWebEnv>;
