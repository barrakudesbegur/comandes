import { z } from 'zod';

/**
 * The Worker's configuration, parsed with Zod once per isolate (CLAUDE.md › Validate at every boundary).
 *
 * Secrets are optional in `Env` (wrangler.jsonc › secrets.required is top-level only), so each integration is on
 * only when its values are present and not the word `disabled` (docs/ops/secrets.md). Features that need a missing
 * integration answer `featureDisabled`.
 */

export const ENVIRONMENTS = ['local', 'staging', 'production'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

const DISABLED = 'disabled';

/** A secret that may be absent or `disabled`: both become `undefined`. */
const optionalSecret = z
  .string()
  .optional()
  .transform((value) => (value === undefined || value.trim() === '' || value === DISABLED ? undefined : value));

const origin = z.url({ protocol: /^https?$/u }).transform((value) => new URL(value).origin);

const originList = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== ''),
  )
  .pipe(z.array(origin));

const EnvSchema = z.object({
  ENVIRONMENT: z.enum(ENVIRONMENTS),
  PUBLIC_ORIGIN: origin,
  MEMBER_WEB_ORIGINS: originList,
  TAP_TO_PAY_PLATFORMS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part !== ''),
    )
    .pipe(z.array(z.enum(['ios', 'android']))),
  SESSION_PEPPER: z.string().min(32, 'SESSION_PEPPER must be at least 32 characters'),
  PIN_PEPPER: z.string().min(32, 'PIN_PEPPER must be at least 32 characters'),
  ACCESS_OIDC_ISSUER: optionalSecret.pipe(z.url({ protocol: /^https?$/u }).optional()),
  ACCESS_OIDC_CLIENT_ID: optionalSecret,
  STRIPE_SECRET_KEY: optionalSecret,
  STRIPE_PUBLISHABLE_KEY: optionalSecret.pipe(
    z
      .string()
      .regex(/^pk_(?:live|test)_\w+$/u)
      .optional(),
  ),
  STRIPE_WEBHOOK_SECRET: optionalSecret,
  // A plain var (wrangler.jsonc), not a secret: the Payment Method Configuration of online PaymentIntents.
  STRIPE_PAYMENT_METHOD_CONFIGURATION: optionalSecret.pipe(
    z
      .string()
      .regex(/^pmc_[A-Za-z0-9]+$/u)
      .optional(),
  ),
  VAPID_PUBLIC_KEY: optionalSecret,
  VAPID_PRIVATE_KEY: optionalSecret,
  VAPID_SUBJECT: optionalSecret,
  GOOGLE_SERVICE_ACCOUNT_KEY: optionalSecret,
  GOOGLE_SHARED_DRIVE_ID: optionalSecret,
  GOOGLE_SHEETS_TEMPLATE_ID: optionalSecret,
  EXPO_ACCESS_TOKEN: optionalSecret,
  SEED_TOKEN: optionalSecret.pipe(z.string().min(32).optional()),
});

export interface AccessConfig {
  readonly issuer: string;
  readonly clientId: string;
}

export interface StripeConfig {
  readonly secretKey: string;
  readonly publishableKey: string;
  readonly webhookSecret?: string;
  readonly livemode: boolean;
  /**
   * The Payment Method Configuration (`pmc_…`) every online PaymentIntent and the customer's Elements use: card,
   * Apple Pay and Google Pay only (docs/ops/infra.md). Absent: online payments are off (no `stripe` block in the
   * public event, and `createOnlineIntent` answers `featureDisabled`), while Tap to Pay keeps working.
   */
  readonly paymentMethodConfiguration?: string;
}

export interface WebPushConfig {
  readonly publicKey: string;
  readonly privateKey: string;
  readonly subject: string;
}

