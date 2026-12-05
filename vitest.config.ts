import { defineConfig } from 'vitest/config';

// One run for the whole repo: each workspace is a project with its own config (apps/api runs in workerd).
export default defineConfig({
  test: {
    projects: ['packages/*/vitest.config.ts', 'apps/*/vitest.config.ts', 'scripts/member/vitest.config.ts'],
  },
});
