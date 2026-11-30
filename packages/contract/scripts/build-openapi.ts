// Writes openapi.json (OpenAPI 3.1) and openapi-3.2.json (the same, with SSE event schemas as `itemSchema`) from the
// contract: `npm run build -w @comandes/contract`. test/openapi.test.ts fails if the committed files are stale.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { buildOpenApi, toOpenApi32 } from '../src/openapi.ts';

const document = await buildOpenApi();
const targets = [
  [fileURLToPath(new URL('../openapi.json', import.meta.url)), document],
  [fileURLToPath(new URL('../openapi-3.2.json', import.meta.url)), toOpenApi32(document)],
] as const;
for (const [target, content] of targets) {
  writeFileSync(target, `${JSON.stringify(content, null, 2)}\n`);
}
// Format them like every other file in the repo, so `npm run format:check` stays green.
execFileSync(
  'npx',
  ['--no-install', 'prettier', '--log-level', 'warn', '--write', ...targets.map(([target]) => target)],
  {
    stdio: 'inherit',
  },
);
for (const [target] of targets) console.log(`Wrote ${target}`);