export interface Config {
  readonly environment: Environment;
  /** This Worker's own origin, e.g. `https://comandes.barrakudesbegur.org`. */
  readonly publicOrigin: string;
  /** The member app's web builds: credentialed CORS and session cookies. */
  readonly memberWebOrigins: readonly string[];
  /** Where Tap to Pay is switched on (W3's getTerminal answers `notApproved` elsewhere). */
  readonly tapToPayPlatforms: readonly ('ios' | 'android')[];
  readonly sessionPepper: string;
  readonly pinPepper: string;
  /** Cloudflare Access (ADR 0005). Absent: `POST /auth/session` answers `featureDisabled`. */
  readonly access?: AccessConfig;
  /** Stripe. Absent: card payments and Terminal answer `featureDisabled` (W3). */
  readonly stripe?: StripeConfig;
  readonly webPush?: WebPushConfig;
  readonly google?: {
    readonly serviceAccountKey: string;
    readonly sharedDriveId: string;
    readonly templateId?: string;
  };
  readonly expoAccessToken?: string;
  /** `POST /auth/dev-session` exists only here. */
  readonly devLogin: boolean;
  /** `POST /internal/seed` answers only with this token, and never in production. */
  readonly seedToken?: string;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

const cache = new WeakMap<object, Config>();

/** The parsed config for this env. Throws `ConfigError` (a 500, logged) if something required is missing. */
function isLocalhostOrigin(origin: string): boolean {
  try {
    const { hostname } = new URL(origin);
    return hostname === 'localhost' || hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export function config(env: Env): Config {
  const cached = cache.get(env);
  if (cached !== undefined) return cached;
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    throw new ConfigError(`The Worker's env is not valid: ${fields}`);
  }
  const value = parsed.data;
  const result: Config = {
    environment: value.ENVIRONMENT,
    publicOrigin: value.PUBLIC_ORIGIN,
    memberWebOrigins: value.MEMBER_WEB_ORIGINS,
    tapToPayPlatforms: value.TAP_TO_PAY_PLATFORMS,
    sessionPepper: value.SESSION_PEPPER,
    pinPepper: value.PIN_PEPPER,
    // Signs anyone in as anyone: only on a local Worker, and only when it also serves a localhost origin, so a
    // deploy of the local config by mistake never turns it on (security review S10).
    devLogin: value.ENVIRONMENT === 'local' && isLocalhostOrigin(value.PUBLIC_ORIGIN),
    ...(value.ACCESS_OIDC_ISSUER !== undefined && value.ACCESS_OIDC_CLIENT_ID !== undefined
      ? { access: { issuer: value.ACCESS_OIDC_ISSUER.replace(/\/$/u, ''), clientId: value.ACCESS_OIDC_CLIENT_ID } }
      : {}),
    ...(value.STRIPE_SECRET_KEY !== undefined && value.STRIPE_PUBLISHABLE_KEY !== undefined
      ? {
          stripe: {
            secretKey: value.STRIPE_SECRET_KEY,
            publishableKey: value.STRIPE_PUBLISHABLE_KEY,
            livemode: value.STRIPE_PUBLISHABLE_KEY.startsWith('pk_live_'),
            ...(value.STRIPE_WEBHOOK_SECRET === undefined ? {} : { webhookSecret: value.STRIPE_WEBHOOK_SECRET }),
            ...(value.STRIPE_PAYMENT_METHOD_CONFIGURATION === undefined
              ? {}
              : { paymentMethodConfiguration: value.STRIPE_PAYMENT_METHOD_CONFIGURATION }),
          },
        }
      : {}),
    ...(value.VAPID_PUBLIC_KEY !== undefined &&
    value.VAPID_PRIVATE_KEY !== undefined &&
    value.VAPID_SUBJECT !== undefined
      ? {
          webPush: {
            publicKey: value.VAPID_PUBLIC_KEY,
            privateKey: value.VAPID_PRIVATE_KEY,
            subject: value.VAPID_SUBJECT,
          },
        }
      : {}),
    ...(value.GOOGLE_SERVICE_ACCOUNT_KEY !== undefined && value.GOOGLE_SHARED_DRIVE_ID !== undefined
      ? {
          google: {
            serviceAccountKey: value.GOOGLE_SERVICE_ACCOUNT_KEY,
            sharedDriveId: value.GOOGLE_SHARED_DRIVE_ID,
            ...(value.GOOGLE_SHEETS_TEMPLATE_ID === undefined ? {} : { templateId: value.GOOGLE_SHEETS_TEMPLATE_ID }),
          },
        }
      : {}),
    ...(value.EXPO_ACCESS_TOKEN === undefined ? {} : { expoAccessToken: value.EXPO_ACCESS_TOKEN }),
    ...(value.SEED_TOKEN === undefined || value.ENVIRONMENT === 'production' ? {} : { seedToken: value.SEED_TOKEN }),
  };
  cache.set(env, result);
  return result;
}
