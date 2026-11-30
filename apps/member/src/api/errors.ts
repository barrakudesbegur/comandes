import type { Problem } from '@comandes/contract';
import type { ProblemCode } from '@comandes/domain';

import { t } from '@/strings';

/**
 * Every failure the data layer surfaces, whichever client produced it:
 * - `problem`: the API answered with problem+json (`problem.code` is stable, switch on it);
 * - `network`: no answer (offline, DNS, a dropped connection, a timeout);
 * - `outdated`: an answer from an API newer than this app (a value or a kind it doesn't know): «Actualitza l'app»;
 * - `unexpected`: an answer we couldn't read, or a bug.
 */
export type ApiErrorKind = 'problem' | 'network' | 'outdated' | 'unexpected';

export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly kind: ApiErrorKind;
  readonly status: number | undefined;
  readonly problem: Problem | undefined;

  constructor(
    kind: ApiErrorKind,
    message: string,
    options: { status?: number; problem?: Problem; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.kind = kind;
    this.status = options.status;
    this.problem = options.problem;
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

/** A short Catalan message for a toast. Features with something better to say pass their own. */
export function errorMessage(error: ApiError): string {
  if (error.kind === 'network') return t.errors.network;
  if (error.kind === 'outdated') return t.errors.outdated;
  const problem = error.problem;
  if (problem === undefined) return t.errors.generic;
  switch (problem.code) {
    case 'unauthorized':
      return t.errors.unauthorized;
    case 'forbidden':
      return t.errors.forbidden;
    case 'notFound':
      return t.errors.notFound;
    case 'versionConflict':
    case 'conflict':
      return t.errors.conflict;
    case 'rateLimited':
      return t.errors.rateLimited;
    case 'soldOut':
      return t.errors.soldOut(problem.remaining);
    case 'priceChanged':
      return t.errors.priceChanged;
    case 'eventNotOpen':
      return t.errors.eventNotOpen;
    case 'approvalRequired':
      return t.errors.approvalRequired;
    case 'pinIncorrect':
      return t.errors.pinIncorrect(problem.attemptsLeft);
    case 'pinLocked':
      return t.errors.pinLocked;
    case 'featureDisabled':
      return t.errors.featureDisabled;
    default:
      return problem.detail ?? t.errors.generic;
  }
}
