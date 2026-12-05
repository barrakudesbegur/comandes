/**
 * Test fixtures: a throwaway RSA key and self-signed certificate, made with `openssl` when the tests run (no key is
 * committed), and a fake fetch that records requests.
 */
import { execFileSync } from 'node:child_process';
import { createPrivateKey, type KeyObject } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Fetch } from '../lib/worker.ts';

export interface SigningFixture {
  readonly privateKey: KeyObject;
  readonly certificatePem: string;
}

export function makeSigningFixture(): SigningFixture {
  const dir = mkdtempSync(join(tmpdir(), 'comandes-test-'));
  try {
    const key = join(dir, 'key.pem');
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
        key,
        '-out',
        cert,
        '-days',
        '2',
        '-subj',
        '/CN=test',
      ],
      { stdio: 'ignore' },
    );
    return { privateKey: createPrivateKey(readFileSync(key)), certificatePem: readFileSync(cert, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface RecordedRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Buffer | undefined;
}

async function bodyBytes(body: RequestInit['body']): Promise<Buffer | undefined> {
  if (body === undefined || body === null) return undefined;
  return Buffer.from(await new Response(body).arrayBuffer());
}

function headerRecord(headers: RequestInit['headers']): Record<string, string> {
  const record: Record<string, string> = {};
  new Headers(headers).forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

/** A fetch that records each request and answers with `respond`. */
export function fakeFetch(respond: (request: RecordedRequest) => Response | Promise<Response>): {
  readonly fetch: Fetch;
  readonly requests: RecordedRequest[];
} {
  const requests: RecordedRequest[] = [];
  const fetch: Fetch = async (input, init = {}) => {
    const request: RecordedRequest = {
      url: input,
      method: init.method ?? 'GET',
      headers: headerRecord(init.headers),
      body: await bodyBytes(init.body),
    };
    requests.push(request);
    return respond(request);
  };
  return { fetch, requests };
}

export function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}
