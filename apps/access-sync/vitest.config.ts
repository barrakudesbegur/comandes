import { join } from 'node:path';

import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineProject } from 'vitest/config';

// The access-sync Worker, tested inside workerd with its own wrangler.jsonc. Its secrets are test values set here;
// Cloudflare's API is stubbed at the fetch level in the tests.
export default defineProject({
  plugins: [
    cloudflareTest({
      // From this file, so the tests run the same from apps/access-sync and from the repo root.
      wrangler: { configPath: join(import.meta.dirname, 'wrangler.jsonc') },
      miniflare: {
        bindings: {
          ENVIRONMENT: 'local',
          ZERO_TRUST_API_TOKEN: 'test-token',
          ZERO_TRUST_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
          ZERO_TRUST_LIST_ID: 'a19172ac-fea3-46f2-a561-9e96501fe82e',
        },
      },
    }),
  ],
  test: { name: 'access-sync', include: ['test/**/*.test.ts'] },
});
