import { type Cents, cents } from '@comandes/domain';

import type { RedsysConfig } from '../../env.ts';
import type { BizumStart } from './bizum.ts';
import { signedForm } from './form.ts';
import type { FormPaid, RedsysPayments, RedsysStatus } from './payments.ts';

/** comandes' page for a try. https only, as `PaymentRedirect.url` is. */
function pageUrl(publicOrigin: string, ref: string): string {
  if (!publicOrigin.startsWith('https://')) {
    throw new Error(
      'The local Redsys fake needs an https origin: set PUBLIC_ORIGIN=https://localhost:8787 in .dev.vars and run ' +
        '`npx wrangler dev --local-protocol https`.',
    );
  }
  return `${publicOrigin}/v1/redsys/pay/${ref}`;
}

/**
 * The local Redsys fake (`REDSYS_SECRET_KEY=fake`, only on a local Worker on localhost: src/env.ts), to try the whole
 * flow without Redsys. comandes' page posts its signed form (signed with Redsys's public test key) to our own
 * `/v1/redsys/fake/realizarPago` (./fake-page.ts), whose buttons send a properly signed notification through the real
 * handler, then come back like Redsys does, with the signed fields in the query.
 *
 * What the page did is kept in this isolate's memory, for the query; anything it doesn't know is `pending`.
 */

const outcomes = new Map<string, RedsysStatus>();

/**
 * The fake's Bizum, by the number's last digit, so every path can be tried locally: 1 rejected in the bank's app,
 * 2 never answered (Bizum gives up after 4 minutes), 3 a bank without requests to pay (Redsys's page, on Bizum),
 * 4 Bizum's own confirmation (Redsys's page, backed up), 9 no Bizum; anything else approved. An approval or a rejection
 * lands 5 seconds after the request, and only the query sees it (as on a laptop, where Redsys's notification can't
 * reach): the room's polling pays the order.
 */
export const FAKE_BIZUM_DELAY_MS = 5_000;

interface FakeRequest {
  readonly at: number;
  readonly amountCents: number;
  readonly answer: 'approve' | 'reject' | 'ignore';
}

const requests = new Map<string, FakeRequest>();

function fakeBizumStart(order: string, amountCents: number, phone: string, nowMs: number): BizumStart {
  const last = phone.at(-1);
  switch (last) {
    case '3':
      return { kind: 'noRequestToPay', code: 'BIZ00202' };
    case '4':
      return { kind: 'backup', idOper: `FAKE${order}` };
    case '9':
      return { kind: 'notBizum', code: 'BIZ00009' };
    default:
      requests.set(order, {
        at: nowMs,
        amountCents,
        answer: last === '1' ? 'reject' : last === '2' ? 'ignore' : 'approve',
      });
      return { kind: 'sent' };
  }
}

/** What the fake's query says about a request to pay, once its answer has landed. */
function fakeBizumStatus(order: string, nowMs: number): RedsysStatus | undefined {
  const request = requests.get(order);
  if (request === undefined || request.answer === 'ignore' || nowMs - request.at < FAKE_BIZUM_DELAY_MS) {
    return undefined;
  }
  return request.answer === 'approve'
    ? { state: 'succeeded', amountCents: cents(request.amountCents), authCode: 'FAKE68', refundedCents: [] }
    : { state: 'failed', failureReason: 'Redsys: 0184', refundedCents: [] };
}

/** A card payment the fake authorises at once, which its query remembers. */
function fakePaid(order: string, amountCents: Cents): FormPaid {
  outcomes.set(order, { state: 'succeeded', amountCents, authCode: 'FAKE21', refundedCents: [] });
  return { kind: 'paid', amountCents, authCode: 'FAKE21', fields: {} };
}

export function recordFakeRedsysOutcome(order: string, status: RedsysStatus): void {
  outcomes.set(order, status);
}

export function fakeRedsysPayments(redsys: RedsysConfig, publicOrigin: string): RedsysPayments {
  return {
    pageUrl: (ref) => pageUrl(publicOrigin, ref),
    form(input) {
      return signedForm(redsys, `${publicOrigin}/v1/redsys/fake/realizarPago`, input);
    },
    status(order) {
      return Promise.resolve(
        outcomes.get(order) ?? fakeBizumStatus(order, Date.now()) ?? { state: 'pending', refundedCents: [] },
      );
    },
    bizumRequest(input) {
      return Promise.resolve(fakeBizumStart(input.order, input.amountCents, input.phone, Date.now()));
    },
    refund(input) {
      const status = outcomes.get(input.order) ?? fakeBizumStatus(input.order, Date.now());
      if (status !== undefined) {
        outcomes.set(input.order, { ...status, refundedCents: [...status.refundedCents, input.amountCents] });
      }
      return Promise.resolve();
    },
    // A kept card pays at once, but 2,02 € asks for the bank's check and 3,03 € is refused, to try each way locally.
    cardPayment(input) {
      if (input.amountCents === 202) return Promise.resolve({ kind: 'confirm', why: 'fake' });
      if (input.amountCents === 303) return Promise.resolve({ kind: 'refused', code: '0190', forget: false });
      outcomes.set(input.order, {
        state: 'succeeded',
        amountCents: input.amountCents,
        authCode: 'FAKE02',
        refundedCents: [],
      });
      return Promise.resolve({ kind: 'paid', amountCents: input.amountCents, authCode: 'FAKE02' });
    },
    // A card typed in our own form (Redsys's real test frame), the same way: 2,02 € goes to the fake's page instead of a
    // bank's check, and 3,03 € is refused. A card to keep needs Redsys's own word for it, so the fake keeps none here.
    formPayment(input) {
      if (input.amountCents === 202) return Promise.resolve({ kind: 'bankPage', why: 'fake' });
      if (input.amountCents === 303) return Promise.resolve({ kind: 'refused', code: '0190' });
      return Promise.resolve(fakePaid(input.order, input.amountCents));
    },
    finishCheck(input) {
      return Promise.resolve(fakePaid(input.order, input.amountCents));
    },
    dropCard() {
      return Promise.resolve();
    },
    probe() {
      return Promise.resolve('ok');
    },
  };
}
