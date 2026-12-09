import type { RedsysConfig } from '../../env.ts';
import { signedForm } from './form.ts';
import type { RedsysPayments, RedsysStatus } from './payments.ts';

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
      return Promise.resolve(outcomes.get(order) ?? { state: 'pending', refundedCents: [] });
    },
    refund(input) {
      const status = outcomes.get(input.order);
      if (status !== undefined) {
        outcomes.set(input.order, { ...status, refundedCents: [...status.refundedCents, input.amountCents] });
      }
      return Promise.resolve();
    },
    probe() {
      return Promise.resolve('ok');
    },
  };
}
