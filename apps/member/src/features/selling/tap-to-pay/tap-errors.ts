/**
 * What a Stripe Terminal error means for the member, in a few Catalan words (docs/ops/infra.md › Tap to Pay
 * requirements). Pure, so the mapping is unit tested. `code` is the SDK's `ErrorCode`; on iOS the Tap to Pay reader's
 * own error name (`metadata.tapToPayReaderErrorName`) tells the Apple cases apart, since several map to one code.
 */
export type TapErrorKind =
  /** This phone can't take Tap to Pay at all: hide the method, suggest Datàfon or QR. */
  | 'unsupported'
  /** Something on the phone to fix (NFC off, developer options on, a screen recorder running). */
  | 'setup'
  /** Apple's terms need accepting, by an admin. */
  | 'terms'
  /** Worth trying again (no connection, the reader busy, the card not read). */
  | 'transient'
  /** The card said no. */
  | 'declined'
  /** The member or the customer cancelled: no message needed. */
  | 'cancelled';

export interface TapErrorInfo {
  readonly kind: TapErrorKind;
  readonly message: string;
  /** Suggest «Datàfon» or «QR per pagar» under the message. */
  readonly fallback: boolean;
}

const info = (
  kind: TapErrorKind,
  message: string,
  fallback = kind !== 'cancelled' && kind !== 'transient',
): TapErrorInfo => ({
  kind,
  message,
  fallback,
});

const IOS_READER_ERRORS: Readonly<Record<string, TapErrorInfo>> = {
  tapToPayReaderTOSNotYetAccepted: info('terms', "Un administrador ha d'acceptar les condicions d'Apple."),
  tapToPayReaderTOSAcceptanceRequiresiCloudSignIn: info(
    'terms',
    "Entra a iCloud amb l'Apple ID de l'entitat per acceptar les condicions.",
  ),
  tapToPayReaderTOSAcceptanceFailed: info(
    'terms',
    "No s'han pogut acceptar les condicions d'Apple. Torna-ho a provar.",
  ),
  tapToPayReaderTOSAcceptanceCanceled: info('cancelled', "Condicions d'Apple no acceptades."),
  tapToPayReaderFailedToPrepare: info('transient', "El lector no s'ha pogut preparar. Torna-ho a provar.", true),
  tapToPayReaderDeviceBanned: info('unsupported', 'Apple ha bloquejat aquest mòbil per un temps.'),
  tapToPayReaderMerchantBlocked: info('unsupported', "Apple ha bloquejat el compte de l'entitat."),
  tapToPayReaderInvalidMerchant: info('unsupported', "El compte de l'entitat no és vàlid per a Tap to Pay."),
  tapToPayReaderAccountDeactivated: info('unsupported', "El compte de l'entitat està desactivat."),
};

