import { iosOlderThan, TAP_TO_PAY_IOS_FOR_SURE, TAP_TO_PAY_IPHONE } from './naming.ts';

/**
 * What a Stripe Terminal error means for the member, in a few Catalan words (docs/ops/infra.md › Tap to Pay
 * requirements). Pure, so the mapping is unit tested.
 *
 * `code` is the React Native SDK's `ErrorCode`, which merges several iOS cases into one (Apple's terms not accepted
 * and a reader that failed to prepare are both `READER_SOFTWARE_UPDATE_FAILED`; an iOS too old, a missing passcode and
 * a phone call are all `UNSUPPORTED_OPERATION`). On iOS two more details tell them apart:
 * - `nativeCode`, the iOS SDK's own error number (`SCPError`, stripe.dev/stripe-terminal-ios › SCPError);
 * - `readerErrorName`, the Tap to Pay reader's error name (`metadata.tapToPayReaderErrorName`): Apple's
 *   `PaymentCardReaderError` case, such as `osVersionNotSupported` (Stripe's own case names are matched too).
 */
export type TapErrorKind =
  /** This phone can't take Tap to Pay at all: hide the method, suggest Datàfon or QR. */
  | 'unsupported'
  /** The phone's iOS is too old (Apple's review guide, 1.4): updating it fixes it. The button stays. */
  | 'update'
  /** Something on the phone to fix (NFC off, developer options on, no passcode, a screen recorder running). */
  | 'setup'
  /** Apple's terms need accepting, by an admin. */
  | 'terms'
  /** Worth trying again (no connection, the reader busy). */
  | 'transient'
  /** The card or the bank said no. */
  | 'declined'
  /** No card was read in time, or the bank didn't answer in time. */
  | 'timedOut'
  /** The member or the customer cancelled: no message needed. */
  | 'cancelled';

export interface TapErrorInfo {
  readonly kind: TapErrorKind;
  readonly message: string;
  /** Suggest «Datàfon» or «QR per pagar» under the message. */
  readonly fallback: boolean;
}

export interface TapErrorDetails {
  /** The SDK's `nativeErrorCode`: on iOS, the `SCPError` number as a string («3930»). */
  readonly nativeCode?: string | undefined;
  /** iOS: `metadata.tapToPayReaderErrorName`. */
  readonly readerErrorName?: string | undefined;
  /** iOS: the system's version («17.5.1»), to tell an iOS too old from a phone that can't. */
  readonly iosVersion?: string | undefined;
}

const info = (
  kind: TapErrorKind,
  message: string,
  fallback = kind !== 'cancelled' && kind !== 'transient' && kind !== 'update',
): TapErrorInfo => ({
  kind,
  message,
  fallback,
});

const UPDATE_IOS = info('update', `Actualitza l'iOS per cobrar amb ${TAP_TO_PAY_IPHONE}.`);
const PHONE_CANT = info('unsupported', 'Aquest mòbil no pot cobrar targetes.');
const TERMS = info('terms', "Un administrador ha d'acceptar les condicions d'Apple.");
const TERMS_ICLOUD = info('terms', "Entra a iCloud amb l'Apple ID de l'entitat per acceptar les condicions.");
const TERMS_FAILED = info('terms', "No s'han pogut acceptar les condicions d'Apple. Torna-ho a provar.");
const TERMS_CANCELLED = info('cancelled', "Condicions d'Apple no acceptades.");
const PREPARE_FAILED = info('transient', "El lector no s'ha pogut preparar. Torna-ho a provar.", true);
const DEVICE_BANNED = info('unsupported', 'Apple ha bloquejat aquest mòbil per un temps.');
const MERCHANT_BLOCKED = info('unsupported', "Apple ha bloquejat el compte de l'entitat.");
const INVALID_MERCHANT = info('unsupported', "El compte de l'entitat no és vàlid per cobrar al mòbil.");
const DEACTIVATED = info('unsupported', "El compte de l'entitat està desactivat.");
const PASSCODE = info('setup', 'Posa un codi de desbloqueig al mòbil i torna-ho a provar.');
const DURING_CALL = info('transient', 'Penja la trucada i torna-ho a provar.');
const IN_BACKGROUND = info('transient', "Cal tenir l'app oberta mentre es cobra. Torna-ho a provar.", true);
const INTERRUPTED = info('transient', "S'ha interromput. Torna-ho a provar.");
const NO_ENTITLEMENT = info('unsupported', "Aquesta versió de l'app no pot cobrar targetes.");
const CARD_TIMED_OUT = info('timedOut', "No s'ha llegit cap targeta a temps. Torna-ho a provar.");
const BANK_TIMED_OUT = info('timedOut', 'El banc no ha respost a temps. Mira la comanda abans de tornar a cobrar.');

