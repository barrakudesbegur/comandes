import { join } from 'node:path';

import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineProject } from 'vitest/config';

// The Worker and EventRoom, tested inside workerd with the real wrangler.jsonc (top level: local bindings). The
// secrets are test values set here, so the tests never read .dev.vars. D1 migrations are applied by test/setup.ts.
// Paths are from this file, so the tests run the same from apps/api and from the repo root.
const TEST_ACCESS_ISSUER = 'https://access.test/cdn-cgi/access/sso/oidc/test-client';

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
            PUBLIC_ORIGIN: 'http://localhost:8787',
            MEMBER_WEB_ORIGINS: 'http://localhost:8081',
            TAP_TO_PAY_PLATFORMS: 'android,ios',
            SESSION_PEPPER: 'test-session-pepper-0123456789abcdef',
            PIN_PEPPER: 'test-pin-pepper-0123456789abcdef0123',
            ACCESS_OIDC_ISSUER: TEST_ACCESS_ISSUER,
            ACCESS_OIDC_CLIENT_ID: 'test-client',
            STRIPE_SECRET_KEY: 'disabled',
            STRIPE_PUBLISHABLE_KEY: 'disabled',
            STRIPE_PAYMENT_METHOD_CONFIGURATION: 'pmc_TestSandbox1',
            STRIPE_WEBHOOK_SECRET: 'disabled',
            // A test terminal: PAYCOMET is on, and the tests replace its calls with a fake (test/paycomet-fixtures.ts).
            PAYCOMET_API_TOKEN: 'test-paycomet-api-token',
            PAYCOMET_TERMINAL: '91234',
            PAYCOMET_ACCOUNT_CODE: 'test-account-code',
            PAYCOMET_PASSWORD: 'test-paycomet-password',
            PAYCOMET_LIVEMODE: 'false',
            // Redsys's public test terminal (pagosonline.redsys.es › Tarjetas y entornos de prueba): Redsys is set up, so
            // events without a provider of their own default to it (ADR 0017), and the signature code runs on Redsys's
            // own key. test/setup.ts replaces its calls with a quiet fake (test/redsys-fixtures.ts).
            REDSYS_MERCHANT_CODE: '999008881',
            REDSYS_TERMINAL: '1',
            REDSYS_SECRET_KEY: 'sq7HjrUOBfKmC576ILgskD5srU870gJ7',
            REDSYS_LIVEMODE: 'false',
            REDSYS_SAVED_CARDS: 'on',
            REDSYS_LOW_VALUE_EXEMPTION: 'on',
            REDSYS_CARD_FORM: 'on',
            VAPID_PUBLIC_KEY: 'disabled',
            VAPID_PRIVATE_KEY: 'disabled',
            VAPID_SUBJECT: 'disabled',
            GOOGLE_SERVICE_ACCOUNT_KEY: 'disabled',
            GOOGLE_SHARED_DRIVE_ID: 'disabled',
            GOOGLE_SHEETS_TEMPLATE_ID: 'disabled',
            APNS_PRIVATE_KEY: 'disabled',
            FCM_SERVICE_ACCOUNT: 'disabled',
            SEED_TOKEN: 'test-seed-token-0123456789abcdef0123',
            REVIEW_SIGN_IN_PASSWORD: 'test-review-password-0123456789abcdef',
          },
        },
      }),
    ],
    test: {
      name: 'api',
      include: ['test/**/*.test.ts'],
      setupFiles: ['./test/setup.ts'],
    },
  };
});
