import { defineProject } from 'vitest/config';

// Plain TypeScript only (logic, formatting, the data layer). React Native components aren't rendered here.
export default defineProject({
  test: {
    name: 'member',
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