/**
 * Apple's `PaymentCardReaderError` cases (ProximityReader) and Stripe's Tap to Pay reader cases, lower-cased: the
 * reader's error name is matched without its type prefix or payload, whichever form the SDK sends.
 */
const READER_ERRORS: Readonly<Record<string, TapErrorInfo>> = {
  // Apple 1.4: Apple's own name for an iOS too old says so, whatever the version (Apple keeps raising the minimum).
  osversionnotsupported: UPDATE_IOS,
  modelnotsupported: PHONE_CANT,
  passcodedisabled: PASSCODE,
  notallowed: NO_ENTITLEMENT,
  accountnotlinked: TERMS,
  accountlinkingrequiresicloudsignin: TERMS_ICLOUD,
  accountlinkingcancelled: TERMS_CANCELLED,
  accountlinkingfailed: TERMS_FAILED,
  accountdeactivated: DEACTIVATED,
  merchantblocked: MERCHANT_BLOCKED,
  invalidmerchant: INVALID_MERCHANT,
  devicebanned: DEVICE_BANNED,
  preparefailed: PREPARE_FAILED,
  prepareexpired: PREPARE_FAILED,
  backgroundrequestnotallowed: IN_BACKGROUND,
  readnotallowedduringcall: DURING_CALL,
  readfrombackgrounderror: IN_BACKGROUND,
  taptopayreadertosnotyetaccepted: TERMS,
  taptopayreadertosacceptancerequiresicloudsignin: TERMS_ICLOUD,
  taptopayreadertosacceptancefailed: TERMS_FAILED,
  taptopayreadertosacceptancecanceled: TERMS_CANCELLED,
  taptopayreaderfailedtoprepare: PREPARE_FAILED,
  taptopayreaderdevicebanned: DEVICE_BANNED,
  taptopayreadermerchantblocked: MERCHANT_BLOCKED,
  taptopayreaderinvalidmerchant: INVALID_MERCHANT,
  taptopayreaderaccountdeactivated: DEACTIVATED,
};

/** iOS `SCPError` numbers whose React Native code says too little (stripe.dev/stripe-terminal-ios › SCPError). */
const IOS_CODES: Readonly<Record<string, TapErrorInfo | 'osVersion'>> = {
  /** UnsupportedMobileDeviceConfiguration: "Verify that the device is running a supported version of iOS". */
  '2910': 'osVersion',
  '2920': PASSCODE,
  '2930': DURING_CALL,
  '2960': TERMS_ICLOUD,
  '2970': TERMS_CANCELLED,
  '3900': IN_BACKGROUND,
  '3905': INTERRUPTED,
  '3910': PREPARE_FAILED,
  '3920': DEVICE_BANNED,
  '3930': TERMS,
  '3940': TERMS_FAILED,
  '3950': MERCHANT_BLOCKED,
  '3960': INVALID_MERCHANT,
  '3970': DEACTIVATED,
};