const CODES: Readonly<Record<string, TapErrorInfo>> = {
  TAP_TO_PAY_UNSUPPORTED_DEVICE: info('unsupported', 'Aquest mòbil no pot cobrar amb Tap to Pay.'),
  TAP_TO_PAY_UNSUPPORTED_PROCESSOR: info('unsupported', 'Aquest mòbil no pot cobrar amb Tap to Pay.'),
  TAP_TO_PAY_LIBRARY_NOT_INCLUDED: info('unsupported', "Aquesta versió de l'app no porta Tap to Pay."),
  TAP_TO_PAY_UNSUPPORTED_ANDROID_VERSION: info('unsupported', 'Cal Android 13 o més nou.'),
  TAP_TO_PAY_DEVICE_TAMPERED: info('unsupported', 'Aquest mòbil està modificat (root) i no pot cobrar.'),
  TAP_TO_PAY_DEBUG_NOT_SUPPORTED: info('setup', 'Desactiva les opcions per a desenvolupadors i torna-ho a provar.'),
  TAP_TO_PAY_INSECURE_ENVIRONMENT: info(
    'setup',
    "Atura la gravació de pantalla, les bombolles i les apps d'accessibilitat, i torna-ho a provar.",
  ),
  TAP_TO_PAY_NFC_DISABLED: info('setup', "Activa l'NFC als ajustos i torna-ho a provar."),
  TAP_TO_PAY_PIN_UNAVAILABLE: info('unsupported', 'Aquest mòbil no pot demanar el PIN.'),
  TAP_TO_PAY_READER_MERCHANT_BLOCKED: info('unsupported', "Apple ha bloquejat el compte de l'entitat."),
  TAP_TO_PAY_READER_REQUEST_INTERRUPTED: info('transient', "S'ha interromput. Torna-ho a provar."),
  LOCATION_SERVICES_DISABLED: info('setup', 'Activa la ubicació per cobrar amb Tap to Pay.'),
  UNSUPPORTED_SDK: info('unsupported', 'Aquest mòbil no pot cobrar amb Tap to Pay.'),
  UNSUPPORTED_OPERATION: info('unsupported', 'Aquest mòbil no pot cobrar amb Tap to Pay.'),
  UNSUPPORTED_READER_VERSION: info('unsupported', 'Cal actualitzar el sistema del mòbil.'),
  ANDROID_API_LEVEL_ERROR: info('unsupported', 'Cal Android 13 o més nou.'),
  FEATURE_NOT_ENABLED_ON_ACCOUNT: info('unsupported', 'Tap to Pay no està activat al compte de Stripe.'),
  CANCELED: info('cancelled', 'Cobrament cancel·lat.'),
  CANCELED_BY_READER: info('cancelled', 'Cobrament cancel·lat.'),
  CANCELED_DUE_TO_INTEGRATION_ERROR: info('transient', "S'ha cancel·lat. Torna-ho a provar.", true),
  DECLINED_BY_STRIPE_API: info('declined', "Targeta rebutjada. Prova'n una altra."),
  DECLINED_BY_READER: info('declined', "Targeta rebutjada. Prova'n una altra."),
  CARD_NOT_SUPPORTED: info('declined', "Aquesta targeta no va. Prova'n una altra."),
  TEST_CARD_IN_LIVEMODE: info('declined', 'És una targeta de prova.'),
  CARD_READ_TIMED_OUT: info('transient', "No s'ha llegit la targeta. Torna-ho a provar."),
  CARD_REMOVED: info('transient', 'Has apartat la targeta massa aviat. Torna-ho a provar.'),
  STRIPE_API_CONNECTION_ERROR: info('transient', 'Sense connexió. Torna-ho a provar.'),
  NOT_CONNECTED_TO_INTERNET_AND_REQUIRE_ONLINE_SET: info('transient', 'Sense connexió. Torna-ho a provar.'),
  REQUEST_TIMED_OUT: info('transient', 'No respon. Torna-ho a provar.'),
  CONNECTION_TOKEN_PROVIDER_ERROR: info('transient', "No s'ha pogut parlar amb el servidor."),
  SESSION_EXPIRED: info('transient', 'La sessió del lector ha caducat. Torna-ho a provar.'),
  NOT_CONNECTED_TO_READER: info('transient', 'El lector no està a punt. Torna-ho a provar.'),
  READER_BUSY: info('transient', 'El lector està ocupat. Espera un moment.'),
  ALREADY_CONNECTED_TO_READER: info('transient', 'El lector ja està connectat.'),
  READER_SOFTWARE_UPDATE_FAILED: info('transient', "El lector no s'ha pogut preparar. Torna-ho a provar.", true),
  STRIPE_API_ERROR: info('transient', 'Stripe no respon bé. Torna-ho a provar.', true),
};

const DEFAULT: TapErrorInfo = info('transient', 'No ha anat bé. Torna-ho a provar.', true);

export function describeTapError(code: string, iosReaderErrorName?: string): TapErrorInfo {
  if (iosReaderErrorName !== undefined) {
    const apple = IOS_READER_ERRORS[iosReaderErrorName];
    if (apple !== undefined) return apple;
  }
  return CODES[code] ?? DEFAULT;
}
