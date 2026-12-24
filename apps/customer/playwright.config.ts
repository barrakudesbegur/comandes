import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests of the customer app and the ready board against the msw mock (`vite --mode mock`), on a phone-
 * sized Chrome and a TV-sized one. W12 moves them to the repo's e2e/ later. Run: `npm run e2e -w @comandes/customer`.
 */
const PORT = 5174;

export default defineConfig({
  testDir: 'e2e',
  // Traces of failures go under node_modules, which every ignore file already skips.
  outputDir: 'node_modules/.cache/playwright',
  fullyParallel: true,
  forbidOnly: process.env['CI'] !== undefined,
  retries: process.env['CI'] === undefined ? 0 : 1,
  reporter: process.env['CI'] === undefined ? 'list' : 'github',
  use: {
    baseURL: `http://localhost:${String(PORT)}`,
    channel: 'chrome',
    locale: 'ca-ES',
    timezoneId: 'Europe/Madrid',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'phone',
      testMatch: /(?:order|stock|price-label|bring|paycomet|pay-first|update|saved-card|card-form)\.spec\.ts/u,
      use: { ...devices['Pixel 7'], channel: 'chrome' },
    },
    {
      name: 'tv',
      testMatch: /ready-board\.spec\.ts/u,
      use: { viewport: { width: 1920, height: 1080 }, channel: 'chrome' },
    },
  ],
  webServer: {
    // `--bypass-lock`: a developer's own `vite` on 5173 may be running alongside.
    command: `npx vite --mode mock --port ${String(PORT)} --strictPort --bypass-lock`,
    url: `http://localhost:${String(PORT)}/quina-2026`,
    reuseExistingServer: process.env['CI'] === undefined,
    timeout: 60_000,
  },
});
