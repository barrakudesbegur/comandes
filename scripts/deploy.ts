/**
 * Deploys comandes to Cloudflare (docs/ops/deploy.md). Through the root scripts:
 *
 *   npm run deploy:staging · npm run deploy:production                          the API Worker and the customer app
 *   npm run deploy:member-web:staging · npm run deploy:member-web:production    the member app's web build
 *   npm run deploy:guard                                                         only the open-event check
 *
 * or directly: `node scripts/deploy.ts <api|member-web|all|guard> <staging|production> [--dry-run] [--allow-dirty]`.
 *
 * - api: builds the customer app, applies the D1 migrations remotely, then `wrangler deploy --env <env>` (apps/api).
 * - member-web: exports the member app for the web against that environment's API, writes its security headers,
 *   then deploys the assets-only Worker in apps/member-web.
 * - Production refuses while an event is open ("No deploys while an event is open"). The guard asks D1 for the same
 *   rows `GET /v1/events?status=open` returns, through wrangler, so it needs no member session and works in CI.
 *   It fails closed: if it can't tell, it refuses.
 * - Production also refuses a working tree with uncommitted changes, so every version names a commit
 *   (`--allow-dirty` skips that check).
 * - `--dry-run` builds everything and runs `wrangler deploy --dry-run`: no guard, no migrations, no upload. CI runs it.
 *
 * Auth: wrangler's OAuth on a laptop (`npx wrangler login`), or CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in CI.
 */
import { spawnSync, type SpawnSyncReturns, type StdioOptions } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const ROOT = join(import.meta.dirname, '..');
const API_DIR = join(ROOT, 'apps', 'api');
const MEMBER_WEB_CONFIG = join(ROOT, 'apps', 'member-web', 'wrangler.jsonc');
const MEMBER_WEB_DIST = join(ROOT, 'apps', 'member-web', 'dist');
const WRANGLER = join(ROOT, 'node_modules', '.bin', 'wrangler');

const TARGETS = ['api', 'member-web', 'all', 'guard'] as const;
type Target = (typeof TARGETS)[number];

const ENVIRONMENTS = ['staging', 'production'] as const;
type Environment = (typeof ENVIRONMENTS)[number];

/** Each environment's public origins (docs/ops/infra.md › Cloudflare: hostnames). */
const ORIGINS: Readonly<Record<Environment, { readonly api: string; readonly memberWeb: string }>> = {
  staging: {
    api: 'https://comandes-staging.barrakudesbegur.org',
    memberWeb: 'https://equip-comandes-staging.barrakudesbegur.org',
  },
  production: {
    api: 'https://comandes.barrakudesbegur.org',
    memberWeb: 'https://equip-comandes.barrakudesbegur.org',
  },
};

/**
 * The app stores' demo event (ADR 0009; `DEMO_EVENT_SLUG` in apps/api/src/auth/review.ts): open while a review may
 * come, with nobody working at it, so the guard doesn't count it. `GET /v1/health` › `openEvents` leaves it out too.
 */
const DEMO_EVENT_SLUG = 'demostracio';

/** Set to the open events' slugs (comma-separated) to deploy production anyway. Emergencies only (deploy.md). */
const OVERRIDE_VARIABLE = 'COMANDES_DEPLOY_DURING_EVENT';

class DeployError extends Error {
  override readonly name = 'DeployError';
}

interface Options {
  readonly dryRun: boolean;
  readonly allowDirty: boolean;
}

interface OpenEvent {
  readonly slug: string;
  readonly name: string;
}

// Processes ------------------------------------------------------------------------------------------------------

interface RunOptions {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
}

function display(command: string, args: readonly string[]): string {
  return [command === WRANGLER ? 'wrangler' : command, ...args].join(' ');
}

function ensureSucceeded(command: string, args: readonly string[], result: SpawnSyncReturns<unknown>): void {
  if (result.error !== undefined) throw new DeployError(`${command} didn't start: ${result.error.message}`);
  if (result.status === 0) return;
  throw new DeployError(`${display(command, args)} failed (exit ${String(result.status)}).`);
}

/** Runs a command with the terminal attached (wrangler may prompt), and throws if it fails. */
function run(command: string, args: readonly string[], options: RunOptions = {}): void {
  console.log(`\n$ ${display(command, args)}`);
  const cwd = options.cwd ?? ROOT;
  const result = spawnSync(command, args, { cwd, env: options.env ?? process.env, stdio: 'inherit' });
  ensureSucceeded(command, args, result);
}

