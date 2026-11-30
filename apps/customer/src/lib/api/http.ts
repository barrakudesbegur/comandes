import { z } from 'zod';

import { PROBLEM_CODES, type ProblemCode } from '@comandes/domain';

/**
 * The one place the app talks HTTP to comandes. Every response is checked with its @comandes/contract schema; errors
 * come back as problem+json (RFC 9457) and become an `ApiProblem` with the stable `code` to switch on.
 *
 * The customer app is served from the API's own origin, so it sends no `Comandes-Client` key: the Worker maps
 * same-origin requests to its first-party client (decided by the lead, 30 Nov 2026).
 */

export const API_BASE = '/v1';
const TIMEOUT_MS = 15_000;

/** The problem fields the app reads. Extension members (`remaining`, `totalCents`…) stay in `data`. */
const ProblemBody = z.looseObject({
  code: z.string(),
  status: z.int(),
  title: z.string(),
  detail: z.string().optional(),
});

function isProblemCode(code: string): code is ProblemCode {
  return (PROBLEM_CODES as readonly string[]).includes(code);
}

/** The API answered with a problem. */
export class ApiProblem extends Error {
  readonly code: ProblemCode;
  readonly status: number;
  readonly data: Readonly<Record<string, unknown>>;

  constructor(status: number, code: ProblemCode, title: string, data: Readonly<Record<string, unknown>>) {
    super(title);
    this.name = 'ApiProblem';
    this.status = status;
    this.code = code;
    this.data = data;
  }

  /** A numeric extension member, such as `remaining` for `soldOut`. */
  number(field: string): number | undefined {
    const value = this.data[field];
    return typeof value === 'number' ? value : undefined;
  }

  string(field: string): string | undefined {
    const value = this.data[field];
    return typeof value === 'string' ? value : undefined;
  }
}

/** The request never got an answer: offline, a dropped connection, or the timeout. Safe to retry with the same key. */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super('No connection', { cause });
    this.name = 'NetworkError';
  }
}

/** The API answered something the contract doesn't describe. A bug on one side: not retried. */
export class InvalidResponse extends Error {
  readonly status: number;

  constructor(status: number, cause: unknown) {
    super(`Unexpected response (${String(status)})`, { cause });
    this.name = 'InvalidResponse';
    this.status = status;
  }
}

export function isRetryable(error: unknown): boolean {
  if (error instanceof NetworkError) return true;
  if (error instanceof ApiProblem) {
    return error.code === 'rateLimited' || error.code === 'idempotencyKeyInUse' || error.status >= 500;
  }
  return false;
}

/** A fresh `Idempotency-Key`: a quoted Structured Field String, one per action, sent again on every retry of it. */
export function newIdempotencyKey(): string {
  return `"${crypto.randomUUID()}"`;
}

export interface RequestOptions {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly body?: unknown;
  /** `ct_…` or another bearer credential. */
  readonly token?: string | undefined;
  readonly idempotencyKey?: string;
  readonly ifMatch?: number;
  readonly signal?: AbortSignal;
}

async function problemFrom(response: Response): Promise<Error> {
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    return new InvalidResponse(response.status, error);
  }
  const parsed = ProblemBody.safeParse(body);
  if (!parsed.success) return new InvalidResponse(response.status, parsed.error);
  const { code, status, title, ...data } = parsed.data;
  return new ApiProblem(status, isProblemCode(code) ? code : 'internal', title, data);
}

/** Calls the API and checks the answer with `schema` (`undefined` for an empty 204). */
export async function request<S extends z.ZodType>(
  schema: S | undefined,
  path: string,
  options: RequestOptions = {},
): Promise<z.output<S>> {
  const headers = new Headers({ Accept: 'application/json' });
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  if (options.token !== undefined) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.idempotencyKey !== undefined) headers.set('Idempotency-Key', options.idempotencyKey);
  if (options.ifMatch !== undefined) headers.set('If-Match', `"${String(options.ifMatch)}"`);
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = options.signal === undefined ? timeout : AbortSignal.any([options.signal, timeout]);

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      signal,
      cache: 'no-store',
    });
  } catch (error) {
    if (options.signal?.aborted === true) throw error;
    throw new NetworkError(error);
  }
  if (!response.ok) throw await problemFrom(response);
  if (schema === undefined) return undefined as z.output<S>; // 204 and the like: `S` is undefined only for those.

  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    throw new InvalidResponse(response.status, error);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new InvalidResponse(response.status, parsed.error);
  return parsed.data;
}
