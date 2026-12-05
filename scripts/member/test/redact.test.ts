import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { exportFlags } from '../lib/expo.ts';
import { certificateHolders, holderStrings } from '../lib/ios.ts';
import {
  attempt,
  capture,
  describeError,
  display,
  forgetRedactions,
  log,
  redact,
  REDACTED,
  redactEverywhere,
  run,
  runStreaming,
} from '../lib/proc.ts';

const HOLDER = 'Jane Q Public';
const COMMON_NAME = `iPhone Distribution: ${HOLDER} (ABCDE12345)`;
const SUBJECT = `UID=ABCDE12345\nCN=${COMMON_NAME}\nOU=ABCDE12345\nO=${HOLDER}\nC=US`;

/** A certificate shaped like Apple's distribution ones, made with openssl for the test. */
function distributionCertificate(): string {
  const dir = mkdtempSync(join(tmpdir(), 'comandes-test-'));
  try {
    const cert = join(dir, 'cert.pem');
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        join(dir, 'key.pem'),
        '-out',
        cert,
        '-days',
        '1',
        '-subj',
        `/UID=ABCDE12345/CN=${COMMON_NAME}/OU=ABCDE12345/O=${HOLDER}/C=US`,
      ],
      { stdio: 'ignore' },
    );
    return readFileSync(cert, 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Node prints `text` to its standard output and error, then exits with `code`. */
function nodeSays(text: string, code = 0): string[] {
  const quoted = JSON.stringify(text);
  return ['-e', `console.log(${quoted}); console.error(${quoted}); process.exit(${String(code)});`];
}

function captureStderr(): string[] {
  const writes: string[] = [];
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
    writes.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  });
  return writes;
}

describe('the certificate holder', () => {
  it('is read from an Apple signing certificate’s subject', () => {
    expect(holderStrings(SUBJECT)).toStrictEqual([COMMON_NAME, HOLDER, HOLDER]);
    expect(holderStrings('CN=Apple Distribution: Some Org S.L. (ABCDE12345)\nO=Some Org S.L.')).toStrictEqual([
      'Apple Distribution: Some Org S.L. (ABCDE12345)',
      'Some Org S.L.',
      'Some Org S.L.',
    ]);
  });

  it('isn’t read from Apple’s own certificates', () => {
    expect(
      holderStrings('CN=Apple Worldwide Developer Relations Certification Authority\nOU=G3\nO=Apple Inc.\nC=US'),
    ).toStrictEqual([]);
  });

  it('is read from every PEM certificate security prints', () => {
    const pem = distributionCertificate();
    expect(certificateHolders(`${pem}\n${pem}`)).toContain(HOLDER);
    expect(certificateHolders('')).toStrictEqual([]);
  });
});

describe('redaction', () => {
  let pem: string;

  beforeAll(() => {
    pem = distributionCertificate();
  });

  beforeEach(() => {
    forgetRedactions();
    redactEverywhere(certificateHolders(pem));
  });

  afterEach(() => {
    forgetRedactions();
    vi.restoreAllMocks();
  });

  it('replaces every registered string, the longest first', () => {
    expect(redact(`Signing with "${COMMON_NAME}", by ${HOLDER}.`)).toBe(`Signing with "${REDACTED}", by ${REDACTED}.`);
    expect(redact('nothing to hide')).toBe('nothing to hide');
  });

  it('ignores strings too short to be names', () => {
    forgetRedactions();
    redactEverywhere(['', 'ab', '  ']);
    expect(redact('ab cd')).toBe('ab cd');
  });

  it('covers our own messages, command lines and errors', () => {
    const lines: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
    log(`Holder: ${HOLDER}`);
    expect(lines).toStrictEqual([`Holder: ${REDACTED}`]);
    expect(display('codesign', ['-s', COMMON_NAME, '-p', 'hunter2'], ['hunter2'])).toBe(
      `codesign -s '${REDACTED}' -p ***`,
    );
    expect(describeError(new Error(`No identity for ${HOLDER}`))).toBe(`No identity for ${REDACTED}`);
    expect(describeError(new Error(HOLDER), true)).not.toContain(HOLDER);
  });

  it('covers a child’s output, and its failure', () => {
    const writes = captureStderr();
    run(process.execPath, nodeSays(`error: certificate "${COMMON_NAME}" not in the profile`), { quiet: true });
    expect(() => {
      run(process.execPath, nodeSays(HOLDER, 3), { quiet: true });
    }).toThrow(/exit 3/u);
    expect(capture(process.execPath, nodeSays(HOLDER), { quiet: true })).toBe(`${HOLDER}\n`);
    const tried = attempt(process.execPath, nodeSays(HOLDER, 1), { quiet: true });
    expect(tried).toStrictEqual({ status: 1, stdout: `${REDACTED}\n`, stderr: `${REDACTED}\n` });
    const printed = writes.join('');
    expect(printed).toContain(REDACTED);
    expect(printed).not.toContain(HOLDER);
  });

  it('covers a long command’s streamed output', async () => {
    const writes = captureStderr();
    await runStreaming(process.execPath, nodeSays(`line one\nSigned by ${COMMON_NAME}\nlast`), { quiet: true });
    await expect(runStreaming(process.execPath, nodeSays(HOLDER, 65), { quiet: true })).rejects.toThrow(/exit 65/u);
    const printed = writes.join('');
    expect(printed).toContain(`Signed by ${REDACTED}\n`);
    expect(printed).not.toContain(HOLDER);
  });
});

describe('exportFlags', () => {
  it('writes source maps for Android only, as Gradle compiles with -output-source-map and Xcode without', () => {
    expect(exportFlags('android')).toStrictEqual(['--source-maps']);
    expect(exportFlags('ios')).toStrictEqual([]);
  });
});