/** Runs a command and returns its standard output. Its standard error still reaches the terminal. */
function capture(command: string, args: readonly string[], options: RunOptions = {}): string {
  const cwd = options.cwd ?? ROOT;
  const stdio: StdioOptions = ['inherit', 'pipe', 'inherit'];
  const result = spawnSync(command, args, { cwd, env: options.env ?? process.env, stdio, encoding: 'utf8' });
  ensureSucceeded(command, args, result);
  return result.stdout;
}

// Git ------------------------------------------------------------------------------------------------------------

interface Revision {
  readonly commit: string;
  readonly subject: string;
  readonly dirty: boolean;
}

function revision(): Revision {
  const git = (...args: string[]): string => capture('git', args).trim();
  return {
    commit: git('rev-parse', '--short=12', 'HEAD'),
    subject: git('log', '-1', '--format=%s'),
    dirty: git('status', '--porcelain') !== '',
  };
}

/** `--tag` and `--message` for `wrangler deploy`, so `wrangler deployments list` shows which commit each version is. */
function versionFlags(rev: Revision): string[] {
  const tag = rev.dirty ? `${rev.commit}-dirty` : rev.commit;
  return ['--tag', tag, '--message', `${tag}: ${rev.subject}`.slice(0, 100)];
}

// The guard ------------------------------------------------------------------------------------------------------

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

/** One statement through `wrangler d1 execute --remote --json`, against the environment's `DB`: its rows. */
function d1Rows(environment: Environment, sql: string): readonly unknown[] {
  const stdout = capture(
    WRANGLER,
    ['d1', 'execute', 'DB', '--remote', '--env', environment, '--json', '--command', sql],
    {
      cwd: API_DIR,
    },
  );
  const start = stdout.indexOf('[');
  if (start === -1) throw new DeployError(`wrangler d1 execute printed no JSON:\n${stdout}`);
  const parsed: unknown = JSON.parse(stdout.slice(start));
  const first: unknown = Array.isArray(parsed) ? parsed[0] : undefined;
  if (!isRecord(first) || first['success'] !== true || !Array.isArray(first['results'])) {
    throw new DeployError(`wrangler d1 execute answered something unexpected:\n${stdout}`);
  }
  return first['results'];
}

function toOpenEvent(row: unknown): OpenEvent {
  if (!isRecord(row) || typeof row['slug'] !== 'string' || typeof row['name'] !== 'string') {
    throw new DeployError(`An events row without a slug and a name: ${JSON.stringify(row)}`);
  }
  return { slug: row['slug'], name: row['name'] };
}

