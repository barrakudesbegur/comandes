import { z } from 'zod';

import { STRIPE_MINIMUM_CENTS } from '@comandes/domain';

import { ApiProblem } from '../../http/problem.ts';

/**
 * A small typed Stripe client over `fetch`: form-encoded requests, the pinned API version, Idempotency-Key passed
 * through, and every response checked with Zod (only the fields comandes reads). It stands in for stripe-node,
 * whose whole SDK would ship in the Worker for a handful of calls and whose responses aren't validated
 * (docs/plan.md › Decisions log). The tests check the pin against the installed `stripe` package, so the webhook
 * endpoint's version (docs/ops/secrets.md) and this one never drift apart.
 */

export const STRIPE_API_VERSION = '2026-11-18.endive';
export const STRIPE_API_ORIGIN = 'https://api.stripe.com';

/** How long one call may take. Stripe answers in well under a second; a member is waiting at the till. */
const TIMEOUT_MS = 15_000;
/** Attempts for a call that failed on the network or with a 5xx, with the same Idempotency-Key (Stripe's advice). */
const ATTEMPTS = 2;

export type StripeParam = string | number | boolean | undefined | readonly StripeParam[] | StripeParams;
export interface StripeParams {
  readonly [key: string]: StripeParam;
}

/** Stripe's form encoding: `a[b][c]=v`, arrays as `a[0]=v`. `undefined` values are left out. */
export function encodeForm(params: StripeParams): string {
  const pairs: string[] = [];
  const add = (key: string, value: StripeParam): void => {
    if (value === undefined) return;
    if (typeof value === 'object') {
      if (isParamArray(value)) {
        value.forEach((item, index) => {
          add(`${key}[${String(index)}]`, item);
        });
      } else {
        for (const [child, item] of Object.entries(value)) add(`${key}[${child}]`, item);
      }
      return;
    }
    pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  };
  for (const [key, value] of Object.entries(params)) add(key, value);
  return pairs.join('&');
}

function isParamArray(value: readonly StripeParam[] | StripeParams): value is readonly StripeParam[] {
  return Array.isArray(value);
}

const StripeErrorBody = z.object({
  error: z.object({
    type: z.string(),
    code: z.string().optional(),
    decline_code: z.string().optional(),
    message: z.string().optional(),
    param: z.string().optional(),
  }),
});

/** A Stripe API error, with what callers branch on. Mapped to an ApiProblem by `toStripeProblem`. */
export class StripeApiError extends Error {
  override readonly name = 'StripeApiError';
  readonly status: number;
  readonly type: string;
  readonly code: string | undefined;
  readonly declineCode: string | undefined;
  readonly retryable: boolean;

  constructor(
    status: number,
    body: { readonly type: string; readonly code?: string; readonly declineCode?: string; readonly message?: string },
    retryable: boolean,
  ) {
    super(
      `Stripe ${String(status)} ${body.type}${body.code === undefined ? '' : ` (${body.code})`}: ${body.message ?? ''}`,
    );
    this.status = status;
    this.type = body.type;
    this.code = body.code;
    this.declineCode = body.declineCode;
    this.retryable = retryable;
  }
}

/** How long to wait after a failure only a fix on our side can cure (a refused key, a parameter Stripe rejects). */
const MISCONFIGURED_RETRY_SECONDS = 60;

/**
 * The API problem for a Stripe failure, never a bare `internal`:
 * - a declined card is `paymentFailed`; an amount under Stripe's minimum is `amountTooLow`;
 * - Stripe being slow, down or rate limiting is `paymentProviderUnavailable`, worth retrying soon;
 * - anything else is ours to fix, and the caller can't: a key Stripe refuses (401, such as a secret set to something
 *   that isn't a key) or that lacks a permission (403), a parameter it rejects (400), an answer we can't read. That's
 *   `paymentProviderUnavailable` too, so apps fall back to paying at handover, and the cause goes to the log.
 */
export function toStripeProblem(error: unknown): ApiProblem {
  if (error instanceof ApiProblem) return error;
  if (error instanceof StripeApiError) {
    if (error.type === 'card_error') {
      return new ApiProblem('paymentFailed', error.declineCode === undefined ? {} : { declineCode: error.declineCode });
    }
    if (error.code === 'amount_too_small') {
      return new ApiProblem('amountTooLow', { minimumCents: STRIPE_MINIMUM_CENTS });
    }
    if (error.retryable || error.status === 429 || error.status >= 500) {
      return new ApiProblem('paymentProviderUnavailable', { retryAfterSeconds: error.status === 429 ? 2 : 5 });
    }
  }
  console.error('Stripe call failed', error);
  return new ApiProblem(
    'paymentProviderUnavailable',
    { retryAfterSeconds: MISCONFIGURED_RETRY_SECONDS },
    'Card payments aren’t available right now. Paying at handover still works.',
  );
}

export interface StripeRequestOptions {
  readonly idempotencyKey?: string;
}

export class StripeClient {
  readonly #secretKey: string;

  constructor(secretKey: string) {
    this.#secretKey = secretKey;
  }

  /**
   * One API call. Network failures and 5xx are retried once with the same Idempotency-Key (and never a POST without
   * one); a refusal throws `StripeApiError`; a timeout or an unreachable Stripe throws a retryable one.
   */
  async request<T>(
    schema: z.ZodType<T>,
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    params: StripeParams = {},
    options: StripeRequestOptions = {},
  ): Promise<T> {
    const form = encodeForm(params);
    const url = method === 'GET' && form !== '' ? `${STRIPE_API_ORIGIN}${path}?${form}` : `${STRIPE_API_ORIGIN}${path}`;
    const headers = new Headers({
      authorization: `Bearer ${this.#secretKey}`,
      'stripe-version': STRIPE_API_VERSION,
      accept: 'application/json',
    });
    if (method !== 'GET') headers.set('content-type', 'application/x-www-form-urlencoded');
    if (options.idempotencyKey !== undefined) headers.set('idempotency-key', options.idempotencyKey);
    const canRetry = method === 'GET' || options.idempotencyKey !== undefined;

    let lastError: unknown;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      let response: Response;
      try {
        response = await fetch(url, {
          method,
          headers,
          ...(method === 'GET' ? {} : { body: form }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        lastError = new StripeApiError(0, { type: 'network_error', message: String(error) }, true);
        if (canRetry) continue;
        throw lastError;
      }
      const text = await response.text();
      const json = parseJson(text);
      if (response.ok) {
        const parsed = schema.safeParse(json);
        if (!parsed.success) {
          throw new Error(`Stripe ${method} ${path} answered an unexpected shape: ${z.prettifyError(parsed.error)}`);
        }
        return parsed.data;
      }
      const body = StripeErrorBody.safeParse(json);
      const shouldRetry = response.headers.get('stripe-should-retry');
      const retryable = shouldRetry === 'true' || (shouldRetry !== 'false' && response.status >= 500);
      const error = new StripeApiError(
        response.status,
        body.success
          ? {
              type: body.data.error.type,
              ...(body.data.error.code === undefined ? {} : { code: body.data.error.code }),
              ...(body.data.error.decline_code === undefined ? {} : { declineCode: body.data.error.decline_code }),
              ...(body.data.error.message === undefined ? {} : { message: body.data.error.message }),
            }
          : { type: 'api_error', message: text.slice(0, 200) },
        retryable,
      );
      if (retryable && canRetry && attempt < ATTEMPTS) {
        lastError = error;
        continue;
      }
      throw error;
    }
    throw lastError instanceof Error ? lastError : new Error('Stripe call failed');
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
