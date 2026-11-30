import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineProject } from 'vitest/config';

// The Worker and EventRoom, tested inside workerd with the real wrangler.jsonc (top level: local bindings).
export default defineProject({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
    }),
  ],
  test: {
    name: 'api',
    include: ['test/**/*.test.ts'],
  },
});
