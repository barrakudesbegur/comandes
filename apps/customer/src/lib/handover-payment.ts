import type { HandoverPayment } from '@comandes/domain';

import type { PayMethod } from './pay-method.ts';

/**
 * How they said they'll pay at handover (in the cart, or on the order's page: components/HowToPay.svelte), as the card
 * it picks: cash is «Efectiu», a card at handover is the «Datàfon». Nothing said, nothing picked.
 */
export function saidMethod(said: HandoverPayment | undefined): PayMethod | undefined {
  if (said === undefined) return undefined;
  return said.method === 'card' ? 'terminal' : 'cash';
}
