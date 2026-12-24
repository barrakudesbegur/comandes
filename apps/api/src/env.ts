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
  // Redsys (Banco Sabadell's TPV Virtual Redsys, ADR 0017): all three secrets, or it's off. The merchant code and
  // terminal are secrets too: this repo is public, and they identify the account.
  REDSYS_MERCHANT_CODE: optionalSecret,
  REDSYS_TERMINAL: optionalSecret,
  REDSYS_SECRET_KEY: optionalSecret,
  // A live terminal's own key for HMAC_SHA512_V2 (Canales › «Ver clave de firma» › «SHA-512»), which isn't the
  // 32-character 3DES key above (that one, «SHA-256», keeps signing HMAC_SHA256_V1 and the query). Test terminals
  // have one key for both: then leave this out.
  REDSYS_SECRET_KEY_SHA512: optionalSecret,
  // Plain vars (wrangler.jsonc), per environment: Redsys's live hosts or its test ones (sis-t), and the signature
  // version of the form and REST calls (its query service only takes HMAC_SHA256_V1).
  REDSYS_LIVEMODE: z.enum(['true', 'false']).default('false'),
  REDSYS_SIGNATURE_VERSION: z.enum(['HMAC_SHA512_V2', 'HMAC_SHA256_V1']).default('HMAC_SHA512_V2'),
  // Bizum from comandes' own page (Redsys's «request to pay», docs/plan-bizum-rtp.md): on wherever Redsys is, unless a
  // var says `off`. Then Bizum is only on Redsys's page, as before.
  REDSYS_BIZUM_REQUEST: z.enum(['on', 'off']).default('on'),
  // Kept cards (Redsys's pay-by-reference, docs/plan.md › 18 Dec · saved cards): off unless a var says `on`, since the
  // bank switches pay-by-reference on per terminal. Off: customers are never offered to keep a card, nor to pay with one.
  REDSYS_SAVED_CARDS: z.enum(['on', 'off']).default('off'),
  // The low-value exemption (`LWV`) on Redsys's page, for card payments of 30 € or less that don't keep the card: off
  // unless a var says `on`, since the bank allows exemptions per terminal, and fraud on an exempted payment is ours.
  REDSYS_LOW_VALUE_EXEMPTION: z.enum(['on', 'off']).default('off'),
  // The card form on our own page (Redsys's inSite, ADR 0021): off unless a var says `on`, since the bank lists the
  // sites that may show it, per terminal. Off: cards are typed on Redsys's page, as before.
  REDSYS_CARD_FORM: z.enum(['on', 'off']).default('off'),
  VAPID_PUBLIC_KEY: optionalSecret,
  VAPID_PRIVATE_KEY: optionalSecret,
  VAPID_SUBJECT: optionalSecret,
  GOOGLE_SERVICE_ACCOUNT_KEY: optionalSecret,
  GOOGLE_SHARED_DRIVE_ID: optionalSecret,
  GOOGLE_SHEETS_TEMPLATE_ID: optionalSecret,
  // Member push, straight to APNs and FCM (ADR 0016). Plain vars (wrangler.jsonc): the Apple team and the APNs key's
  // id. Neither is secret.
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

/** Redsys's hosts: live, or its test environment (sis-t, on port 25443). */
export interface RedsysHosts {
  /** The page's form (`realizarPago`), which the customer's browser posts to. */
  readonly form: string;
  /** REST operations (refunds, payments with a kept card): `trataPeticionREST`. */
  readonly rest: string;
  /** REST's first step for a card's payment: its 3-D Secure version and exemptions (`iniciaPeticionREST`). */
  readonly restStart: string;
  /** The card form's frame, which our page shows (inSite's `getInputNC`). */
  readonly cardForm: string;
  /** Bizum's request to pay over REST (RTP's own `trataPeticionREST`). */
  readonly rtp: string;
  /** The query service (Consulta SOAP). */
  readonly soap: string;
}

export type RedsysSignatureVersion = 'HMAC_SHA512_V2' | 'HMAC_SHA256_V1';

/**
 * Redsys, for customers who pay on its page (ADR 0017). Absent: `PublicEvent.redsys` never shows, events without a
 * choice pay with Stripe, and a request for Redsys gets `paymentProviderChanged` (Stripe takes it) or
 * `featureDisabled`.
 */
