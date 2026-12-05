/**
 * Child processes for the release scripts. Progress goes to standard error, so a script's standard output carries
 * only its result (`fingerprint.ts` is read by CI). Secret values given in `redact` never reach the terminal.
 */
import { spawnSync, type SpawnSyncReturns, type StdioOptions } from 'node:child_process';

import { ReleaseError, ROOT, type Env } from './config.ts';

export interface RunOptions {
  readonly cwd?: string;
  readonly env?: Env;
  /** Values to mask in the printed command line (passwords passed as arguments). */
  readonly redact?: readonly string[];
  /** Don't print the command line. */
  readonly quiet?: boolean;
}

export function log(message: string): void {
  console.error(message);
}

export function step(title: string): void {
  console.error(`\n▸ ${title}`);
}

export function warn(message: string): void {
  console.error(`\n!!! ${message}`);
}

export function display(command: string, args: readonly string[], redact: readonly string[] = []): string {
  const quote = (word: string): string =>
    /^[\w@%+=:,./-]+$/u.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
  let line = [command, ...args].map(quote).join(' ');
  for (const secret of redact) {
    if (secret !== '') line = line.replaceAll(secret, '***');
  }
  return line;
}

function check(command: string, args: readonly string[], result: SpawnSyncReturns<unknown>, options: RunOptions): void {
  if (result.error !== undefined) throw new ReleaseError(`${command} didn't start: ${result.error.message}`);
  if (result.status === 0) return;
  const how = result.signal === null ? `exit ${String(result.status)}` : `signal ${result.signal}`;
  throw new ReleaseError(`${display(command, args, options.redact)} failed (${how}).`);
}

function announce(command: string, args: readonly string[], options: RunOptions): void {
  if (options.quiet !== true) log(`$ ${display(command, args, options.redact)}`);
}

/** Runs a command with the terminal attached, and throws if it fails. */
export function run(command: string, args: readonly string[], options: RunOptions = {}): void {
  announce(command, args, options);
  // stdout goes to our stderr: standard output stays for results.
  const stdio: StdioOptions = ['inherit', 2, 'inherit'];
  const result = spawnSync(command, args, { cwd: options.cwd ?? ROOT, env: options.env ?? process.env, stdio });
  check(command, args, result, options);
}

/** Runs a command and returns its standard output. Its standard error reaches the terminal. */
export function capture(command: string, args: readonly string[], options: RunOptions = {}): string {
  announce(command, args, options);
  const stdio: StdioOptions = ['ignore', 'pipe', 'inherit'];
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? process.env,
    stdio,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  check(command, args, result, options);
  return result.stdout;
}

/** Runs a command and returns its exit status and output, without throwing on a non-zero exit. */
export function attempt(
  command: string,
  args: readonly string[],
  options: RunOptions = {},
): { readonly status: number | null; readonly stdout: string; readonly stderr: string } {
  announce(command, args, options);
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error !== undefined) throw new ReleaseError(`${command} didn't start: ${result.error.message}`);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

// Interruptions ------------------------------------------------------------------------------------------------------

const cleanups = new Set<() => void>();
let listening = false;

function interrupted(signal: NodeJS.Signals): void {
  warn(`${signal}: cleaning up.`);
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch {
      // Keep cleaning up the rest.
    }
  }
  process.exit(signal === 'SIGINT' ? 130 : 143);
}

/**
 * Runs `cleanup` if the script is interrupted (Ctrl-C, a cancelled CI job), as well as in the caller's `finally`.
 * A child process gets the signal too and stops, so a running build ends and `finally` runs before this does; this
 * covers the time between children. Returns the function that unregisters it.
 */
export function onInterrupt(cleanup: () => void): () => void {
  if (!listening) {
    listening = true;
    process.on('SIGINT', interrupted);
    process.on('SIGTERM', interrupted);
  }
  cleanups.add(cleanup);
  return () => cleanups.delete(cleanup);
}
