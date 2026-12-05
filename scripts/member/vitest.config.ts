import { defineProject } from 'vitest/config';

// The release scripts' pure parts: build numbers, manifests and signatures, multipart, the Worker, App Store Connect
// and Play request shapes. Nothing here builds, uploads or reads .secrets/.
export default defineProject({
  test: {
    name: 'scripts-member',
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
