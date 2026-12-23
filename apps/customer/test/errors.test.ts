import { describe, expect, it } from 'vitest';

import { PROBLEMS, problemType, type ProblemData } from '@comandes/contract';
import { cents, PROBLEM_CODES, type ProblemCode } from '@comandes/domain';

import { ApiProblem, NetworkError } from '../src/lib/api/index.ts';
import { errorMessage, stripeErrorMessage } from '../src/lib/errors.ts';
import { id, tableId } from './fixtures.ts';

const refresc = id('menuEntry', 5);
const nesteaCan = id('variant', 21);
const nesteaMixer = id('option', 4);
const names = new Map<string, string>([
  [refresc, 'Refresc'],
  [nesteaCan, 'Nestea'],
  [nesteaMixer, 'Nestea'],
]);
const nameOf = (key: string) => names.get(key);

const problem = (code: 'soldOut' | 'optionSoldOut', data: Record<string, unknown>) =>
  new ApiProblem({ type: problemType(code), code, status: 409, title: 'Sold out', menuEntryId: refresc, ...data });

describe('the toast for an order refused for stock', () => {
  it('names the variant whose stock item ran out', () => {
    const gone = problem('soldOut', { variantId: nesteaCan, remaining: 0, requested: 1 });
    expect(errorMessage(gone, nameOf)).toBe('Ja no queda Nestea');
    const few = problem('soldOut', { variantId: nesteaCan, remaining: 1, requested: 2 });
    expect(errorMessage(few, nameOf)).toBe('Nestea: només en queda 1');
  });

  it('names the option, with how many are left when the stock item says', () => {
    expect(errorMessage(problem('optionSoldOut', { optionId: nesteaMixer, remaining: 0 }), nameOf)).toBe(
      'Ja no queda Nestea',
    );
    expect(errorMessage(problem('optionSoldOut', { optionId: nesteaMixer, remaining: 2 }), nameOf)).toBe(
      'Nestea: només en queden 2',
    );
    // Sold out by hand: no count.
    expect(errorMessage(problem('optionSoldOut', { optionId: nesteaMixer }), nameOf)).toBe('Ja no queda Nestea');
  });

  it('keeps the entry-level words when the variant or option is unknown', () => {
    expect(errorMessage(problem('soldOut', { remaining: 0, requested: 1 }), nameOf)).toBe("Refresc s'ha esgotat");
    expect(errorMessage(problem('soldOut', { remaining: 3, requested: 4 }), nameOf)).toBe('Refresc: només en queden 3');
    expect(errorMessage(problem('optionSoldOut', { optionId: id('option', 9) }), nameOf)).toBe(
      "Refresc: una opció s'ha esgotat",
    );
    expect(errorMessage(problem('soldOut', { variantId: nesteaCan, remaining: 0, requested: 1 }))).toBe(
      "Un producte s'ha esgotat",
    );
  });
});

/** What the API would put in `detail`: English, for developers. It must never come back as the message. */
const ENGLISH = 'Card payments aren’t available right now. Paying at handover still works.';

/** One example of every problem, with its typed fields. A mapped type, so a new code needs an example here too. */
const EXAMPLES: { readonly [C in ProblemCode]: ProblemData<C> } = {
  validation: { issues: [{ path: ['lines', 0, 'quantity'], message: 'Too small' }] },
  unauthorized: {},
  forbidden: { action: 'order.create' },
  approvalRequired: { action: 'refund.create' },
  notFound: {},
  versionConflict: { currentVersion: 3 },
  preconditionRequired: {},
  idempotencyKeyMissing: {},
  idempotencyKeyReused: {},
  idempotencyKeyInUse: { retryAfterSeconds: 2 },
  rateLimited: { retryAfterSeconds: 30 },
  eventNotOpen: { eventStatus: 'closed' },
  orderingPaused: {},
  customerBlocked: {},
  unpaidLimitReached: { maxOpenOrders: 2, maxTotalCents: cents(3000), openOrders: 2, openTotalCents: cents(1250) },
  soldOut: { menuEntryId: refresc, remaining: 2, requested: 3 },
  optionSoldOut: { menuEntryId: refresc, optionId: nesteaMixer, remaining: 0 },
  unavailable: { menuEntryId: refresc, reason: 'Durant la quina' },
  priceChanged: { totalCents: cents(950), expectedTotalCents: cents(900) },
  invalidSelection: { issue: 'tooFewOptions', min: 1 },
  invalidTransition: { orderStatus: 'handedOver', command: 'cancel' },
  cancelNeedsBar: {},
  unknownTable: { tableId: tableId('k7m2q') },
  amountTooHigh: { balanceCents: cents(750) },
  amountTooLow: { minimumCents: cents(50) },
  amountChanged: {},
  refundTooHigh: { refundableCents: cents(400) },
  paymentFailed: { declineCode: 'insufficient_funds' },
  paymentProviderUnavailable: { retryAfterSeconds: 60 },
  paymentProviderChanged: { provider: 'stripe', reason: 'switched' },
  pinIncorrect: { attemptsLeft: 2 },
  pinLocked: {},
  pinNotSet: {},
  featureDisabled: { feature: 'onlinePayments' },
  conflict: {},
  internal: {},
};

