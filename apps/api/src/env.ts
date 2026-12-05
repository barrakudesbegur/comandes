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
  // PAYCOMET (Banco Sabadell's TPV Virtual, ADR 0015): all four secrets, or it's off. The terminal number is a secret
  // too: this repo is public, and it identifies the account.
  PAYCOMET_API_TOKEN: optionalSecret,
  PAYCOMET_TERMINAL: optionalSecret,
  PAYCOMET_ACCOUNT_CODE: optionalSecret,
  PAYCOMET_PASSWORD: optionalSecret,
  // A plain var (wrangler.jsonc), per environment: whether the terminal moves real money.
  PAYCOMET_LIVEMODE: z.enum(['true', 'false']).default('false'),
  VAPID_PUBLIC_KEY: optionalSecret,
  VAPID_PRIVATE_KEY: optionalSecret,
  VAPID_SUBJECT: optionalSecret,
  GOOGLE_SERVICE_ACCOUNT_KEY: optionalSecret,
  GOOGLE_SHARED_DRIVE_ID: optionalSecret,
  GOOGLE_SHEETS_TEMPLATE_ID: optionalSecret,
  EXPO_ACCESS_TOKEN: optionalSecret,
  // Member push (ADR 0016): `expo` (the default, and the kill switch) or `direct`. Read leniently (pushConfig): a
  // typo here falls back to Expo with an error in the log instead of failing every request.
  PUSH_SENDER: z.string().optional(),
  // Plain vars (wrangler.jsonc): the Apple team and the APNs key's id. Neither is secret.
  APNS_TEAM_ID: optionalSecret,
  APNS_KEY_ID: optionalSecret,
  // Secrets: the APNs key (the `.p8`, a PKCS#8 PEM) and the FCM service account's JSON key.
  APNS_PRIVATE_KEY: optionalSecret,
  FCM_SERVICE_ACCOUNT: optionalSecret,
  SEED_TOKEN: optionalSecret.pipe(z.string().min(32).optional()),
  REVIEW_SIGN_IN_PASSWORD: optionalSecret.pipe(
    z.string().min(24, 'REVIEW_SIGN_IN_PASSWORD must be at least 24 characters').optional(),
  ),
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

/**
 * PAYCOMET, for customers who pay on its page (ADR 0015). Absent: `PublicEvent.paycomet` never shows, a manager can't
 * choose it, and a request for it gets `paymentProviderChanged` (Stripe takes it) or `featureDisabled`.
 */
export interface PaycometConfig {
  /** The REST API key (`PAYCOMET-API-TOKEN`), with Authorization, Refund and Query. */
  readonly apiToken: string;
  /** The terminal (product) number. */
  readonly terminal: number;
  /** The account's merchant code, for the notification's hash. */
  readonly accountCode: string;
  /** The terminal's password: its MD5 goes into the notification's hash. */
  readonly password: string;
  /** False on a sandbox terminal: no real money moves. */
  readonly livemode: boolean;
  /**
   * Local only (`PAYCOMET_API_TOKEN=fake`): a pretend PAYCOMET whose page is `/v1/paycomet/fake/{ref}`, with «Pagar»
   * and «Fallar» buttons that send a signed notification to our own handler. Never on staging or production.
   */
  readonly fake: boolean;
}

export interface WebPushConfig {
  readonly publicKey: string;
  readonly privateKey: string;
  readonly subject: string;
}

/** Apple's push service, with token-based auth (src/integrations/push/apns.ts). */
export interface ApnsConfig {
  /** The Apple developer team: the provider token's `iss`. */
  readonly teamId: string;
  /** The APNs key's id: the provider token's `kid`. */
  readonly keyId: string;
  /** The key itself, a PKCS#8 PEM (Apple's `.p8`). */
  readonly privateKey: string;
}

/** Firebase Cloud Messaging HTTP v1, as a service account (src/integrations/push/fcm.ts). */
export interface FcmConfig {
  readonly projectId: string;
  readonly clientEmail: string;
  /** A PKCS#8 PEM. */
  readonly privateKey: string;
  readonly privateKeyId?: string;
  /** Where the signed assertion is traded for an access token. */
  readonly tokenUri: string;
}

export const PUSH_SENDERS = ['expo', 'direct'] as const;
export type PushSender = (typeof PUSH_SENDERS)[number];

/**
 * Member push (ADR 0016). With `direct`, a device that registered its own token gets Apple or Google straight from
 * the room's alarm, when that provider is set up here; every other device goes through Expo Push. `expo` sends
 * everything through Expo: the kill switch until the cut on 28 Dec.
 */
