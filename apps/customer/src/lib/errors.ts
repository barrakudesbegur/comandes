import type { ProblemCode, SelectionIssue } from '@comandes/domain';

import { ApiProblem, NetworkError, type CustomerProblem } from './api/index.ts';
import { eur, left, plural } from './format.ts';

/**
 * Every message the customer app shows for something that went wrong, in Catalan, from the problem's `code` and its
 * typed fields: never the API's `title` or `detail`, nor Stripe's `message`, which are English (docs/plan.md ›
 * Decisions log, 1 Dec 2026). Those go to the console (lib/api/http.ts, `logFailure`).
 */

/** The name of a menu entry, variant or option by its id, so a sold-out Nestea says which one. */
export type Names = (id: string) => string | undefined;

type ProblemOf<C extends ProblemCode> = Extract<CustomerProblem, { readonly code: C }>;

/** The words for each problem code. A mapped type over every code, so a code without words fails the typecheck. */
type ProblemMessages = { readonly [C in ProblemCode]: (problem: ProblemOf<C>, names: Names) => string };

const GENERIC = 'Alguna cosa ha fallat. Torna-ho a provar.';
const NETWORK = 'Sense connexió. Torna-ho a provar.';
const PAYMENT = 'El pagament no ha anat bé. Prova-ho una altra vegada.';
const DECLINED = "La targeta s'ha rebutjat. Prova'n una altra.";
const NOT_HERE = "Això no es pot fer des d'aquí.";
const CHANGED = 'Ha canviat mentrestant. Torna-ho a provar.';

/** «5 segons», «1 minut», «3 minuts»: how long the API asked to wait. */
export function waitText(seconds: number): string {
  return seconds < 60 ? plural(seconds, 'segon', 'segons') : plural(Math.ceil(seconds / 60), 'minut', 'minuts');
}

/** «Nestea: només en queda 1», or «Ja no queda Nestea» when none is. */
function stockText(name: string, remaining: number): string {
  return remaining > 0 ? `${name}: només en ${left(remaining)}` : `Ja no queda ${name}`;
}

/** Why a pick doesn't fit its menu entry (`invalidSelection`): the menu changed under the cart, mostly. */
const SELECTION: Readonly<Record<SelectionIssue, string>> = {
  unknownVariant: 'Un producte ha canviat. Revisa la comanda.',
  unknownOption: 'Una opció ha canviat. Revisa la comanda.',
  duplicateOption: 'Hi ha una opció repetida. Revisa la comanda.',
  tooFewOptions: 'Falta triar alguna opció.',
  tooManyOptions: 'Sobra alguna opció.',
  notesNotAllowed: 'Un producte no admet notes.',
  noteTooLong: 'Una nota és massa llarga.',
  badQuantity: 'Revisa les quantitats.',
  negativePrice: GENERIC,
  customAmountNotAllowed: GENERIC,
  descriptionRequired: GENERIC,
  giveAwayNotAllowed: GENERIC,
  giveAwayNoteRequired: GENERIC,
  giveAwayCollaboratorRequired: GENERIC,
  giveAwayCollaboratorUnknown: GENERIC,
  giveAwayRecipientMismatch: GENERIC,
};

/** Stripe's decline codes worth their own words; any other decline says the card was refused. */
const DECLINES: Readonly<Record<string, string>> = {
  insufficient_funds: 'No hi ha prou saldo a la targeta.',
  expired_card: 'La targeta ha caducat.',
  incorrect_cvc: 'El codi de seguretat no és correcte.',
  incorrect_number: 'El número de targeta no és correcte.',
  invalid_number: 'El número de targeta no és correcte.',
  invalid_expiry_month: 'La data de caducitat no és correcta.',
  invalid_expiry_year: 'La data de caducitat no és correcta.',
  invalid_cvc: 'El codi de seguretat no és correcte.',
  card_velocity_exceeded: "La targeta ha arribat al límit. Prova'n una altra.",
  processing_error: 'El banc no ha pogut cobrar-ho. Torna-ho a provar.',
};

