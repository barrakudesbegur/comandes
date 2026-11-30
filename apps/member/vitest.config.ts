import { fileURLToPath } from 'node:url';

import { defineProject } from 'vitest/config';

// Plain TypeScript only (logic, formatting, the data layer). React Native components aren't rendered here, so the
// modules under test keep React Native out of their imports (e.g. api/mutation-core.ts, api/live-apply.ts).
export default defineProject({
  resolve: {
    alias: [{ find: /^@\/(.*)$/u, replacement: `${fileURLToPath(new URL('src', import.meta.url))}/$1` }],
  },
  define: {
    __DEV__: 'true',
  },
  test: {
    name: 'member',
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