export interface PushConfig {
  readonly sender: PushSender;
  readonly apns?: ApnsConfig;
  readonly fcm?: FcmConfig;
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
  /** PAYCOMET, for paying on its page (ADR 0015). */
  readonly paycomet?: PaycometConfig;
  readonly webPush?: WebPushConfig;
  readonly google?: {
    readonly serviceAccountKey: string;
    readonly sharedDriveId: string;
    readonly templateId?: string;
  };
  readonly expoAccessToken?: string;
  readonly push: PushConfig;
  /** `POST /auth/dev-session` exists only here. */
  readonly devLogin: boolean;
  /** `POST /internal/seed` answers only with this token, and never in production. */
  readonly seedToken?: string;
  /**
   * The app stores' reviewer sign-in (ADR 0009): the password of the one review account. Absent: `POST
   * /auth/review-session` answers `notFound` and the app hides it.
   */
  readonly reviewSignInPassword?: string;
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

/** A Stripe secret key: a restricted `rk_` (docs/ops/secrets.md) or a standard `sk_`, in test or live mode. */
const STRIPE_SECRET_KEY = /^(?:rk|sk)_(test|live)_[0-9A-Za-z]+$/u;
/** A webhook endpoint's signing secret. */
const STRIPE_WEBHOOK_SECRET = /^whsec_[\w+/=]+$/u;

/**
 * Stripe, when both keys are set. A secret that isn't shaped like a Stripe key (once, the text of the
 * `wrangler secret put` command pasted in its place), or a secret key of the other mode than the publishable key,
 * switches Stripe off with an error in the log, instead of every payment failing at Stripe with a 401: apps then
 * offer only paying at handover. A malformed webhook secret switches off only the webhooks. Never logs a value.
 */
function stripeConfig(value: z.output<typeof EnvSchema>): StripeConfig | undefined {
  const secretKey = value.STRIPE_SECRET_KEY;
  const publishableKey = value.STRIPE_PUBLISHABLE_KEY;
  if (secretKey === undefined || publishableKey === undefined) return undefined;
  const livemode = publishableKey.startsWith('pk_live_');
  const mode = STRIPE_SECRET_KEY.exec(secretKey)?.[1];
  if (mode === undefined) {
    console.error('STRIPE_SECRET_KEY is not a Stripe secret key (rk_ or sk_, test or live): Stripe is off.');
    return undefined;
  }
  if ((mode === 'live') !== livemode) {
    console.error(`STRIPE_SECRET_KEY is a ${mode} key but STRIPE_PUBLISHABLE_KEY isn't: Stripe is off.`);
    return undefined;
  }
  let webhookSecret = value.STRIPE_WEBHOOK_SECRET;
  if (webhookSecret !== undefined && !STRIPE_WEBHOOK_SECRET.test(webhookSecret)) {
    console.error('STRIPE_WEBHOOK_SECRET is not a webhook signing secret (whsec_…): Stripe webhooks are off.');
    webhookSecret = undefined;
  }
  const configuration = value.STRIPE_PAYMENT_METHOD_CONFIGURATION;
  return {
    secretKey,
    publishableKey,
    livemode,
    ...(webhookSecret === undefined ? {} : { webhookSecret }),
    ...(configuration === undefined ? {} : { paymentMethodConfiguration: configuration }),
  };
}

/** The value that turns on the local PAYCOMET fake (`PaycometConfig.fake`). */
export const PAYCOMET_FAKE_TOKEN = 'fake';

/**
 * PAYCOMET, when its four secrets are set. Some but not all, a terminal that isn't a number, or the local fake's
 * token anywhere but a local Worker on localhost switch it off with an error in the log (customer apps then pay with
 * Stripe). Never logs a value.
 */
function paycometConfig(value: z.output<typeof EnvSchema>): PaycometConfig | undefined {
  const parts = {
    PAYCOMET_API_TOKEN: value.PAYCOMET_API_TOKEN,
    PAYCOMET_TERMINAL: value.PAYCOMET_TERMINAL,
    PAYCOMET_ACCOUNT_CODE: value.PAYCOMET_ACCOUNT_CODE,
    PAYCOMET_PASSWORD: value.PAYCOMET_PASSWORD,
  };
  const missing = Object.entries(parts)
    .filter(([, part]) => part === undefined)
    .map(([name]) => name);
  const { PAYCOMET_API_TOKEN: apiToken, PAYCOMET_TERMINAL: terminal, PAYCOMET_ACCOUNT_CODE: accountCode } = parts;
  const password = parts.PAYCOMET_PASSWORD;
  if (apiToken === undefined || terminal === undefined || accountCode === undefined || password === undefined) {
    if (missing.length < Object.keys(parts).length) {
      console.error(`PAYCOMET is off: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing.`);
    }
    return undefined;
  }
  if (!/^\d{1,10}$/u.test(terminal.trim())) {
    console.error('PAYCOMET_TERMINAL is not a terminal number: PAYCOMET is off.');
    return undefined;
  }
  const fake = apiToken === PAYCOMET_FAKE_TOKEN;
  if (fake && !(value.ENVIRONMENT === 'local' && isLocalhostOrigin(value.PUBLIC_ORIGIN))) {
    console.error('PAYCOMET_API_TOKEN=fake works only on a local Worker on localhost: PAYCOMET is off.');
    return undefined;
  }
  return {
    apiToken,
    terminal: Number(terminal.trim()),
    accountCode,
    password,
    livemode: !fake && value.PAYCOMET_LIVEMODE === 'true',
    fake,
  };
}

/** An Apple team or key id: ten capitals and digits. */
const APPLE_ID = /^[A-Z0-9]{10}$/u;
const PKCS8_PEM = /-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----/u;

/** A PEM pasted with its newlines written as `\n` still imports. */
function pem(value: string): string {
  return value.replaceAll('\\n', '\n').trim();
}

function apnsConfig(value: z.output<typeof EnvSchema>): ApnsConfig | undefined {
  const { APNS_TEAM_ID: teamId, APNS_KEY_ID: keyId, APNS_PRIVATE_KEY: privateKey } = value;
  if (teamId === undefined || keyId === undefined || privateKey === undefined) return undefined;
  if (!APPLE_ID.test(teamId) || !APPLE_ID.test(keyId)) {
    console.error('APNS_TEAM_ID or APNS_KEY_ID is not an Apple id (10 capitals and digits): APNs is off.');
    return undefined;
  }
  const key = pem(privateKey);
  if (!PKCS8_PEM.test(key)) {
    console.error('APNS_PRIVATE_KEY is not a PKCS#8 PEM (the .p8 from Apple): APNs is off.');
    return undefined;
  }
  return { teamId, keyId, privateKey: key };
}

const FcmServiceAccount = z.object({
  project_id: z.string().regex(/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/u),
  client_email: z.email(),
  private_key: z.string().transform(pem).pipe(z.string().regex(PKCS8_PEM)),
  private_key_id: z.string().min(1).optional(),
  token_uri: z.url({ protocol: /^https$/u }),
});

function fcmConfig(value: z.output<typeof EnvSchema>): FcmConfig | undefined {
  const json = value.FCM_SERVICE_ACCOUNT;
  if (json === undefined) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    console.error('FCM_SERVICE_ACCOUNT is not JSON: FCM is off.');
    return undefined;
  }
  const parsed = FcmServiceAccount.safeParse(raw);
  if (!parsed.success) {
    // Only the paths: the values include the private key.
    const fields = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    console.error(`FCM_SERVICE_ACCOUNT is not a service account key (${fields}): FCM is off.`);
    return undefined;
  }
  const account = parsed.data;
  return {
    projectId: account.project_id,
    clientEmail: account.client_email,
    privateKey: account.private_key,
    ...(account.private_key_id === undefined ? {} : { privateKeyId: account.private_key_id }),
    tokenUri: account.token_uri,
  };
}

