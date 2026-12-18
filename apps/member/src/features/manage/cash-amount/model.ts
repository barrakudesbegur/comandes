import { ASK_CASH_AMOUNT_MODES, type AskCashAmount } from '@comandes/domain';

import type { Event } from '@/api';

/**
 * «Eines de responsable» › «Amb què pagaran en efectiu?» (the user, 18 Dec): where customers paying cash are asked
 * which notes and coins they'll hand over, so whoever brings the order has the change. In the cart and on the order's
 * page, only on the order's page, or never. Free of React Native, so it's unit tested (test/manage-cash-amount.test.ts).
 */
export const ASK_CASH_AMOUNT_ORDER: readonly AskCashAmount[] = ASK_CASH_AMOUNT_MODES;

export function withAskCashAmount<E extends { readonly askCashAmount: AskCashAmount }>(
  event: E,
  askCashAmount: AskCashAmount,
): E {
  return { ...event, askCashAmount };
}

export type { Event };
