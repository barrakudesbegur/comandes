import type { Order } from './api/index.ts';
import { latestBankPayment, recallReturn, type ReturnState, returnState, viewWithReturn } from './bank-page.ts';
import { type BizumState, bizumState, viewWithBizum } from './bizum.ts';
import { type OrderView, orderView } from './orders.ts';

/**
 * An order as its customer sees it while it's being paid on the phone. An order that still waits for its payment
 * (`awaitingPayment`) has nothing else to say, so its big card says how the payment goes; with no payment on its way
 * it says «Falta pagar-la». One that's placed keeps saying where it is (it's being prepared, or waits to be collected),
 * and what happens to a payment tried meanwhile goes next to the button (`payNote`).
 */
export function payingView(order: Order, back: ReturnState | undefined, bizum: BizumState | undefined): OrderView {
  const view = orderView(order);
  if (order.status !== 'awaitingPayment') return view;
  return viewWithBizum(viewWithReturn(view, back), bizum);
}

/** The same, for a list: from what this phone remembers of the order's payment. */
export function listedView(order: Order, nowMs = Date.now()): OrderView {
  if (order.status !== 'awaitingPayment') return orderView(order);
  return payingView(order, returnState(recallReturn(order.id, nowMs), order, nowMs), bizumState(order, nowMs));
}

/** Whether the phone can offer to pay it now: it's open, owes something, and no payment is on its way. */
export function offersPaying(
  order: Pick<Order, 'status' | 'money'>,
  back: ReturnState | undefined,
  bizum: BizumState | undefined,
): boolean {
  if (order.status !== 'awaitingPayment' && order.status !== 'placed' && order.status !== 'ready') return false;
  if (order.money.balanceCents <= 0) return false;
  return back !== 'confirming' && back !== 'late' && bizum !== 'waiting';
}

/** A payment tried on an order that's placed: what became of it, said next to «Paga ara amb el mòbil». */
export function payNote(
  order: Order,
  back: ReturnState | undefined,
  bizum: BizumState | undefined,
): { readonly text: string; readonly tone: 'info' | 'warn' } | undefined {
  if ((order.status !== 'placed' && order.status !== 'ready') || bizum === 'waiting') return undefined;
  if (back === 'confirming') return { text: 'Confirmant el pagament…', tone: 'info' };
  if (back === 'late') {
    return { text: "El pagament encara no ens ha arribat. Si t'han cobrat, no tornis a pagar.", tone: 'warn' };
  }
  if (bizum === 'lapsed') return { text: "No s'ha acceptat el Bizum a temps.", tone: 'warn' };
  // One that failed before it was placed (they chose to pay later since) is history.
  const latest = latestBankPayment(order);
  const tried = latest?.status === 'failed' && latest.createdAt > (order.placedAt ?? order.createdAt);
  return back === 'failed' || tried ? { text: "No s'ha pogut pagar amb el mòbil.", tone: 'warn' } : undefined;
}