/**
 * The push sender and the providers set up here. Logged once per isolate (this runs once per env): an unknown sender,
 * and `direct` without a provider's credentials, whose devices then keep pushing through Expo.
 */
function pushConfig(value: z.output<typeof EnvSchema>): PushConfig {
  const requested = value.PUSH_SENDER?.trim() ?? '';
  let sender: PushSender = 'expo';
  if (requested === 'direct') sender = 'direct';
  else if (requested !== '' && requested !== 'expo') {
    console.error(`PUSH_SENDER is «${requested}», not expo or direct: pushing through Expo.`);
  }
  const apns = apnsConfig(value);
  const fcm = fcmConfig(value);
  if (sender === 'direct' && apns === undefined) {
    console.warn(
      'PUSH_SENDER=direct, but APNs isn’t set up (APNS_TEAM_ID, APNS_KEY_ID, APNS_PRIVATE_KEY): iPhones push through Expo.',
    );
  }
  if (sender === 'direct' && fcm === undefined) {
    console.warn('PUSH_SENDER=direct, but FCM isn’t set up (FCM_SERVICE_ACCOUNT): Android phones push through Expo.');
  }
  return { sender, ...(apns === undefined ? {} : { apns }), ...(fcm === undefined ? {} : { fcm }) };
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
  const stripe = stripeConfig(value);
  const paycomet = paycometConfig(value);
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
    ...(stripe === undefined ? {} : { stripe }),
    ...(paycomet === undefined ? {} : { paycomet }),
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
    push: pushConfig(value),
    ...(value.SEED_TOKEN === undefined || value.ENVIRONMENT === 'production' ? {} : { seedToken: value.SEED_TOKEN }),
    ...(value.REVIEW_SIGN_IN_PASSWORD === undefined ? {} : { reviewSignInPassword: value.REVIEW_SIGN_IN_PASSWORD }),
  };
  cache.set(env, result);
  return result;
}
