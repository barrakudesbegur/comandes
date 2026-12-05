import type { Config } from '../../env.ts';
import type { PaycometPayments, PaycometStatus } from './payments.ts';

/**
 * The local PAYCOMET fake (`PAYCOMET_API_TOKEN=fake`, only on a local Worker on localhost: src/env.ts), to try the
 * whole flow before a sandbox terminal exists. Its page is ours, `/v1/paycomet/fake/{ref}` (./fake-page.ts): «Pagar»
 * and «Fallar» send a properly signed notification through the real handler, then return like PAYCOMET does.
 *
 * What the page did is kept in this isolate's memory, for `/info`; anything it doesn't know is `pending`.
 */

const outcomes = new Map<string, PaycometStatus>();

export function recordFakeOutcome(ref: string, status: PaycometStatus): void {
  outcomes.set(ref, status);
}

export function fakePaycometPayments(config: Pick<Config, 'publicOrigin'>): PaycometPayments {
  return {
    createForm(input) {
      // `PaymentRedirect.url` is https only, like PAYCOMET's page.
      if (!config.publicOrigin.startsWith('https://')) {
        return Promise.reject(
          new Error(
            'The local PAYCOMET fake needs an https origin: set PUBLIC_ORIGIN=https://localhost:8787 in .dev.vars and ' +
              'run `npx wrangler dev --local-protocol https`.',
          ),
        );
      }
      return Promise.resolve({ url: `${config.publicOrigin}/v1/paycomet/fake/${input.ref}` });
    },
    info(ref) {
      return Promise.resolve(outcomes.get(ref) ?? { state: 'pending', refundedCents: [] });
    },
    refund(input) {
      const status = outcomes.get(input.ref);
      if (status !== undefined) {
        outcomes.set(input.ref, { ...status, refundedCents: [...status.refundedCents, input.amountCents] });
      }
      return Promise.resolve();
    },
  };
}
