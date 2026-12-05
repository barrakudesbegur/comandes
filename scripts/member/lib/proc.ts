/**
 * Child processes for the release scripts. Progress goes to standard error, so a script's standard output carries
 * only its result (`fingerprint.ts` is read by CI).
 *
 * Two kinds of secrets never reach the terminal, which in CI is a public log:
 * - values passed as arguments (`redact`: passwords), masked in the printed command line;
 * - strings registered with `redactEverywhere` (the signing certificate holder's name, ios.ts), replaced in
 *   everything printed: our messages, errors, and children's output, which is then piped instead of inherited.
 */
import { spawn, spawnSync, type SpawnSyncReturns, type StdioOptions } from 'node:child_process';
import type { Readable } from 'node:stream';

import { ReleaseError, ROOT, type Env } from './config.ts';

export interface RunOptions {
  readonly cwd?: string;
  readonly env?: Env;
  /** Values to mask in the printed command line (passwords passed as arguments). */
  readonly redact?: readonly string[];
  /** Don't print the command line. */
  readonly quiet?: boolean;
}

// Redaction ----------------------------------------------------------------------------------------------------------

export const REDACTED = '«redacted»';
const redactions = new Set<string>();
const MAX_BUFFER = 512 * 1024 * 1024;

/** Keeps these strings out of everything printed from now on, children's output included. */
export function redactEverywhere(values: Iterable<string>): void {
  for (const value of values) {
    const trimmed = value.trim();
    // A very short string would blank out unrelated words.
    if (trimmed.length >= 3) redactions.add(trimmed);
  }
}

/** Tests only: forgets every string registered with `redactEverywhere`. */
export function forgetRedactions(): void {
  redactions.clear();
}

export function redact(text: string): string {
  let out = text;
  // Longest first, so a name inside a longer registered string doesn't break it apart.
  for (const value of [...redactions].toSorted((a, b) => b.length - a.length)) out = out.replaceAll(value, REDACTED);
  return out;
}

function print(text: string): void {
  if (text !== '') process.stderr.write(redact(text));
}

export function log(message: string): void {
  console.error(redact(message));
}

export function step(title: string): void {
  console.error(redact(`\n▸ ${title}`));
}

export function warn(message: string): void {
  console.error(redact(`\n!!! ${message}`));
}

/** A thrown value as text for the terminal: its message (or stack, for a bug), redacted. */
export function describeError(error: unknown, withStack = false): string {
  if (!(error instanceof Error)) return redact(String(error));
  return redact(withStack && error.stack !== undefined ? error.stack : error.message);
}

export function display(command: string, args: readonly string[], masked: readonly string[] = []): string {
  const quote = (word: string): string =>
    /^[\w@%+=:,./-]+$/u.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
  let line = [command, ...args].map(quote).join(' ');
  for (const secret of masked) {
    if (secret !== '') line = line.replaceAll(secret, '***');
  }
  return redact(line);
}

function failure(
  command: string,
  args: readonly string[],
  status: number | null,
  signal: string | null,
  options: RunOptions,
): ReleaseError {
  const how = signal === null ? `exit ${String(status)}` : `signal ${signal}`;
  return new ReleaseError(`${display(command, args, options.redact)} failed (${how}).`);
}

function check(command: string, args: readonly string[], result: SpawnSyncReturns<unknown>, options: RunOptions): void {
  if (result.error !== undefined) throw new ReleaseError(redact(`${command} didn't start: ${result.error.message}`));
  if (result.status === 0) return;
  throw failure(command, args, result.status, result.signal, options);
}

function announce(command: string, args: readonly string[], options: RunOptions): void {
  if (options.quiet !== true) log(`$ ${display(command, args, options.redact)}`);
}

/**
 * Runs a command and throws if it fails. Its output goes to our standard error: straight through, or, once something
 * must be redacted, collected and printed redacted when it ends (`runStreaming` streams it instead).
 */
export function run(command: string, args: readonly string[], options: RunOptions = {}): void {
  announce(command, args, options);
  const cwd = options.cwd ?? ROOT;
  const env = options.env ?? process.env;
  if (redactions.size === 0) {
    // stdout goes to our stderr: standard output stays for results.
    const stdio: StdioOptions = ['inherit', 2, 'inherit'];
    check(command, args, spawnSync(command, args, { cwd, env, stdio }), options);
    return;
  }
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: ['inherit', 'pipe', 'pipe'],
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
  });
  print(result.stdout);
  print(result.stderr);
  check(command, args, result, options);
}

/** Copies a child's output to our standard error line by line, redacted. */
function pump(stream: Readable): Promise<void> {
  return new Promise((resolve) => {
    let rest = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => {
      rest += chunk;
      const lines = rest.split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) print(`${line}\n`);
    });
    stream.on('end', () => {
      print(rest);
      resolve();
    });
  });
}

/** Runs a long command (a build) with its output streamed, redacted, and throws if it fails. */
export async function runStreaming(command: string, args: readonly string[], options: RunOptions = {}): Promise<void> {
  announce(command, args, options);
  const child = spawn(command, args, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? process.env,
    stdio: ['inherit', 'pipe', 'pipe'],
  });
  const output = Promise.all([pump(child.stdout), pump(child.stderr)]);
  const { status, signal } = await new Promise<{ status: number | null; signal: string | null }>((resolve, reject) => {
    child.on('error', (error) => {
      reject(new ReleaseError(redact(`${command} didn't start: ${error.message}`)));
    });
    child.on('close', (code, closeSignal) => {
      resolve({ status: code, signal: closeSignal });
    });
  });
  await output;
  if (status !== 0) throw failure(command, args, status, signal, options);
}

/** Runs a command and returns its standard output. Its standard error reaches the terminal, redacted. */
export function capture(command: string, args: readonly string[], options: RunOptions = {}): string {
  announce(command, args, options);
  const piped = redactions.size > 0;
  const stdio: StdioOptions = ['ignore', 'pipe', piped ? 'pipe' : 'inherit'];
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? process.env,
    stdio,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
  });
  if (piped) print(result.stderr);
  check(command, args, result, options);
  return result.stdout;
}

/** Runs a command and returns its exit status and output (redacted), without throwing on a non-zero exit. */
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
    maxBuffer: MAX_BUFFER,
  });
  if (result.error !== undefined) throw new ReleaseError(redact(`${command} didn't start: ${result.error.message}`));
  return { status: result.status, stdout: redact(result.stdout), stderr: redact(result.stderr) };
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
