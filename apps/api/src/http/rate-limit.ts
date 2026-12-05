import { ApiProblem } from './problem.ts';

/**
 * Cloudflare's rate-limit binding (wrangler.jsonc › ratelimits). Limits are counted per Cloudflare location and
 * are eventually consistent: a ceiling against floods, not an exact quota. The per-IP ceiling stays high because
 * hundreds of phones on mobile carriers share a few public IPv4 addresses (carrier-grade NAT); customers are
 * limited mainly by their customer token.
 */

export type Limiter =
  | 'RL_IP'
  | 'RL_AUTH'
  | 'RL_CUSTOMER'
  | 'RL_SECRET'
  | 'RL_ORDERS_CUSTOMER'
  | 'RL_ORDERS_IP'
  | 'RL_CUSTOMERS_IP'
  | 'RL_PUSH_TEST';

const PERIOD_SECONDS: Readonly<Record<Limiter, number>> = {
  RL_IP: 60,
  RL_AUTH: 60,
  RL_CUSTOMER: 60,
  RL_SECRET: 60,
  RL_ORDERS_CUSTOMER: 60,
  RL_ORDERS_IP: 60,
  RL_CUSTOMERS_IP: 60,
  RL_PUSH_TEST: 10,
};

/** Counts one request against `limiter` for `key`; throws `rateLimited` (429 with Retry-After) when over. */
export async function limit(env: Env, limiter: Limiter, key: string): Promise<void> {
  const binding = env[limiter];
  const { success } = await binding.limit({ key });
  if (!success) throw new ApiProblem('rateLimited', { retryAfterSeconds: PERIOD_SECONDS[limiter] });
}
