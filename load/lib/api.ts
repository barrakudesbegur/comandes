import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import type { Metrics } from './metrics.ts';

/** Who a request comes from: a bearer token (member, customer, secret key), a client key, an Origin, a shared device's acting member. */
export interface Auth {
  readonly bearer?: string;
  readonly client?: string;
  readonly origin?: string;
  readonly acting?: string;
}

export interface CallOptions {
  readonly method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  readonly body?: unknown;
  readonly auth?: Auth;
  readonly ifMatch?: number;
  /** Sends an Idempotency-Key, as the member app does on every mutation (CLAUDE.md › UI › Optimistic updates). */
  readonly idempotent?: boolean;
  /** Problem codes a real night produces too: counted apart from errors. */
  readonly expected?: readonly string[];
  readonly headers?: Readonly<Record<string, string>>;
}

export interface CallResult {
  readonly status: number;
  readonly ok: boolean;
  readonly body: unknown;
  readonly code: string | undefined;
  readonly ms: number;
  readonly sentAt: number;
}

const Problem = z.looseObject({ code: z.string() });

export class Api {
  readonly base: string;
  readonly #metrics: Metrics;

  constructor(base: string, metrics: Metrics) {
    this.base = base.replace(/\/$/u, '');
    this.#metrics = metrics;
  }

  headers(auth: Auth | undefined): Record<string, string> {
    const headers: Record<string, string> = {};
    if (auth?.bearer !== undefined) headers['authorization'] = `Bearer ${auth.bearer}`;
    if (auth?.client !== undefined) headers['comandes-client'] = auth.client;
    if (auth?.origin !== undefined) headers['origin'] = auth.origin;
    if (auth?.acting !== undefined) headers['comandes-acting-member'] = auth.acting;
    return headers;
  }

  /** One timed request, recorded under `op`. Never throws: network failures come back as status 0. */
  async call(op: string, path: string, options: CallOptions = {}): Promise<CallResult> {
    const headers = { ...this.headers(options.auth), ...options.headers };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (options.idempotent === true) headers['idempotency-key'] = randomUUID();
    if (options.ifMatch !== undefined) headers['if-match'] = `"${String(options.ifMatch)}"`;
    const sentAt = Date.now();
    const started = performance.now();
    let status = 0;
    let body: unknown;
    try {
      const response = await fetch(`${this.base}${path}`, {
        // A command without a body («Llest», «Recollida») is still a POST: anything with a key or a guard is one.
        method:
          options.method ??
          (options.body !== undefined || options.idempotent === true || options.ifMatch !== undefined ? 'POST' : 'GET'),
        headers,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
      status = response.status;
      const text = await response.text();
      body = text.length > 0 && (response.headers.get('content-type') ?? '').includes('json') ? JSON.parse(text) : text;
    } catch (error) {
      body = String(error);
    }
    const ms = performance.now() - started;
    const ok = status >= 200 && status < 300;
    const problem = Problem.safeParse(body);
    const code = ok
      ? undefined
      : problem.success
        ? problem.data.code
        : status === 0
          ? 'network'
          : `http${String(status)}`;
    if (ok) this.#metrics.record(op, ms, 'ok');
    else if (code !== undefined && options.expected?.includes(code) === true) {
      this.#metrics.record(op, ms, 'expected', code);
    } else {
      this.#metrics.record(op, ms, 'error', code ?? 'unknown');
      this.#metrics.sampleError(`${op} ${String(status)} ${typeof body === 'string' ? body : JSON.stringify(body)}`);
    }
    return { status, ok, body, code, ms, sentAt };
  }
}

/** Parses a response body with `schema`, naming the operation when it doesn't match. */
export function parse<T>(op: string, schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(`${op}: unexpected response: ${z.prettifyError(result.error)}`);
  return result.data;
}