const CODES: Readonly<Record<string, TapErrorInfo>> = {
  TAP_TO_PAY_UNSUPPORTED_DEVICE: PHONE_CANT,
  TAP_TO_PAY_UNSUPPORTED_PROCESSOR: PHONE_CANT,
  // Android's only (a build without Stripe's Tap to Pay library); in words that don't shorten Apple's name either.
  TAP_TO_PAY_LIBRARY_NOT_INCLUDED: info('unsupported', "Aquesta versió de l'app no pot cobrar targetes amb el mòbil."),
  TAP_TO_PAY_UNSUPPORTED_ANDROID_VERSION: info('unsupported', 'Cal Android 13 o més nou.'),
  TAP_TO_PAY_DEVICE_TAMPERED: info('unsupported', 'Aquest mòbil està modificat (root) i no pot cobrar.'),
  TAP_TO_PAY_DEBUG_NOT_SUPPORTED: info('setup', 'Desactiva les opcions per a desenvolupadors i torna-ho a provar.'),
  TAP_TO_PAY_INSECURE_ENVIRONMENT: info(
    'setup',
    "Atura la gravació de pantalla, les bombolles i les apps d'accessibilitat, i torna-ho a provar.",
  ),
  TAP_TO_PAY_NFC_DISABLED: info('setup', "Activa l'NFC als ajustos i torna-ho a provar."),
  TAP_TO_PAY_PIN_UNAVAILABLE: info('unsupported', 'Aquest mòbil no pot demanar el PIN.'),
  TAP_TO_PAY_READER_MERCHANT_BLOCKED: MERCHANT_BLOCKED,
  TAP_TO_PAY_READER_REQUEST_INTERRUPTED: INTERRUPTED,
  LOCATION_SERVICES_DISABLED: info('setup', 'Activa la ubicació per cobrar targetes.'),
  UNSUPPORTED_SDK: PHONE_CANT,
  UNSUPPORTED_OPERATION: PHONE_CANT,
  UNSUPPORTED_READER_VERSION: info('unsupported', 'Cal actualitzar el sistema del mòbil.'),
  ANDROID_API_LEVEL_ERROR: info('unsupported', 'Cal Android 13 o més nou.'),
  FEATURE_NOT_ENABLED_ON_ACCOUNT: info('unsupported', 'El compte de Stripe no pot cobrar al mòbil.'),
  CANCELED: info('cancelled', 'Cobrament cancel·lat.'),
  CANCELED_BY_READER: info('cancelled', 'Cobrament cancel·lat.'),
  CANCELED_DUE_TO_INTEGRATION_ERROR: info('transient', "S'ha cancel·lat. Torna-ho a provar.", true),
  DECLINED_BY_STRIPE_API: info('declined', "Targeta rebutjada. Prova'n una altra."),
  DECLINED_BY_READER: info('declined', "Targeta rebutjada. Prova'n una altra."),
  CARD_NOT_SUPPORTED: info('declined', "Aquesta targeta no va. Prova'n una altra."),
  TEST_CARD_IN_LIVEMODE: info('declined', 'És una targeta de prova.'),
  CARD_READ_TIMED_OUT: CARD_TIMED_OUT,
  CARD_REMOVED: info('transient', 'Has apartat la targeta massa aviat. Torna-ho a provar.'),
  STRIPE_API_CONNECTION_ERROR: info('transient', 'Sense connexió. Torna-ho a provar.'),
  NOT_CONNECTED_TO_INTERNET_AND_REQUIRE_ONLINE_SET: info('transient', 'Sense connexió. Torna-ho a provar.'),
  REQUEST_TIMED_OUT: BANK_TIMED_OUT,
  CONNECTION_TOKEN_PROVIDER_ERROR: info('transient', "No s'ha pogut parlar amb el servidor."),
  SESSION_EXPIRED: info('transient', 'La sessió del lector ha caducat. Torna-ho a provar.'),
  NOT_CONNECTED_TO_READER: info('transient', 'El lector no està a punt. Torna-ho a provar.'),
  READER_BUSY: info('transient', 'El lector està ocupat. Espera un moment.'),
  ALREADY_CONNECTED_TO_READER: info('transient', 'El lector ja està connectat.'),
  READER_SOFTWARE_UPDATE_FAILED: PREPARE_FAILED,
  STRIPE_API_ERROR: info('transient', 'Stripe no respon bé. Torna-ho a provar.', true),
};

const DEFAULT: TapErrorInfo = info('transient', 'No ha anat bé. Torna-ho a provar.', true);

/** «PaymentCardReaderError.osVersionNotSupported(…)» → «osversionnotsupported». */
function readerKey(name: string): string {
  const bare = name.split('(')[0] ?? name;
  return (bare.split('.').pop() ?? bare).trim().toLowerCase();
}

/**
 * Apple 1.4: an iOS too old for Tap to Pay says to update iOS. The bare iOS error number (2910) also covers a phone
 * that can't at all, so without Apple's error name, on an iOS that should work, it says that instead.
 */
function osVersion(iosVersion: string | undefined): TapErrorInfo {
  return iosVersion !== undefined && !iosOlderThan(iosVersion, TAP_TO_PAY_IOS_FOR_SURE) ? PHONE_CANT : UPDATE_IOS;
}

export function describeTapError(code: string, details: TapErrorDetails = {}): TapErrorInfo {
  const byName = details.readerErrorName === undefined ? undefined : READER_ERRORS[readerKey(details.readerErrorName)];
  const found = byName ?? (details.nativeCode === undefined ? undefined : IOS_CODES[details.nativeCode]);
  if (found === 'osVersion') return osVersion(details.iosVersion);
  return found ?? CODES[code] ?? DEFAULT;
}

/** How a payment that didn't go through ended (Apple 5.9: approved, declined or timed out). */
export type TapFailure = 'declined' | 'timedOut' | 'failed';

export function tapFailure(described: TapErrorInfo): TapFailure {
  return described.kind === 'declined' ? 'declined' : described.kind === 'timedOut' ? 'timedOut' : 'failed';
}
