import { describe, expect, it } from 'vitest';

import { exampleId, PROBLEMS, Problem, toProblemBody, type ProblemData } from '@comandes/contract';
import { cents, normalizeTableId, PROBLEM_CODES, type ProblemCode, type TableId } from '@comandes/domain';

import { ApiError, errorFamily, errorMessage } from '../src/api/errors.ts';
import { problemMessages, waitText } from '../src/strings.ts';

/** What the API would put in `detail`: English, for developers. It must never come back as the message. */
const ENGLISH = 'Card payments aren’t available right now. Paying at handover still works.';

const table: TableId | undefined = normalizeTableId('k7m2q');
if (table === undefined) throw new Error('Bad table id');

/** One example of every problem, with its typed fields. A mapped type, so a new code needs an example here too. */
const EXAMPLES: { readonly [C in ProblemCode]: ProblemData<C> } = {
  validation: { issues: [{ path: ['lines', 0, 'quantity'], message: 'Too small' }] },
  unauthorized: {},
  forbidden: { action: 'refund.create' },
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
  unpaidLimitReached: { maxOpenOrders: 1, maxTotalCents: cents(3000), openOrders: 1, openTotalCents: cents(1250) },
  soldOut: { menuEntryId: exampleId('menuEntry'), remaining: 2, requested: 3 },
  optionSoldOut: { menuEntryId: exampleId('menuEntry'), optionId: exampleId('option'), remaining: 0 },
  unavailable: { menuEntryId: exampleId('menuEntry'), reason: 'Durant la quina' },
  priceChanged: { totalCents: cents(950), expectedTotalCents: cents(900) },
  invalidSelection: { issue: 'tooFewOptions', min: 1 },
  invalidTransition: { orderStatus: 'handedOver', command: 'cancel' },
  cancelNeedsBar: {},
  unknownTable: { tableId: table },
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
  featureDisabled: { feature: 'tapToPay' },
  conflict: {},
  internal: {},
};

/** The ApiError the app makes of the API's answer for `code`, with an English `detail`. */
function refusal<C extends ProblemCode>(code: C, data: ProblemData<C> = EXAMPLES[code]): ApiError {
  const { status } = PROBLEMS[code];
  const body = Problem.parse(toProblemBody({ code, status, message: ENGLISH, data }));
  return new ApiError('problem', `${code} ${String(status)}: ${ENGLISH}`, { status, problem: body });
}

describe('the words for a problem', () => {
  it('has words for every code the contract has', () => {
    for (const code of PROBLEM_CODES) expect(typeof problemMessages[code]).toBe('function');
  });

  it.each(PROBLEM_CODES)('says %s in Catalan, never with the API’s title or detail', (code) => {
    const message = errorMessage(refusal(code));
    expect(message).not.toBe('');
    expect(message).not.toContain(ENGLISH);
    expect(message).not.toContain(PROBLEMS[code].title);
  });

  it('says when card payments come back, from retryAfterSeconds (the Tap to Pay failure of 1 Dec 2026)', () => {
    expect(errorMessage(refusal('paymentProviderUnavailable'), 'payment')).toBe(
      "Ara no es pot cobrar amb targeta. Torna-ho a provar d'aquí a 1 minut.",
    );
    expect(errorMessage(refusal('paymentProviderUnavailable', { retryAfterSeconds: 5 }))).toBe(
      "Ara no es pot cobrar amb targeta. Torna-ho a provar d'aquí a 5 segons.",
    );
    expect(errorMessage(refusal('paymentProviderUnavailable', {}))).toBe(
      'Ara no es pot cobrar amb targeta. Torna-ho a provar en una estona.',
    );
  });

  it('says which provider to pay with now when the event switched (ADR 0015)', () => {
    expect(errorMessage(refusal('paymentProviderChanged'))).toBe('Ara es paga amb Stripe. Torna-ho a provar.');
    expect(errorMessage(refusal('paymentProviderChanged', { provider: 'stripe', reason: 'unavailable' }))).toBe(
      'Ara es paga amb Stripe. Torna-ho a provar.',
    );
  });

  it('formats money, counts and statuses from the typed fields', () => {
    expect(errorMessage(refusal('amountTooLow'))).toBe('Amb targeta, com a mínim 0,50\u00a0€.');
    expect(errorMessage(refusal('priceChanged'))).toBe('El preu ha canviat: ara són 9,50\u00a0€.');
    expect(errorMessage(refusal('soldOut'))).toBe('Només en queden 2');
    expect(errorMessage(refusal('soldOut', { menuEntryId: exampleId('menuEntry'), remaining: 0, requested: 1 }))).toBe(
      'Esgotat',
    );
    expect(errorMessage(refusal('invalidTransition'))).toBe('Ja no es pot: la comanda està lliurada.');
    expect(errorMessage(refusal('invalidSelection', { issue: 'tooManyOptions', max: 2 }))).toBe("Tria'n com a molt 2.");
    expect(errorMessage(refusal('pinIncorrect'))).toBe('PIN incorrecte · queden 2 intents');
    expect(errorMessage(refusal('rateLimited'))).toBe('Massa intents. Espera 30 segons.');
  });

  it('names a decline when Stripe says why, and says the card was refused otherwise', () => {
    expect(errorMessage(refusal('paymentFailed'))).toBe('No hi ha prou saldo a la targeta.');
    expect(errorMessage(refusal('paymentFailed', { declineCode: 'do_not_honor' }))).toBe(
      "Targeta rebutjada. Prova'n una altra.",
    );
    expect(errorMessage(refusal('paymentFailed', {}))).toBe('El pagament no ha anat bé. Torna-ho a provar.');
  });
});

describe('a problem this version has no words for', () => {
  /** A newer code, or a known one whose fields didn't match: the client keeps no typed problem. */
  const unknown = (status: number) =>
    new ApiError('problem', `tooManyBananas ${String(status)}: ${ENGLISH}`, { status });

  it('falls back to its family', () => {
    expect(errorFamily(unknown(403))).toBe('permission');
    expect(errorMessage(unknown(403))).toBe('No tens permís per fer això.');
    expect(errorFamily(unknown(402))).toBe('payment');
    expect(errorMessage(unknown(409), 'payment')).toBe('El pagament no ha anat bé. Torna-ho a provar.');
    expect(errorMessage(unknown(409))).toBe('No ha anat bé. Torna-ho a provar.');
    expect(errorMessage(new ApiError('network', 'Failed to fetch'), 'payment')).toBe(
      'Sense connexió. Torna-ho a provar.',
    );
  });

  it('never shows the English it came with', () => {
    for (const status of [400, 402, 403, 409, 500, 503]) expect(errorMessage(unknown(status))).not.toContain(ENGLISH);
  });
});

describe('a wait', () => {
  it('reads in seconds, then whole minutes rounded up', () => {
    expect(waitText(1)).toBe('1 segon');
    expect(waitText(45)).toBe('45 segons');
    expect(waitText(60)).toBe('1 minut');
    expect(waitText(61)).toBe('2 minuts');
  });
});
