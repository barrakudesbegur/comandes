import { z } from 'zod';

import { Problem } from '@comandes/contract';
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
/** For a card the API charges itself: the bank's two calls at their longest (the API's `CHARGING_MS`). */
export const CHARGE_TIMEOUT_MS = 70_000;

/** The problem's base members: enough to log it and to tell its code, whatever its extension members are. */
const ProblemBody = z.looseObject({
  code: z.string(),
  status: z.int(),
  title: z.string(),
  detail: z.string().optional(),
  requestId: z.string().optional(),
});

function isProblemCode(code: string): code is ProblemCode {
  return (PROBLEM_CODES as readonly string[]).includes(code);
}

/** Leaves `K` out of each member of a union, keeping it a discriminated union. */
type OmitEach<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * A problem as the app may use it: its `code` and that code's typed fields (`remaining`, `retryAfterSeconds`…). The
 * API's `title` and `detail` are English, for developers and logs, so they're left out of the type: words on screen
 * come from lib/errors.ts, by code.
 */
export type CustomerProblem = OmitEach<Problem, 'title' | 'detail'>;

/** The API answered with a problem. Its `message` is for the log (the code, status and English `detail`). */
export class ApiProblem extends Error {
  /** The stable code to switch on; `unknown` for a code newer than this app. */
  readonly code: ProblemCode | 'unknown';
  readonly status: number;
  /** The problem with its code's typed fields, when it matches the contract. */
  readonly problem: CustomerProblem | undefined;
  /** The API's `requestId`, to find the request in its logs. */
  readonly requestId: string | undefined;

  /** `body` is the problem+json the API sent. */
  constructor(body: z.output<typeof ProblemBody>) {
    super(`${body.code} ${String(body.status)}: ${body.detail ?? body.title}`);
    this.name = 'ApiProblem';
    this.status = body.status;
    this.code = isProblemCode(body.code) ? body.code : 'unknown';
    const typed = Problem.safeParse(body);
    this.problem = typed.success ? typed.data : undefined;
    this.requestId = body.requestId;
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
  /** Longer than usual, for an answer that waits for a bank. */
  readonly timeoutMs?: number;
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
  const problem = new ApiProblem(parsed.data);
  // The API's English `detail` goes to the console only, for whoever's debugging: the screen says it in Catalan.
  const request = problem.requestId === undefined ? '' : ` [request ${problem.requestId}]`;
  // eslint-disable-next-line no-console -- The one place API problems are logged, for debugging in the browser.
  console.info(`[comandes] ${problem.message}${request}`);
  return problem;
}

/** Changes on their way to the API now: a page doesn't reload for an update before they land (lib/updater.ts). */
export const inFlight = { mutations: 0 };

/** Calls the API and checks the answer with `schema` (`undefined` for an empty 204). */
export async function request<S extends z.ZodType>(
  schema: S | undefined,
  path: string,
  options: RequestOptions = {},
): Promise<z.output<S>> {
  const mutation = options.method !== undefined && options.method !== 'GET';
  if (mutation) inFlight.mutations += 1;
  try {
    return await send(schema, path, options);
  } finally {
    if (mutation) inFlight.mutations -= 1;
  }
}

async function send<S extends z.ZodType>(
  schema: S | undefined,
  path: string,
  options: RequestOptions,
): Promise<z.output<S>> {
  const headers = new Headers({ Accept: 'application/json' });
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  if (options.token !== undefined) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.idempotencyKey !== undefined) headers.set('Idempotency-Key', options.idempotencyKey);
  if (options.ifMatch !== undefined) headers.set('If-Match', `"${String(options.ifMatch)}"`);
  const timeout = AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS);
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
