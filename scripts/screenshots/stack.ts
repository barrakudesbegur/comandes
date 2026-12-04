// The screenshot stack, all local and on its own ports (never 8787 or 8081, which others use): `wrangler dev` with
// its own persisted state, serving the customer app built into that state's folder, and the member app's Expo web.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export const API_PORT = 8790;
export const MEMBER_PORT = 8092;
export const apiOrigin = `http://localhost:${String(API_PORT)}`;
export const memberOrigin = `http://localhost:${String(MEMBER_PORT)}`;

export interface Stack {
  readonly stop: () => void;
}

async function answers(url: string): Promise<boolean> {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}

async function waitFor(url: string, seconds: number, child: ChildProcess, name: string): Promise<void> {
  for (let attempt = 0; attempt < seconds; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`${name} stopped (exit ${String(child.exitCode)}): see its log`);
    if (await answers(url)) return;
    await sleep(1000);
  }
  throw new Error(`${name} didn't answer at ${url} within ${String(seconds)} s`);
}

/** The local seed token, from apps/api/.dev.vars (copied from .dev.vars.example if missing). */
export function seedToken(root: string): string {
  const vars = readFileSync(join(root, 'apps/api/.dev.vars'), 'utf8');
  const match = /^SEED_TOKEN=(.+)$/mu.exec(vars);
  if (match?.[1] === undefined) throw new Error('No SEED_TOKEN in apps/api/.dev.vars (copy .dev.vars.example)');
  return match[1].trim();
}

function start(command: string, args: readonly string[], cwd: string, log: string, env: NodeJS.ProcessEnv) {
  const out = createWriteStream(log);
  // Its own process group, so stopping it stops what npx started under it too.
  const child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(out);
  child.stderr.pipe(out);
  return child;
}

function kill(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    // Gone already.
  }
}

/**
 * Starts the stack over `state` (a folder of its own): applies the D1 migrations there, builds the customer app into
 * it, and starts `wrangler dev` and Expo web. Logs go to `state/*.log`.
 */
export async function startStack(root: string, state: string, say: (line: string) => void): Promise<Stack> {
  if (await answers(`${apiOrigin}/v1/health`)) throw new Error(`Something already answers on ${apiOrigin}`);
  if (await answers(memberOrigin)) throw new Error(`Something already answers on ${memberOrigin}`);
  mkdirSync(state, { recursive: true });
  const api = join(root, 'apps/api');
  const persist = join(state, 'wrangler');
  const customerDist = join(state, 'customer-dist');
  say('Building the customer app…');
  execFileSync('npx', ['vite', 'build', '--outDir', customerDist, '--emptyOutDir', '--logLevel', 'warn'], {
    cwd: join(root, 'apps/customer'),
    stdio: 'inherit',
  });
  execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persist], {
    cwd: api,
    stdio: 'ignore',
  });
  const children: ChildProcess[] = [];
  const stop = () => {
    for (const child of children) kill(child);
  };
  try {
    say(`Starting the API on ${apiOrigin}…`);
    const wrangler = start(
      'npx',
      [
        'wrangler',
        'dev',
        '--port',
        String(API_PORT),
        '--inspector-port',
        String(API_PORT + 500),
        '--persist-to',
        persist,
        '--assets',
        customerDist,
        '--var',
        `PUBLIC_ORIGIN:${apiOrigin}`,
        '--var',
        `MEMBER_WEB_ORIGINS:${memberOrigin}`,
      ],
      api,
      join(state, 'wrangler.log'),
      process.env,
    );
    children.push(wrangler);
    await waitFor(`${apiOrigin}/v1/health`, 120, wrangler, 'wrangler dev');

    say(`Starting the member app on ${memberOrigin}…`);
    const expo = start(
      'npx',
      ['expo', 'start', '--web', '--port', String(MEMBER_PORT)],
      join(root, 'apps/member'),
      join(state, 'expo.log'),
      // CI: no watching and no prompts. The dev build's API is this stack's.
      { ...process.env, CI: '1', BROWSER: 'none', EXPO_PUBLIC_API_ORIGIN: apiOrigin },
    );
    children.push(expo);
    await waitFor(memberOrigin, 180, expo, 'Expo');
    return { stop };
  } catch (error) {
    stop();
    throw error;
  }
}