export interface RedsysConfig {
  /** The merchant's code (FUC), 9 digits. */
  readonly merchantCode: string;
  /** The terminal, as given (`1` or `001`). */
  readonly terminal: string;
  /**
   * The terminal's 3DES key, «SHA-256» in Canales: 32 Base64 characters, 24 bytes. It signs `HMAC_SHA256_V1` and the
   * query service.
   */
  readonly secretKey: string;
  /**
   * The key `HMAC_SHA512_V2` signs with (the form, REST, Bizum's requests, V2 notifications): the live terminal's own
   * «SHA-512» key (`REDSYS_SECRET_KEY_SHA512`) when it's set, else `secretKey`, as on test terminals. V2 uses only its
   * first 16 characters (Redsys's «Firmar una operación»).
   */
  readonly sha512Key: string;
  /** False on a test terminal: sis-t's hosts, no real money moves. */
  readonly livemode: boolean;
  /** How the form and REST calls are signed. */
  readonly signatureVersion: RedsysSignatureVersion;
  readonly hosts: RedsysHosts;
  /**
   * Bizum from comandes' own page: a request to pay sent to the customer's mobile (`REDSYS_BIZUM_REQUEST`, on unless
   * `off`). Off: Bizum is only on Redsys's page.
   */
  readonly bizumRequest: boolean;
  /**
   * Kept cards: a customer may keep the card they pay with on Redsys's page and pay later with one tap
   * (`REDSYS_SAVED_CARDS`, off unless `on`). Needs pay-by-reference switched on by the bank for the terminal.
   */
  readonly savedCards: boolean;
  /**
   * Ask the customer's bank to skip its check on Redsys's page for a card payment of 30 € or less that doesn't keep the
   * card (`REDSYS_LOW_VALUE_EXEMPTION`, off unless `on`). Needs the exemption switched on by the bank for the terminal.
   */
  readonly lowValueExemption: boolean;
  /**
   * The card form on our own page (`REDSYS_CARD_FORM`, off unless `on`, ADR 0021). Needs each site's address in the
   * terminal's «Dominios inSite permitidos»; without it the frame stays blank and the apps use Redsys's page.
   */
  readonly cardForm: boolean;
  /**
   * Local only (`REDSYS_SECRET_KEY=fake`): a pretend Redsys whose page is `/v1/redsys/fake/realizarPago`, signing with
   * Redsys's public test key. Never on staging or production.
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

/**
 * Member push (ADR 0016): a device that registered its own token gets Apple or Google straight from the room's alarm.
 * A provider absent here (its credentials missing, `disabled` or malformed) leaves its devices without pushes
 * (src/integrations/push/outbox.ts says so once per isolate).
 */
export interface PushConfig {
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
  /** Redsys, for paying on its page, the default where it's set up (ADR 0017). */
  readonly redsys?: RedsysConfig;
  readonly webPush?: WebPushConfig;
  readonly google?: {
    readonly serviceAccountKey: string;
    readonly sharedDriveId: string;
    readonly templateId?: string;
  };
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

/** The value that turns on the local Redsys fake (`RedsysConfig.fake`). */
export const REDSYS_FAKE_KEY = 'fake';

/**
 * Redsys's public test terminal's key (pagosonline.redsys.es › Tarjetas y entornos de prueba): the local fake signs
 * with it. Public, published by Redsys, and never anything the bank gives the association.
 */
export const REDSYS_PUBLIC_TEST_KEY = 'sq7HjrUOBfKmC576ILgskD5srU870gJ7';

export const REDSYS_LIVE_HOSTS: RedsysHosts = {
  form: 'https://sis.redsys.es/sis/realizarPago',
  rest: 'https://sis.redsys.es/sis/rest/trataPeticionREST',
  restStart: 'https://sis.redsys.es/sis/rest/iniciaPeticionREST',
  cardForm: 'https://sis.redsys.es/sis/getInputNC',
  rtp: 'https://sis.redsys.es/sis/rest/RTP/trataPeticionREST',
  soap: 'https://sis.redsys.es/apl02/services/SerClsWSConsulta',
};

export const REDSYS_TEST_HOSTS: RedsysHosts = {
  form: 'https://sis-t.redsys.es:25443/sis/realizarPago',
  rest: 'https://sis-t.redsys.es:25443/sis/rest/trataPeticionREST',
  restStart: 'https://sis-t.redsys.es:25443/sis/rest/iniciaPeticionREST',
  cardForm: 'https://sis-t.redsys.es:25443/sis/getInputNC',
  rtp: 'https://sis-t.redsys.es:25443/sis/rest/RTP/trataPeticionREST',
  soap: 'https://sis-t.redsys.es:25443/apl02/services/SerClsWSConsulta',
};

/**
 * A Redsys «SHA-512» key: printable, no spaces, 16 characters or more. V2 takes its first 16, as Redsys does with a
 * longer key («Firmar una operación»), so a test terminal's 32-character published key also works here. A wrong key
 * (the SHA-256 one in this slot, say) is the V2 probe's to catch: `SIS0042` switches Redsys off.
 */
function isSha512Key(value: string): boolean {
  return /^[!-~]{16,}$/u.test(value);
}

/** A Redsys key: 32 Base64 characters that decode to the 24 bytes 3DES needs. */
function isRedsysKey(value: string): boolean {
  if (!/^[A-Za-z0-9+/]{32}$/u.test(value)) return false;
  try {
    return atob(value).length === 24;
  } catch {
    return false;
  }
}

/**
 * Redsys, when its three secrets are set. Some but not all, a merchant code that isn't 9 digits, a terminal that isn't
 * 1–3 digits, a key that isn't one, or the local fake's key anywhere but a local Worker on localhost switch it off with
 * an error in the log (customer apps then pay with Stripe). Never logs a value.
 */
function redsysConfig(value: z.output<typeof EnvSchema>): RedsysConfig | undefined {
  const parts = {
    REDSYS_MERCHANT_CODE: value.REDSYS_MERCHANT_CODE,
    REDSYS_TERMINAL: value.REDSYS_TERMINAL,
    REDSYS_SECRET_KEY: value.REDSYS_SECRET_KEY,
  };
  const missing = Object.entries(parts)
    .filter(([, part]) => part === undefined)
    .map(([name]) => name);
  const { REDSYS_MERCHANT_CODE: code, REDSYS_TERMINAL: terminal, REDSYS_SECRET_KEY: key } = parts;
  if (code === undefined || terminal === undefined || key === undefined) {
    if (missing.length < Object.keys(parts).length) {
      console.error(`Redsys is off: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing.`);
    }
    return undefined;
  }
  const merchantCode = code.trim();
  const terminalNumber = terminal.trim();
  if (!/^\d{9}$/u.test(merchantCode)) {
    console.error('REDSYS_MERCHANT_CODE is not a merchant code (9 digits): Redsys is off.');
    return undefined;
  }
  if (!/^\d{1,3}$/u.test(terminalNumber)) {
    console.error('REDSYS_TERMINAL is not a terminal number (1 to 3 digits): Redsys is off.');
    return undefined;
  }
  const fake = key === REDSYS_FAKE_KEY;
  if (fake && !(value.ENVIRONMENT === 'local' && isLocalhostOrigin(value.PUBLIC_ORIGIN))) {
    console.error('REDSYS_SECRET_KEY=fake works only on a local Worker on localhost: Redsys is off.');
    return undefined;
  }
  const secretKey = fake ? REDSYS_PUBLIC_TEST_KEY : key.trim();
  if (!isRedsysKey(secretKey)) {
    console.error('REDSYS_SECRET_KEY is not a Redsys key (32 Base64 characters): Redsys is off.');
    return undefined;
  }
  const sha512 = fake ? undefined : value.REDSYS_SECRET_KEY_SHA512?.trim();
  if (sha512 !== undefined && !isSha512Key(sha512)) {
    console.error('REDSYS_SECRET_KEY_SHA512 is not a Redsys key (16 characters or more, no spaces): Redsys is off.');
    return undefined;
  }
  const livemode = !fake && value.REDSYS_LIVEMODE === 'true';
  return {
    merchantCode,
    terminal: terminalNumber,
    secretKey,
    sha512Key: sha512 ?? secretKey,
    livemode,
    signatureVersion: value.REDSYS_SIGNATURE_VERSION,
    hosts: livemode ? REDSYS_LIVE_HOSTS : REDSYS_TEST_HOSTS,
    bizumRequest: value.REDSYS_BIZUM_REQUEST === 'on',
    savedCards: value.REDSYS_SAVED_CARDS === 'on',
    lowValueExemption: value.REDSYS_LOW_VALUE_EXEMPTION === 'on',
    cardForm: value.REDSYS_CARD_FORM === 'on',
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

/** The push providers set up here. A malformed credential is logged once per isolate (this runs once per env). */
function pushConfig(value: z.output<typeof EnvSchema>): PushConfig {
  const apns = apnsConfig(value);
  const fcm = fcmConfig(value);
  return { ...(apns === undefined ? {} : { apns }), ...(fcm === undefined ? {} : { fcm }) };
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
  const redsys = redsysConfig(value);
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
    ...(redsys === undefined ? {} : { redsys }),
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
    push: pushConfig(value),
    ...(value.SEED_TOKEN === undefined || value.ENVIRONMENT === 'production' ? {} : { seedToken: value.SEED_TOKEN }),
    ...(value.REVIEW_SIGN_IN_PASSWORD === undefined ? {} : { reviewSignInPassword: value.REVIEW_SIGN_IN_PASSWORD }),
  };
  cache.set(env, result);
  return result;
}
