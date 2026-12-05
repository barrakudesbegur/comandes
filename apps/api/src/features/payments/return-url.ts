import type { ApiContext } from '../../api/context.ts';
import { localDevOrigin } from '../../auth/caller.ts';
import { ApiProblem } from '../../http/problem.ts';

/**
 * A `returnUrl` (ADR 0015) must be in the calling app: its origin one of its API client's `allowedOrigins`, the
 * origins its web app runs on, which CORS already trusts. comandes' own customer app (`customer-web`) runs on this
 * Worker's origin. Locally, any localhost origin, as for client keys. A caller with no API client can't send one.
 */
export function checkReturnUrl(ctx: Pick<ApiContext, 'caller' | 'config'>, returnUrl: string): void {
  const refuse = (): never => {
    throw new ApiProblem('validation', {
      issues: [{ path: ['returnUrl'], message: 'Must be on one of your API client’s allowed origins' }],
    });
  };
  let origin: string;
  try {
    origin = new URL(returnUrl).origin;
  } catch {
    return refuse();
  }
  const { client } = ctx.caller;
  if (client === undefined) return refuse();
  const allowed =
    client.kind === 'firstParty' ? [ctx.config.publicOrigin, ...client.allowedOrigins] : client.allowedOrigins;
  if (allowed.includes(origin) || localDevOrigin(ctx.config, origin)) return;
  refuse();
}