function declineText(code: string | undefined): string {
  return code === undefined ? DECLINED : (DECLINES[code] ?? DECLINED);
}

const PROBLEM_MESSAGES: ProblemMessages = {
  validation: () => GENERIC,
  unauthorized: () => 'Torna a carregar la pàgina.',
  forbidden: () => NOT_HERE,
  approvalRequired: () => NOT_HERE,
  notFound: () => 'No ho trobem.',
  versionConflict: () => CHANGED,
  preconditionRequired: () => GENERIC,
  idempotencyKeyMissing: () => GENERIC,
  idempotencyKeyReused: () => GENERIC,
  idempotencyKeyInUse: ({ retryAfterSeconds }) =>
    retryAfterSeconds === undefined
      ? 'Encara ho estem enviant. Espera un moment.'
      : `Encara ho estem enviant. Espera ${waitText(retryAfterSeconds)}.`,
  rateLimited: ({ retryAfterSeconds }) => `Massa intents seguits. Espera ${waitText(retryAfterSeconds)}.`,
  eventNotOpen: ({ eventStatus }) =>
    eventStatus === 'draft'
      ? "Encara no s'accepten comandes."
      : eventStatus === 'closed'
        ? "Ja no s'accepten comandes."
        : "Ara no s'accepten comandes.",
  // The page says why (the event's message): the bar is full, or not open yet
  orderingPaused: () => "Ara mateix no s'accepten comandes",
  customerBlocked: () => "Des d'aquest mòbil no es pot demanar.",
  unpaidLimitReached: ({ openOrders }) =>
    openOrders > 1
      ? `Ja tens ${String(openOrders)} comandes per pagar. Aquesta, paga-la ara.`
      : 'Ja tens una comanda per pagar. Aquesta, paga-la ara.',
  soldOut: ({ menuEntryId, variantId, remaining }, names) => {
    // A variant whose stock item ran out (the Nestea can), not the whole entry.
    const variant = variantId === undefined ? undefined : names(variantId);
    if (variant !== undefined) return stockText(variant, remaining);
    const what = names(menuEntryId) ?? 'Un producte';
    return remaining > 0 ? `${what}: només en ${left(remaining)}` : `${what} s'ha esgotat`;
  },
  optionSoldOut: ({ menuEntryId, optionId, remaining }, names) => {
    const option = names(optionId);
    if (option !== undefined) return stockText(option, remaining ?? 0);
    return `${names(menuEntryId) ?? 'Un producte'}: una opció s'ha esgotat`;
  },
  unavailable: ({ menuEntryId }, names) => `${names(menuEntryId) ?? 'Un producte'} ara no es ven`,
  priceChanged: ({ totalCents, expectedTotalCents, lines }) => {
    // Only a price label moved (ADR 0013): the total is the same, so say what the line says now.
    if (totalCents === expectedTotalCents && lines !== undefined) {
      const [only] = lines;
      return lines.length === 1 && only?.priceLabel !== undefined
        ? `Ara és «${only.priceLabel}». Mira la cistella.`
        : 'El preu ha canviat. Mira la cistella.';
    }
    return `El preu ha canviat: ara són ${eur(totalCents)}`;
  },
  invalidSelection: ({ issue }) => SELECTION[issue],
  invalidTransition: () => 'Ara ja no es pot fer.',
  cancelNeedsBar: () => "Ja n'has pagat una part a la barra: per cancel·lar-la, demana-ho allà.",
  unknownTable: () => 'Aquesta taula ja no hi és. Tria on ets.',
  amountTooHigh: ({ balanceCents }) => `Només falten ${eur(balanceCents)}.`,
  amountTooLow: ({ minimumCents }) => `Amb targeta, com a mínim ${eur(minimumCents)}.`,
  amountChanged: () => "L'import de la comanda ha canviat. Revisa-la.",
  refundTooHigh: () => GENERIC,
  paymentFailed: ({ declineCode }) => declineText(declineCode),
  paymentProviderUnavailable: ({ retryAfterSeconds }) =>
    retryAfterSeconds === undefined
      ? 'Ara no es pot pagar amb targeta. Prova-ho en un moment.'
      : `Ara no es pot pagar amb targeta. Prova-ho d'aquí a ${waitText(retryAfterSeconds)}.`,
  // The pages catch it and switch to Stripe's form (lib/bank-page.ts): these words are for anywhere that doesn't.
  paymentProviderChanged: () => 'Ara es paga aquí mateix. Torna-ho a provar.',
  pinIncorrect: () => GENERIC,
  pinLocked: () => GENERIC,
  pinNotSet: () => GENERIC,
  featureDisabled: ({ feature }) =>
    feature === 'onlinePayments' || feature === 'paycomet' || feature === 'redsys'
      ? 'Ara no es pot pagar amb targeta.'
      : feature === 'webPush'
        ? 'Ara no es poden activar els avisos.'
        : 'Ara no està disponible.',
  conflict: () => CHANGED,
  internal: () => GENERIC,
};

