import { z } from 'zod';

import { ONLINE_MINIMUM_CENTS } from '@comandes/domain';

import { ApiProblem } from '../../http/problem.ts';

/**
 * A small typed PAYCOMET REST client over `fetch` (ADR 0015): JSON in and out, the `PAYCOMET-API-TOKEN` header, a
 * timeout, and every answer checked with Zod (only the fields comandes reads). PAYCOMET answers `errorCode` (0 is
 * fine) in the body, with a 200 or a 4xx; anything else is an error here. Its API has no idempotency key: callers
 * make a fresh reference per attempt, and ask `/info` before doing again what may have happened.
 *
 * The API's description: https://rest.paycomet.com/swagger.yaml (v3.26.0 when this was written).
 */

export const PAYCOMET_API_ORIGIN = 'https://rest.paycomet.com';

/** How long one call may take by default. A customer is waiting for the page. */
const TIMEOUT_MS = 10_000;

/** PAYCOMET's error codes comandes tells apart (https://docs.paycomet.com/en/recursos/codigos-de-error). */
export const PAYCOMET_ERRORS = {
  /** «Cannot find requested data», «Original operation not found», «Could not find the previous operation». */
  notFound: [130, 153, 555, 1453],
  /** «Amount zero or not valid», «Invalid amount», «Minimum limit not allowed». */
  amount: [141, 1129, 30118, 1185],
  /** «Maximum requests per minute reached». */
  rateLimited: [1332],
  /** «System error», «Unexpected error»: worth trying again later. */
  system: [104, 146, 500, 1099, 1456],
  /** Refunds that can never go through: more than was paid, already refunded, not possible. */
  refundRefused: [510, 567, 1027, 1450, 1495],
  /** «Another refund is already in process»: wait and check. */
  refundBusy: [30134],
} as const;

const ErrorBody = z.object({
  errorCode: z.int(),
  error: z.object({ message: z.string().optional() }).loose().optional(),
  errorDescription: z.string().optional(),
});

/** A PAYCOMET refusal or failure. `unclear`: PAYCOMET may have done it anyway (a timeout, a 5xx, the network). */
export class PaycometApiError extends Error {
  override readonly name = 'PaycometApiError';
  readonly status: number;
  /** PAYCOMET's `errorCode`, when it answered one. */
  readonly errorCode: number | undefined;
  readonly unclear: boolean;

  constructor(status: number, errorCode: number | undefined, message: string, unclear: boolean) {
    super(`PAYCOMET ${String(status)}${errorCode === undefined ? '' : ` error ${String(errorCode)}`}: ${message}`);
    this.status = status;
    this.errorCode = errorCode;
    this.unclear = unclear;
  }

  is(codes: readonly number[]): boolean {
    return this.errorCode !== undefined && codes.includes(this.errorCode);
  }

  /** Worth trying again soon: PAYCOMET is slow, down or busy. */
  get retryable(): boolean {
    return (
      this.unclear ||
      this.status === 429 ||
      this.status >= 500 ||
      this.is(PAYCOMET_ERRORS.rateLimited) ||
      this.is(PAYCOMET_ERRORS.system) ||
      this.is(PAYCOMET_ERRORS.refundBusy)
    );
  }
}

/** How long to wait after a failure only a fix on our side can cure (a refused key, a field PAYCOMET rejects). */
const MISCONFIGURED_RETRY_SECONDS = 60;

/**
 * The API problem for a PAYCOMET failure, never a bare `internal`: an amount it won't take is `amountTooLow`; anything
 * else is `paymentProviderUnavailable`, with the cause in the log when it's ours to fix.
 */
export function toPaycometProblem(error: unknown): ApiProblem {
  if (error instanceof ApiProblem) return error;
  if (error instanceof PaycometApiError) {
    if (error.is(PAYCOMET_ERRORS.amount)) return new ApiProblem('amountTooLow', { minimumCents: ONLINE_MINIMUM_CENTS });
    if (error.retryable) {
      console.warn('PAYCOMET call failed', error.message);
      return new ApiProblem('paymentProviderUnavailable', { retryAfterSeconds: 5 });
    }
  }
  console.error('PAYCOMET call failed', error);
  return new ApiProblem(
    'paymentProviderUnavailable',
    { retryAfterSeconds: MISCONFIGURED_RETRY_SECONDS },
    'PAYCOMET can’t take payments right now.',
  );
}

export interface PaycometRequestOptions {
  readonly timeoutMs?: number;
}

export class PaycometClient {
  readonly #apiToken: string;

  constructor(apiToken: string) {
    this.#apiToken = apiToken;
  }

  /** One `POST` (PAYCOMET's REST API is all POSTs). Throws `PaycometApiError`; never retries by itself. */
  async post<T>(
    schema: z.ZodType<T>,
    path: string,
    body: Readonly<Record<string, unknown>>,
    options: PaycometRequestOptions = {},
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${PAYCOMET_API_ORIGIN}${path}`, {
        method: 'POST',
        headers: {
          'paycomet-api-token': this.#apiToken,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
      });
    } catch (error) {
      throw new PaycometApiError(0, undefined, String(error), true);
    }
    const text = await response.text();
    const json = parseJson(text);
    const failure = ErrorBody.safeParse(json);
    if (failure.success && failure.data.errorCode !== 0) {
      const message = failure.data.error?.message ?? failure.data.errorDescription ?? '';
      throw new PaycometApiError(response.status, failure.data.errorCode, message, response.status >= 500);
    }
    if (!response.ok) {
      throw new PaycometApiError(response.status, undefined, text.slice(0, 200), response.status >= 500);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      // It said yes in a shape we can't read: it may well have done it.
      throw new PaycometApiError(
        response.status,
        undefined,
        `POST ${path} answered an unexpected shape: ${z.prettifyError(parsed.error)}`,
        true,
      );
    }
    return parsed.data;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
