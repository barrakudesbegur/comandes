import { type Cents, changeToBring, type HandoverPayment, likelyCash } from '@comandes/domain';

import type { Order } from './api/index.ts';
import { eur } from './format.ts';

/**
 * «Com pagaràs?»: how they'll pay whoever brings the order, so the member comes with change or the card terminal. One
 * row of chips, each a whole answer (cash comes with the note): one tap and it's said. Optional, and asked once the
 * order is placed, when the total no longer moves.
 */
export interface HandoverPaymentChoice {
  readonly key: string;
  readonly label: string;
  readonly payment: HandoverPayment;
}

/** Whether to ask: a delivery paid when they get it, still open and owing. At the bar there's nothing to prepare. */
export function asksHowToPay(order: Order): boolean {
  return (
    (order.status === 'placed' || order.status === 'ready') &&
    order.paymentChoice === 'atHandover' &&
    order.handover.kind === 'delivery' &&
    order.money.balanceCents > 0
  );
}

/** «En efectiu, 20 €», without cents when there are none: «Amb 20 €». */
function round(amount: Cents): string {
  return eur(amount).replace(',00', '');
}

export function handoverPaymentChoices(balanceCents: Cents): readonly HandoverPaymentChoice[] {
  return [
    { key: 'card', label: 'Targeta', payment: { method: 'card' } },
    { key: 'exact', label: 'Import just', payment: { method: 'cash', cashCents: balanceCents } },
    ...likelyCash(balanceCents).map((cash) => ({
      key: String(cash),
      label: `Amb ${round(cash)}`,
      payment: { method: 'cash' as const, cashCents: cash },
    })),
  ];
}

/** Which chip says what the order has, if any does (the total may have moved since). */
export function chosenKey(
  choices: readonly HandoverPaymentChoice[],
  payment: HandoverPayment | undefined,
): string | undefined {
  if (payment === undefined) return undefined;
  return choices.find(({ payment: candidate }) =>
    candidate.method === 'cash'
      ? payment.method === 'cash' && candidate.cashCents === payment.cashCents
      : payment.method === 'card',
  )?.key;
}

/** What the member will bring, said back; empty until they've said. */
export function handoverPaymentNote(payment: HandoverPayment | undefined, balanceCents: Cents): string {
  if (payment === undefined) return '';
  if (payment.method === 'card') return 'Portarem el datàfon.';
  const change = changeToBring(payment, balanceCents);
  if (change === undefined) return 'Portarem canvi.';
  return change === 0 ? 'Perfecte, sense canvi.' : `Portarem ${eur(change)} de canvi.`;
}