/** The ApiProblem the app makes of the API's answer for `code`, with an English `detail`. */
function refusal<C extends ProblemCode>(code: C, data: ProblemData<C> = EXAMPLES[code]): ApiProblem {
  const { status } = PROBLEMS[code];
  return new ApiProblem({
    type: problemType(code),
    title: PROBLEMS[code].title,
    status,
    detail: ENGLISH,
    code,
    ...data,
  });
}

describe('the words for a problem', () => {
  it.each(PROBLEM_CODES)('says %s in Catalan, never with the API’s title or detail', (code) => {
    const error = refusal(code);
    expect(error.problem?.code).toBe(code);
    const message = errorMessage(error, nameOf);
    expect(message).not.toBe('');
    expect(message).not.toContain(ENGLISH);
    expect(message).not.toContain(PROBLEMS[code].title);
  });

  it('formats waits, money and counts from the typed fields', () => {
    expect(errorMessage(refusal('paymentProviderUnavailable'))).toBe(
      "Ara no es pot pagar amb targeta. Prova-ho d'aquí a 1 minut.",
    );
    expect(errorMessage(refusal('paymentProviderUnavailable', {}))).toBe(
      'Ara no es pot pagar amb targeta. Prova-ho en un moment.',
    );
    expect(errorMessage(refusal('amountTooLow'))).toBe('Amb targeta, com a mínim 0,50\u00a0€.');
    expect(errorMessage(refusal('amountChanged'))).toBe("L'import de la comanda ha canviat. Revisa-la.");
    expect(errorMessage(refusal('rateLimited'))).toBe('Massa intents seguits. Espera 30 segons.');
    expect(errorMessage(refusal('unpaidLimitReached'))).toBe('Ja tens 2 comandes per pagar. Aquesta, paga-la ara.');
    expect(errorMessage(refusal('paymentFailed'))).toBe('No hi ha prou saldo a la targeta.');
    expect(errorMessage(refusal('eventNotOpen', { eventStatus: 'draft' }))).toBe("Encara no s'accepten comandes.");
    expect(errorMessage(refusal('priceChanged'))).toBe('El preu ha canviat: ara són 9,50\u00a0€');
    // Only a price label moved (ADR 0013): the line's new label, or a short nudge for several.
    const line = { lineIndex: 0, menuEntryId: refresc, unitPriceCents: cents(450) };
    const relabelled = { totalCents: cents(450), expectedTotalCents: cents(450) };
    expect(
      errorMessage(refusal('priceChanged', { ...relabelled, lines: [{ ...line, priceLabel: 'Des de la Quina 4' }] })),
    ).toBe('Ara és «Des de la Quina 4». Mira la cistella.');
    expect(errorMessage(refusal('priceChanged', { ...relabelled, lines: [line, { ...line, lineIndex: 1 }] }))).toBe(
      'El preu ha canviat. Mira la cistella.',
    );
  });
});

describe('a problem this version has no words for', () => {
  const newer = (status: number) =>
    new ApiProblem({ type: 'about:blank', title: 'Bananas', status, detail: ENGLISH, code: 'tooManyBananas' });

  it('keeps its code as unknown and falls back to its family', () => {
    expect(newer(409).code).toBe('unknown');
    expect(errorMessage(newer(403))).toBe("Això no es pot fer des d'aquí.");
    expect(errorMessage(newer(402))).toBe('El pagament no ha anat bé. Prova-ho una altra vegada.');
    expect(errorMessage(newer(409), undefined, 'payment')).toBe(
      'El pagament no ha anat bé. Prova-ho una altra vegada.',
    );
    expect(errorMessage(newer(409))).toBe('Alguna cosa ha fallat. Torna-ho a provar.');
    expect(errorMessage(new NetworkError(new TypeError('Failed to fetch')), undefined, 'payment')).toBe(
      'Sense connexió. Torna-ho a provar.',
    );
  });

  it('never shows the English it came with', () => {
    for (const status of [400, 402, 403, 409, 500, 503]) expect(errorMessage(newer(status))).not.toContain(ENGLISH);
  });
});

describe('a Stripe.js failure', () => {
  it('is said in Catalan from its type and codes, never its message', () => {
    expect(stripeErrorMessage({ type: 'card_error', code: 'card_declined', decline_code: 'insufficient_funds' })).toBe(
      'No hi ha prou saldo a la targeta.',
    );
    expect(stripeErrorMessage({ type: 'card_error', code: 'card_declined', decline_code: 'generic_decline' })).toBe(
      "La targeta s'ha rebutjat. Prova'n una altra.",
    );
    expect(stripeErrorMessage({ type: 'card_error', code: 'expired_card' })).toBe('La targeta ha caducat.');
    expect(stripeErrorMessage({ type: 'validation_error', code: 'incomplete_number' })).toBe(
      'Revisa les dades de la targeta.',
    );
    expect(stripeErrorMessage({ type: 'api_connection_error' })).toBe('Sense connexió. Torna-ho a provar.');
    expect(stripeErrorMessage({ type: 'invalid_request_error', code: 'payment_intent_authentication_failure' })).toBe(
      "El banc no ha confirmat el pagament. Torna-ho a provar o prova'n una altra.",
    );
    expect(stripeErrorMessage({ type: 'api_error' })).toBe('El pagament no ha anat bé. Prova-ho una altra vegada.');
  });
});
