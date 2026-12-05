import type { D1Migration } from 'cloudflare:test';

declare global {
  /** The local-only certificate override (src/env.ts): the tests pass their own certificate. */
  interface Env {
    SIGNING_CERTIFICATE?: string;
  }
  namespace Cloudflare {
    interface Env {
      /** Set by vitest.config.ts: the D1 migrations, applied by test/setup.ts. */
      TEST_MIGRATIONS: D1Migration[];
      /** A secret, so not in wrangler.jsonc (and not typed by `wrangler types`); vitest.config.ts sets a test value. */
      PUBLISH_TOKEN?: string;
    }
  }
}
