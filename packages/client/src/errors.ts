import { Problem } from '@comandes/contract';

import { parseRetryAfter } from './retry.ts';
import { isRecord } from './util.ts';

/**
 * What a failed call throws:
 * - `ComandesError`: the API answered with an error. Its `problem` is the problem+json body (RFC 9457), typed by
 *   `code`, so `error.problem.remaining` exists once `error.is('soldOut')`.
 * - `ComandesNetworkError`: the API couldn't be reached (offline, DNS, a dropped connection, a timeout), after the
 *   retries.
 * - `ComandesResponseError`: the API answered something this client can't read (not what the contract says).
 * A call cancelled through its `signal` rejects with the signal's reason, as `fetch` does.
 */

/** An error response this client doesn't know: a newer problem code, or a proxy's page. */
export interface UnknownProblem {
  readonly code: 'unknown';
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail?: string;
  readonly instance?: string;
  readonly requestId?: string;
  /** The body as sent, for logs. */
  readonly body: unknown;
}

export type AnyProblem = Problem | UnknownProblem;
export type ProblemCodeOrUnknown = AnyProblem['code'];
export type ProblemOf<C extends ProblemCodeOrUnknown> = Extract<AnyProblem, { readonly code: C }>;

export class ComandesError extends Error {
  override readonly name = 'ComandesError';
  /** The problem+json body, with its extension members. `is(code)` narrows it to that code's shape. */
  readonly problem: AnyProblem;
  readonly code: ProblemCodeOrUnknown;
  /** The problem type URI, e.g. `https://comandes.barrakudesbegur.org/problems/sold-out`. */
  readonly type: string;
  readonly title: string;
  /** The HTTP status. */
  readonly status: number;
  readonly detail: string | undefined;
  readonly requestId: string | undefined;
  /** How long the server asked to wait (`Retry-After`, or the problem's `retryAfterSeconds`). */
  readonly retryAfterMs: number | undefined;
  readonly headers: Headers;

  constructor(
    problem: AnyProblem,
    options: {
      /** The HTTP status, when it came from a response. */
      readonly status?: number;
      readonly headers?: Headers;
      readonly retryAfterMs?: number;
      readonly cause?: unknown;
    } = {},
  ) {
    super(problem.detail ?? problem.title, options.cause === undefined ? {} : { cause: options.cause });
    this.problem = problem;
    this.code = problem.code;
    this.type = problem.type;
    this.title = problem.title;
    // The response's status. A problem's own `status` should be the same number (RFC 9457).
    const problemStatus: unknown = problem.status;
    this.status = options.status ?? (typeof problemStatus === 'number' ? problemStatus : 0);
    this.detail = problem.detail;
    this.requestId = problem.requestId;
    this.retryAfterMs = options.retryAfterMs;
    this.headers = options.headers ?? new Headers();
  }

  /** Narrows to one code, so its extension members are typed: `if (error.is('priceChanged')) error.problem.totalCents`. */
  is<K extends ProblemCodeOrUnknown>(code: K): this is ComandesErrorOf<K> {
    return this.code === code;
  }
}

/** A `ComandesError` of one code (or a few), with that code's problem shape. */
export type ComandesErrorOf<K extends ProblemCodeOrUnknown> = ComandesError & {
  readonly code: K;
  readonly problem: ProblemOf<K>;
};

/** `error` is a `ComandesError`, of one of `codes` if any are given. */
export function isComandesError<const K extends ProblemCodeOrUnknown = ProblemCodeOrUnknown>(
  error: unknown,
  ...codes: readonly K[]
): error is ComandesErrorOf<K> {
  if (!(error instanceof ComandesError)) return false;
  return codes.length === 0 || codes.some((code) => error.is(code));
}

export class ComandesNetworkError extends Error {
  override readonly name = 'ComandesNetworkError';
  /** It gave up waiting (the call's `timeoutMs`), rather than the connection failing. */
  readonly timedOut: boolean;

  constructor(message: string, options: { readonly cause?: unknown; readonly timedOut?: boolean } = {}) {
    super(message, options.cause === undefined ? {} : { cause: options.cause });
    this.timedOut = options.timedOut ?? false;
  }
}

export class ComandesResponseError extends Error {
  override readonly name = 'ComandesResponseError';
  /** Where the response didn't match the contract, when it was a schema check. */
  readonly issues: readonly { readonly message: string; readonly path?: readonly PropertyKey[] }[];

  constructor(
    message: string,
    options: {
      readonly cause?: unknown;
      readonly issues?: readonly { readonly message: string; readonly path?: readonly PropertyKey[] }[];
    } = {},
  ) {
    super(message, options.cause === undefined ? {} : { cause: options.cause });
    this.issues = options.issues ?? [];
  }
}

function stringField(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  return typeof value === 'string' ? value : undefined;
}

/** Reads an error response into a `ComandesError`. Never throws: an unreadable body becomes an `unknown` problem. */
export async function errorFromResponse(response: Response, now: number = Date.now()): Promise<ComandesError> {
  let text = '';
  try {
    text = await response.text();
  } catch {
    // The body couldn't be read (the connection dropped): the status alone still says what happened.
  }
  let body: unknown = text === '' ? undefined : text;
  try {
    if (text !== '') body = JSON.parse(text);
  } catch {
    // Not JSON (a proxy's HTML page): kept as text.
  }

  const parsed = Problem.safeParse(body);
  const fromHeader = parseRetryAfter(response.headers.get('retry-after'), now);
  if (parsed.success) {
    const problem = parsed.data;
    const fromBody =
      'retryAfterSeconds' in problem && typeof problem.retryAfterSeconds === 'number'
        ? problem.retryAfterSeconds * 1000
        : undefined;
    const retryAfterMs = fromHeader ?? fromBody;
    return new ComandesError(problem, {
      status: response.status,
      headers: response.headers,
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    });
  }

  const record = isRecord(body) ? body : {};
  const detail = stringField(record, 'detail');
  const instance = stringField(record, 'instance');
  const requestId = stringField(record, 'requestId');
  const unknown: UnknownProblem = {
    code: 'unknown',
    type: stringField(record, 'type') ?? 'about:blank',
    title:
      stringField(record, 'title') ??
      (response.statusText === '' ? `HTTP ${String(response.status)}` : response.statusText),
    status: response.status,
    ...(detail === undefined ? {} : { detail }),
    ...(instance === undefined ? {} : { instance }),
    ...(requestId === undefined ? {} : { requestId }),
    body,
  };
  return new ComandesError(unknown, {
    status: response.status,
    headers: response.headers,
    ...(fromHeader === undefined ? {} : { retryAfterMs: fromHeader }),
    ...(parsed.error.issues.length > 0 && isRecord(body) && typeof body['code'] === 'string'
      ? { cause: parsed.error }
      : {}),
  });
}
