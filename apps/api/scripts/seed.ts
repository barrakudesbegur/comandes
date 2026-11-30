// Loads the test data into a running API: `npm run seed:local -w @comandes/api` or `npm run seed:staging -w …`
// (add `-- --rotate-quina-secrets` to rotate quina's proof key and webhook signing secret).
// - local: applies the D1 migrations, starts `wrangler dev` on :8787 if nothing answers there, seeds, stops it;
//   the token is SEED_TOKEN in apps/api/.dev.vars.
// - staging: https://comandes-staging.barrakudesbegur.org; the token is in .secrets/seed-staging-token.
// It sends the illustrations and icons from design/, and writes what quina needs (event and entry ids, the keys, the
// webhook endpoint) to .secrets/quina-<env>.json, which git ignores. Secrets never go to stdout. Each secret (`csk_`,
// `cpr_`, `whsec_`) comes back only when it's made or rotated; a rerun merges into the file, keeping the ones there
// while they still belong to the same client and endpoint.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

/** What the seed endpoint answers (src/seed/run.ts), as far as this script reads it. */
const SeedResult = z.looseObject({
  apiClient: z.looseObject({ id: z.string(), secretKey: z.string().optional(), proofKey: z.string().optional() }),
  webhook: z.looseObject({ id: z.string(), secret: z.string().optional() }).optional(),
  events: z.array(z.looseObject({ name: z.string(), id: z.string() })),
  catalog: z.record(z.string(), z.number()).optional(),
  menus: z.array(z.looseObject({ event: z.string() }).catchall(z.number())).optional(),
});

/** The handoff file a previous run wrote (older ones have no webhook). */
const Handoff = z.looseObject({
  apiClient: z.looseObject({ id: z.string(), secretKey: z.string().optional(), proofKey: z.string().optional() }),
  webhook: z.looseObject({ id: z.string(), secret: z.string().optional() }).optional(),
});

const [environment, ...flags] = process.argv.slice(2);
const unknown = flags.filter((flag) => flag !== '--rotate-quina-secrets');
if ((environment !== 'local' && environment !== 'staging') || unknown.length > 0) {
  process.stderr.write('Usage: node scripts/seed.ts local|staging [--rotate-quina-secrets]\n');
  process.exit(2);
}
const rotateQuinaSecrets = flags.includes('--rotate-quina-secrets');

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

/** The handoff file a previous run wrote, if there is one and it reads. */
function readHandoff(target: string): z.output<typeof Handoff> | undefined {
  if (!existsSync(target)) return undefined;
  const previous = Handoff.safeParse(JSON.parse(readFileSync(target, 'utf8')));
  return previous.success ? previous.data : undefined;
}

/**
 * The new answer over the previous file: values only the file has survive, and its secrets too while they belong to
 * the same client (`csk_`, `cpr_`) and the same endpoint (`whsec_`).
 */
function merge(previous: z.output<typeof Handoff> | undefined, result: z.output<typeof SeedResult>) {
  const sameClient = previous?.apiClient.id === result.apiClient.id;
  const sameEndpoint = sameClient && result.webhook !== undefined && previous.webhook?.id === result.webhook.id;
  const { webhook: _previousWebhook, ...previousRest } = previous ?? {};
  return {
    ...previousRest,
    ...result,
    apiClient: { ...(sameClient ? previous.apiClient : {}), ...result.apiClient },
    // Locally there's no webhook endpoint (quina's URL is its production cloud), so none in the file either.
    ...(result.webhook === undefined
      ? {}
      : { webhook: { ...(sameEndpoint ? previous.webhook : {}), ...result.webhook } }),
  };
}

const target = join(secrets, `quina-${environment}.json`);
const child = environment === 'local' ? await startLocal() : undefined;
try {
  const previous = readHandoff(target);
  const response = await fetch(`${base}/v1/internal/seed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'comandes-seed-token': readToken() },
    body: JSON.stringify({
      files: illustrations(),
      issueSecretKey: previous?.apiClient.secretKey === undefined,
      rotateQuinaSecrets,
    }),
  });
  if (!response.ok) throw new Error(`The seed failed: ${String(response.status)} ${await response.text()}`);
  const result = SeedResult.parse(await response.json());
  const handoff = merge(previous, result);
  mkdirSync(secrets, { recursive: true });
  writeFileSync(target, `${JSON.stringify(handoff, null, 2)}\n`, { mode: 0o600 });
  say(`Seeded ${environment}: ${result.events.map((event) => `${event.name} (${event.id})`).join(', ')}`);
  // What changed: the catalog, then each event's menu (a rerun after a change to src/seed/quina.ts updates both).
  const counts = (values: Record<string, unknown>) =>
    Object.entries(values)
      .filter(([, value]) => typeof value === 'number')
      .map(([name, value]) => `${String(value)} ${name}`)
      .join(', ');
  if (result.catalog !== undefined) say(`Catalog: ${counts(result.catalog)}`);
  for (const menu of result.menus ?? []) say(`Menu ${menu.event}: ${counts(menu)}`);
  // Which secrets are new, by name only: their values stay in the file.
  const fresh = [
    ...(result.apiClient.secretKey === undefined ? [] : ['secret key']),
    ...(result.apiClient.proofKey === undefined ? [] : ['proof key']),
    ...(result.webhook?.secret === undefined ? [] : ['webhook signing secret']),
  ];
  if (fresh.length > 0) say(`New: ${fresh.join(', ')}`);
  const missing = [
    ...(handoff.apiClient.proofKey === undefined ? ['proof key'] : []),
    ...(environment !== 'local' && handoff.webhook?.secret === undefined ? ['webhook signing secret'] : []),
  ];
  if (missing.length > 0) say(`Not in the file: ${missing.join(', ')}. Run again with --rotate-quina-secrets.`);
  say(`quina's ids and keys: ${target}`);
} finally {
  child?.kill();
}
