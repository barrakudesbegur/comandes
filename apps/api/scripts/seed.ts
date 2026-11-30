// Loads the test data into a running API: `npm run seed:local -w @comandes/api` or `npm run seed:staging -w …`.
// - local: applies the D1 migrations, starts `wrangler dev` on :8787 if nothing answers there, seeds, stops it;
//   the token is SEED_TOKEN in apps/api/.dev.vars.
// - staging: https://comandes-staging.barrakudesbegur.org; the token is in .secrets/seed-staging-token.
// It sends the illustrations and icons from design/, and writes what quina needs (event and entry ids, the keys) to
// .secrets/quina-<env>.json, which git ignores. The secret key comes back only when the client is new; a rerun keeps
// the one already in the file.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

/** What the seed endpoint answers (src/seed/run.ts), as far as this script reads it. */
const SeedResult = z.looseObject({
  apiClient: z.looseObject({ id: z.string(), secretKey: z.string().optional() }),
  events: z.array(z.looseObject({ name: z.string(), id: z.string() })),
});

const environment = process.argv[2];
if (environment !== 'local' && environment !== 'staging') {
  process.stderr.write('Usage: node scripts/seed.ts local|staging\n');
  process.exit(2);
}

const api = join(import.meta.dirname, '..');
const root = join(api, '..', '..');
const secrets = join(root, '.secrets');
const base = environment === 'local' ? 'http://localhost:8787' : 'https://comandes-staging.barrakudesbegur.org';

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function readToken(): string {
  if (environment === 'local') {
    const vars = readFileSync(join(api, '.dev.vars'), 'utf8');
    const match = /^SEED_TOKEN=(.+)$/mu.exec(vars);
    if (match?.[1] === undefined) throw new Error('No SEED_TOKEN in apps/api/.dev.vars (copy .dev.vars.example)');
    return match[1].trim();
  }
  return readFileSync(join(secrets, 'seed-staging-token'), 'utf8').trim();
}

function illustrations(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const folder of ['illustrations', 'icons']) {
    const dir = join(root, 'design', folder);
    for (const name of readdirSync(dir)) {
      if (name.endsWith('.svg')) files[name] = readFileSync(join(dir, name), 'utf8');
    }
  }
  return files;
}

async function healthy(): Promise<boolean> {
  try {
    return (await fetch(`${base}/v1/health`)).ok;
  } catch {
    return false;
  }
}

async function startLocal(): Promise<ChildProcess | undefined> {
  execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local'], { cwd: api, stdio: 'inherit' });
  if (await healthy()) return undefined;
  say('Starting wrangler dev on :8787…');
  const child = spawn('npx', ['wrangler', 'dev', '--port', '8787'], { cwd: api, stdio: 'ignore' });
  for (let attempt = 0; attempt < 120; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (await healthy()) return child;
  }
  child.kill();
  throw new Error('wrangler dev did not start');
}

/** Whether the handoff file already holds the client's secret key (otherwise the seed issues a new one). */
function haveSecretKey(target: string): boolean {
  if (!existsSync(target)) return false;
  const previous = SeedResult.safeParse(JSON.parse(readFileSync(target, 'utf8')));
  return previous.success && previous.data.apiClient.secretKey !== undefined;
}

const child = environment === 'local' ? await startLocal() : undefined;
try {
  const response = await fetch(`${base}/v1/internal/seed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'comandes-seed-token': readToken() },
    body: JSON.stringify({
      files: illustrations(),
      issueSecretKey: !haveSecretKey(join(secrets, `quina-${environment}.json`)),
    }),
  });
  if (!response.ok) throw new Error(`The seed failed: ${String(response.status)} ${await response.text()}`);
  const result = SeedResult.parse(await response.json());
  const target = join(secrets, `quina-${environment}.json`);
  mkdirSync(secrets, { recursive: true });
  if (result.apiClient.secretKey === undefined && existsSync(target)) {
    const previous = SeedResult.safeParse(JSON.parse(readFileSync(target, 'utf8')));
    if (
      previous.success &&
      previous.data.apiClient.id === result.apiClient.id &&
      previous.data.apiClient.secretKey !== undefined
    ) {
      result.apiClient.secretKey = previous.data.apiClient.secretKey;
    }
  }
  writeFileSync(target, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  say(`Seeded ${environment}: ${result.events.map((event) => `${event.name} (${event.id})`).join(', ')}`);
  say(`quina's ids and keys: ${target}`);
} finally {
  child?.kill();
}