/** The events open in that environment. Before the first migration there's no `events` table, so none is open. */
function openEvents(environment: Environment): readonly OpenEvent[] {
  const tables = d1Rows(environment, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'events'");
  if (tables.length === 0) return [];
  return d1Rows(environment, "SELECT slug, name FROM events WHERE status = 'open' ORDER BY slug")
    .map(toOpenEvent)
    .filter((event) => event.slug !== DEMO_EVENT_SLUG);
}

/** "No deploys while an event is open": a deploy restarts the EventRoom and mixes code versions for a few minutes. */
function guard(environment: Environment): void {
  console.log(`\nGuard: is an event open on ${environment}?`);
  let open: readonly OpenEvent[];
  try {
    open = openEvents(environment);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new DeployError(`The guard couldn't read the open events, so it refuses to deploy.\n${reason}`);
  }
  if (open.length === 0) {
    console.log('Guard: no event is open.');
    return;
  }
  const slugs = open.map((event) => event.slug).join(',');
  const names = open.map((event) => `${event.name} (${event.slug})`).join(', ');
  if (process.env[OVERRIDE_VARIABLE] === slugs) {
    console.warn(`\n!!! ${names} is open. Deploying anyway, because ${OVERRIDE_VARIABLE}=${slugs}. !!!\n`);
    return;
  }
  throw new DeployError(
    `${names} is open on ${environment}. No deploys while an event is open.\n` +
      'Close the event first. In an emergency, read docs/ops/deploy.md › Emergencies (rollback is usually better).',
  );
}

// The member app's web build ---------------------------------------------------------------------------------------

/**
 * The `_headers` file of the assets-only Worker: a strict CSP that allows only this environment's API, plus HSTS and
 * no framing. No `Cross-Origin-Opener-Policy`: sign-in runs in a popup through Access, and COOP would cut it off
 * from the page that opened it.
 */
function memberWebHeaders(environment: Environment): string {
  const { api } = ORIGINS[environment];
  const socket = api.replace(/^https:/u, 'wss:');
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    // react-native-web and expo-font insert <style> elements at runtime.
    "style-src 'self' 'unsafe-inline'",
    // Illustrations come from the API's origin; QR codes and previews are data: or blob: URLs; members' Google
    // profile photos from Google's photo hosts (the API keeps only those: apps/api/src/auth/access.ts).
    `img-src 'self' data: blob: ${api} https://*.googleusercontent.com`,
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    `connect-src 'self' ${api} ${socket}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
  const lines = [
    '# Written by scripts/deploy.ts for this deploy. Rules apply in order (docs/ops/deploy.md › The member web build).',
    '/_expo/static/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '/assets/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '/*',
    `  Content-Security-Policy: ${csp}`,
    '  Strict-Transport-Security: max-age=63072000; includeSubDomains',
    '  X-Frame-Options: DENY',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: no-referrer',
    '  Cross-Origin-Resource-Policy: same-origin',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=()',
    '  X-Robots-Tag: noindex, nofollow',
  ];
  return `${lines.join('\n')}\n`;
}

function deployMemberWeb(environment: Environment, options: Options, rev: Revision): void {
  run(
    'npm',
    ['run', 'export:web', '--workspace', '@comandes/member', '--', '--output-dir', MEMBER_WEB_DIST, '--clear'],
    { env: { ...process.env, EXPO_PUBLIC_API_ORIGIN: ORIGINS[environment].api } },
  );
  writeFileSync(join(MEMBER_WEB_DIST, '_headers'), memberWebHeaders(environment));
  // Expo's export metadata isn't needed by browsers.
  writeFileSync(join(MEMBER_WEB_DIST, '.assetsignore'), 'metadata.json\n');
  run(WRANGLER, [
    'deploy',
    '--config',
    MEMBER_WEB_CONFIG,
    '--env',
    environment,
    ...versionFlags(rev),
    ...(options.dryRun ? ['--dry-run'] : []),
  ]);
  if (!options.dryRun) console.log(`\nThe member web build is live at ${ORIGINS[environment].memberWeb}`);
}

// The API Worker ---------------------------------------------------------------------------------------------------

function deployApi(environment: Environment, options: Options, rev: Revision): void {
  run('npm', ['run', 'build', '--workspace', '@comandes/customer']);
  // Before the new code, so it never meets an old schema. Migrations must therefore keep the old code working.
  if (!options.dryRun) {
    run(WRANGLER, ['d1', 'migrations', 'apply', 'DB', '--remote', '--env', environment], { cwd: API_DIR });
  }
  run(WRANGLER, ['deploy', '--env', environment, ...versionFlags(rev), ...(options.dryRun ? ['--dry-run'] : [])], {
    cwd: API_DIR,
  });
  if (!options.dryRun) console.log(`\nThe API and the customer app are live at ${ORIGINS[environment].api}`);
}

// Main -------------------------------------------------------------------------------------------------------------

function isTarget(value: string | undefined): value is Target {
  return TARGETS.some((target) => target === value);
}

function isEnvironment(value: string | undefined): value is Environment {
  return ENVIRONMENTS.some((environment) => environment === value);
}

function main(): void {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'dry-run': { type: 'boolean', default: false },
      'allow-dirty': { type: 'boolean', default: false },
    },
  });
  const [target, environment] = positionals;
  if (!isTarget(target) || !isEnvironment(environment) || positionals.length !== 2) {
    throw new DeployError(
      `Usage: node scripts/deploy.ts <${TARGETS.join('|')}> <${ENVIRONMENTS.join('|')}> [--dry-run] [--allow-dirty]`,
    );
  }
  const options: Options = { dryRun: values['dry-run'], allowDirty: values['allow-dirty'] };

  if (target === 'guard') {
    guard(environment);
    return;
  }

  const rev = revision();
  console.log(`Deploying ${target} to ${environment}${options.dryRun ? ' (dry run)' : ''}, at ${rev.commit}.`);
  if (environment === 'production' && !options.dryRun) {
    if (rev.dirty && !options.allowDirty) {
      throw new DeployError(
        'The working tree has uncommitted changes. Production deploys a commit: commit or stash first, or pass --allow-dirty.',
      );
    }
    guard(environment);
  }

  if (target === 'api' || target === 'all') deployApi(environment, options, rev);
  if (target === 'member-web' || target === 'all') deployMemberWeb(environment, options, rev);
}

try {
  main();
} catch (error) {
  if (!(error instanceof DeployError)) throw error;
  console.error(`\n${error.message}`);
  process.exitCode = 1;
}
