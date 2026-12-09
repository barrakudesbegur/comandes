import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';

import { quietRedsys } from './redsys-fixtures.ts';

// Every test file starts from the migrated schema. applyD1Migrations skips migrations already applied.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// Redsys is set up (vitest.config.ts › bindings), so events without a provider of their own pay on Redsys's page, the
// default (ADR 0017), as on an environment with Redsys's secrets. Its calls go to a quiet fake: workerd can't reach
// Redsys, and nothing here should try.
quietRedsys();