/** The code's words, with its fields: `code` and `problem` go together, which is what lets the lookup typecheck. */
function problemText<C extends ProblemCode>(code: C, problem: ProblemOf<C>, names: Names): string {
  const message: ProblemMessages[C] = PROBLEM_MESSAGES[code];
  return message(problem, names);
}

/**
 * What a failure this version can't put words to is about: a problem code newer than the app, or one whose fields
 * didn't match the contract. `payment` when the page was paying (or the API said 402).
 */
export type ErrorFamily = 'payment' | 'network' | 'permission' | 'other';

export function errorFamily(error: unknown, context?: 'payment'): ErrorFamily {
  if (error instanceof NetworkError) return 'network';
  const status = error instanceof ApiProblem ? error.status : undefined;
  if (status === 401 || status === 403) return 'permission';
  if (context === 'payment' || status === 402) return 'payment';
  return 'other';
}

const FAMILY_MESSAGES: Readonly<Record<ErrorFamily, string>> = {
  payment: PAYMENT,
  network: NETWORK,
  permission: NOT_HERE,
  other: GENERIC,
};

/**
 * A short Catalan line for anything that went wrong, for a toast. `names` gives the name of a menu entry, variant or
 * option by its id. `context: 'payment'` while paying, so a problem this version doesn't know says the payment failed.
 */
export function errorMessage(error: unknown, names: Names = () => undefined, context?: 'payment'): string {
  const problem = error instanceof ApiProblem ? error.problem : undefined;
  if (problem === undefined) return FAMILY_MESSAGES[errorFamily(error, context)];
  return problemText(problem.code, problem, names);
}

/** What Stripe.js says went wrong (`StripeError`): its type and codes, never its `message`. */
export interface StripeFailure {
  readonly type: string;
  readonly code?: string | undefined;
  readonly decline_code?: string | undefined;
}

/** A Stripe.js failure in Catalan, from its type and codes (docs.stripe.com/error-codes). */
export function stripeErrorMessage(error: StripeFailure): string {
  switch (error.type) {
    case 'card_error':
      return declineText(error.decline_code ?? error.code);
    case 'validation_error':
      return error.code === undefined || DECLINES[error.code] === undefined
        ? 'Revisa les dades de la targeta.'
        : declineText(error.code);
    case 'api_connection_error':
      return NETWORK;
    case 'invalid_request_error':
      return error.code === 'payment_intent_authentication_failure'
        ? "El banc no ha confirmat el pagament. Torna-ho a provar o prova'n una altra."
        : PAYMENT;
    default:
      return PAYMENT;
  }
}

/** Writes a failure to the browser's console for whoever's debugging, English and all: what the page never shows. */
export function logFailure(where: string, text: string): void {
  // eslint-disable-next-line no-console -- The one place failures are logged: the console, for debugging.
  console.info(`[comandes] ${where}: ${text}`);
}
