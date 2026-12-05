import { join } from 'node:path';

import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineProject } from 'vitest/config';

// The update Worker, tested inside workerd with its own wrangler.jsonc (top level: local R2 and D1). The secrets are
// test values set here. The tests make their own signing key and certificate (test/fixtures.ts) and pass the
// certificate as SIGNING_CERTIFICATE, which only `local` honours. D1 migrations are applied by test/setup.ts.
// Paths are from this file, so the tests run the same from apps/updates and from the repo root.
export default defineProject(async () => {
  const migrations = await readD1Migrations(join(import.meta.dirname, 'migrations'));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: join(import.meta.dirname, 'wrangler.jsonc') },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            ENVIRONMENT: 'local',
            SIGNING_KEY_ID: 'test-2026',
            PUBLISH_TOKEN: 'test-publish-token-0123456789abcdef0123456789',
          },
        },
      }),
    ],
    test: { name: 'updates', include: ['test/**/*.test.ts'], setupFiles: ['./test/setup.ts'] },
  };
});
