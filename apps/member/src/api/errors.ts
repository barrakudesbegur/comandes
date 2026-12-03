import type { Problem } from '@comandes/contract';
import type { ProblemCode } from '@comandes/domain';

import { problemMessages, t } from '@/strings';

/**
 * Every failure the data layer surfaces, whichever client produced it:
 * - `problem`: the API answered with problem+json (`problem.code` is stable, switch on it);
 * - `network`: no answer (offline, DNS, a dropped connection, a timeout);
 * - `outdated`: an answer from an API newer than this app (a value or a kind it doesn't know): «Actualitza l'app»;
 * - `unexpected`: an answer we couldn't read, or a bug.
 */
export type ApiErrorKind = 'problem' | 'network' | 'outdated' | 'unexpected';

/** Leaves `K` out of each member of a union, keeping it a discriminated union. */
type OmitEach<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * A problem as the app may use it: its `code` and that code's typed fields (`remaining`, `retryAfterSeconds`…). The
 * API's `title` and `detail` are English, for developers and logs, so they're left out of the type: words on screen
 * come from `problemMessages` (strings.ts), by code. `ApiError.message` keeps them for the log.
 */
export type ApiProblem = OmitEach<Problem, 'title' | 'detail'>;

/** One code's problem, with that code's typed fields. */
export type ApiProblemOf<C extends ProblemCode> = Extract<ApiProblem, { readonly code: C }>;

/** The words for each problem code. A mapped type over every code, so a code without words fails the typecheck. */
export type ProblemMessages = { readonly [C in ProblemCode]: (problem: ApiProblemOf<C>) => string };

export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly kind: ApiErrorKind;
  readonly status: number | undefined;
  readonly problem: ApiProblem | undefined;
  /** The API's `requestId`, to find the request in its logs. */
  readonly requestId: string | undefined;

  /** `message` is for developers and the log (the API's code, status and English `detail`), never for the screen. */
  constructor(
    kind: ApiErrorKind,
    message: string,
    options: { status?: number; problem?: ApiProblem; requestId?: string; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.kind = kind;
    this.status = options.status;
    this.problem = options.problem;
    this.requestId = options.requestId;
  }

  get code(): ProblemCode | undefined {
    return this.problem?.code;
  }

  is(code: ProblemCode): boolean {
    return this.problem?.code === code;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

/**
 * Whether trying the same request again (with the same Idempotency-Key) can succeed: no answer, a server error, a
 * rate limit, or a request with that key still being processed. A refusal (4xx) won't change by retrying.
 */
export function isRetryable(error: ApiError): boolean {
  if (error.kind === 'network') return true;
  if (error.kind === 'outdated') return false;
  if (error.kind === 'unexpected') return error.status !== undefined && error.status >= 500;
  const status = error.status ?? 0;
  return status >= 500 || status === 429 || error.is('idempotencyKeyInUse');
}

/**
 * Whether the change lost a race with someone else's: the order or the count moved on (409 `invalidTransition`,
 * `soldOut`…), or it was edited since it was read (412 `versionConflict`). The app plays the warning haptic for these,
 * and the error haptic for the rest.
 */
export function isConflict(error: ApiError): boolean {
  return error.kind === 'problem' && (error.status === 409 || error.status === 412);
}

/**
 * What a failure this version can't put words to is about, for its fallback message: a problem code newer than the
 * app, or one whose fields didn't match the contract. `payment` when the screen was charging (or the API said 402).
 */
export type ErrorFamily = 'payment' | 'network' | 'permission' | 'other';

export function errorFamily(error: ApiError, context?: 'payment'): ErrorFamily {
  if (error.kind === 'network') return 'network';
  if (error.status === 401 || error.status === 403) return 'permission';
  if (context === 'payment' || error.status === 402) return 'payment';
  return 'other';
}

const FAMILY_MESSAGES: Readonly<Record<ErrorFamily, string>> = {
  payment: t.errors.payment,
  network: t.errors.network,
  permission: t.errors.forbidden,
  other: t.errors.generic,
};

/** The code's words, with its fields: `code` and `problem` go together, which is what lets the lookup typecheck. */
function problemText<C extends ProblemCode>(code: C, problem: ApiProblemOf<C>): string {
  const message: ProblemMessages[C] = problemMessages[code];
  return message(problem);
}

/**
 * A short Catalan message for a toast or a line on screen, from the problem's code and typed fields, never from the
 * API's English. Features with something better to say pass their own. `context: 'payment'` while charging, so a
 * problem this version doesn't know still says the payment failed.
 */
export function errorMessage(error: ApiError, context?: 'payment'): string {
  if (error.kind === 'outdated') return t.errors.outdated;
  const problem = error.problem;
  if (problem === undefined) return FAMILY_MESSAGES[errorFamily(error, context)];
  return problemText(problem.code, problem);
}

/**
 * Writes a failure to the device log for whoever's debugging (Metro, Xcode's console, `adb logcat`), English and all:
 * what the screen never shows. `console.info`, so a development build doesn't cover the screen with a warning while
 * someone's using it (or filming it).
 */
export function logFailure(where: string, text: string): void {
  // eslint-disable-next-line no-console -- The one place failures are logged: the device log, for debugging.
  console.info(`[comandes] ${where}: ${text}`);
}

/** An API failure for the log: its kind, code, status, the API's English `detail`, and the request id. */
export function logApiError(where: string, error: ApiError): void {
  const request = error.requestId === undefined ? '' : ` [request ${error.requestId}]`;
  logFailure(where, `${error.kind} · ${error.message}${request}`);
}
