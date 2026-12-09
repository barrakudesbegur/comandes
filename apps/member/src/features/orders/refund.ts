import type { z } from 'zod';

import type { RefundInput } from '@comandes/contract';
import {
  cents,
  planRefund,
  refundableByPayment,
  refundAmountForLines,
  refundedLineIds,
  sumCents,
  ZERO_CENTS,
  type Cents,
  type LineId,
  type MemberId,
  type RefundId,
  type RefundRoute,
  type Timestamp,
} from '@comandes/domain';

import type { Order } from '@/api';

import { lineTitle, refundRoutes, withMoney, type OrderLine, type Refund, type RefundRouteTotal } from './model.ts';

/**
 * «Retornar» (domain.md › Refund; SharedDevice › (b) «Retornar 2,50 € · Cervesa · comanda 21»): a manager gives back
 * some lines, or an amount, of any order that took money, in any state: handed over, cancelled, a sale on the spot.
 * The money goes back by the methods it was paid with, newest payment first (the domain's `planRefund`, so the app
 * shows exactly what the API will do): cash out of this device's box, card through its provider (Stripe or a bank),
 * the datàfon by hand.
 *
 * The API refunds whole lines (`kind: 'lines'`: they stop counting) or an amount (`kind: 'amount'`). Picking some of a
 * line's units («1 de 2 × Cervesa») goes as an amount, with a note naming them, in one request: one approval, one
 * record. Free of React Native, so it's unit tested (test/orders-refund.test.ts).
 */

export type RefundBody = z.output<typeof RefundInput>;

/** The reasons a manager picks. The rest (`idCheckFailed`, `orderCancelled`…) come from other changes. */
export const REFUND_CHOICES = ['mistake', 'complaint', 'other'] as const;
export type RefundChoice = (typeof REFUND_CHOICES)[number];

/** The API's limit on a refund's note. */
export const REFUND_NOTE_MAX = 200;

/** What can still go back: each succeeded payment, less the refunds on it that haven't failed. */
export function refundableCents(order: Pick<Order, 'payments' | 'refunds'>): Cents {
  return sumCents(refundableByPayment(order.payments, order.refunds).values());
}

/** Whether the order offers «Retornar»: some money it took can still go back. */
export function canRefund(order: Pick<Order, 'payments' | 'refunds'>): boolean {
  return refundableCents(order) > 0;
}

/**
 * The lines that can be refunded one by one: they still cost something (not removed, given away or refunded), on an
 * order that still counts. A cancelled or expired order owes nothing, so only an amount can go back from it.
 */
export function refundableLines(order: Pick<Order, 'status' | 'lines' | 'refunds'>): readonly OrderLine[] {
  if (order.status === 'cancelled' || order.status === 'expired') return [];
  const refunded = refundedLineIds(order.refunds);
  return order.lines.filter(
    (line) =>
      line.removed === undefined && line.giveAway === undefined && !refunded.has(line.id) && line.totalCents > 0,
  );
}

/** Which units of which lines, or an amount typed on the keypad. */
export type RefundPick =
  | { readonly kind: 'lines'; readonly units: ReadonlyMap<LineId, number> }
  | { readonly kind: 'amount'; readonly amountCents: Cents };

/** What some units of a line are worth: its total in proportion, and exactly its total for all of them. */
export function unitsCents(line: Pick<OrderLine, 'quantity' | 'totalCents'>, units: number): Cents {
  const whole = Math.min(Math.max(0, Math.floor(units)), line.quantity);
  if (whole === line.quantity) return line.totalCents;
  return cents(Math.round((line.totalCents * whole) / line.quantity));
}

interface PickedLine {
  readonly line: OrderLine;
  readonly units: number;
}

/** The picked lines with at least one unit, in the order's order, each capped at its quantity. */
function pickedLines(order: Pick<Order, 'status' | 'lines' | 'refunds'>, units: ReadonlyMap<LineId, number>) {
  return refundableLines(order).flatMap((line): PickedLine[] => {
    const picked = Math.min(Math.floor(units.get(line.id) ?? 0), line.quantity);
    return picked > 0 ? [{ line, units: picked }] : [];
  });
}

/** What the pick gives back. */
export function pickedCents(order: Pick<Order, 'status' | 'lines' | 'refunds'>, pick: RefundPick): Cents {
  if (pick.kind === 'amount') return pick.amountCents;
  return sumCents(pickedLines(order, pick.units).map((picked) => unitsCents(picked.line, picked.units)));
}

export type RefundProblem =
  | { readonly kind: 'empty' }
  /** More than the payments still hold: at most `maxCents`. */
  | { readonly kind: 'tooHigh'; readonly maxCents: Cents };

/** Why the pick can't be refunded yet, or undefined when it can. */
export function checkPick(order: Order, pick: RefundPick): RefundProblem | undefined {
  const amount = pickedCents(order, pick);
  if (amount <= 0) return { kind: 'empty' };
  const max = refundableCents(order);
  if (amount > max) return { kind: 'tooHigh', maxCents: max };
  return undefined;
}

/** «2 Estrelles», or «1 de 2 Estrelles» for some of a line's units. */
export function pickedLabel(line: OrderLine, units: number): string {
  return units >= line.quantity ? lineTitle(line) : `${String(units)} de ${lineTitle(line)}`;
}

/** «Estrella · 2 × Patates xips»: what the pick covers, for the confirmation and the success. Empty for an amount. */
export function pickedSummary(order: Order, pick: RefundPick): string {
  if (pick.kind === 'amount') return '';
  return pickedLines(order, pick.units)
    .map((picked) => lineTitle(picked.line, picked.units))
    .join(' · ');
}

function clip(text: string): string {
  return text.length <= REFUND_NOTE_MAX ? text : `${text.slice(0, REFUND_NOTE_MAX - 1)}…`;
}

/**
 * The request for a pick: whole lines as `lines` (they stop counting); some of a line's units, or an amount, as
 * `amount`, with the picked units in the note so the history says what went back. Undefined while the pick can't go.
 */
export function refundBody(order: Order, pick: RefundPick, reason: RefundChoice, note: string): RefundBody | undefined {
  if (checkPick(order, pick) !== undefined) return undefined;
  const typed = note.trim();
  if (pick.kind === 'amount') {
    return { kind: 'amount', amountCents: pick.amountCents, reason, ...(typed === '' ? {} : { note: clip(typed) }) };
  }
  const picked = pickedLines(order, pick.units);
  if (picked.every((entry) => entry.units >= entry.line.quantity)) {
    return {
      kind: 'lines',
      lineIds: picked.map((entry) => entry.line.id),
      reason,
      ...(typed === '' ? {} : { note: clip(typed) }),
    };
  }
  const which = picked.map((entry) => pickedLabel(entry.line, entry.units)).join(', ');
  return {
    kind: 'amount',
    amountCents: pickedCents(order, pick),
    reason,
    note: clip(typed === '' ? which : `${which}: ${typed}`),
  };
}

/** What a request gives back: the lines' totals, or the amount. Undefined when its lines can't be refunded. */
export function bodyCents(order: Pick<Order, 'lines' | 'refunds'>, body: RefundBody): Cents | undefined {
  if (body.kind === 'amount') return cents(body.amountCents);
  const amount = refundAmountForLines(order, order.refunds, body.lineIds);
  return amount.ok ? amount.value : undefined;
}

/** How an amount goes back, by route: «cash 2,50 €», «card 3,00 €». Empty when it can't. */
export function refundRoutesFor(order: Pick<Order, 'payments' | 'refunds'>, amountCents: Cents): RefundRouteTotal[] {
  if (amountCents <= 0) return [];
  const plan = planRefund(order.payments, order.refunds, amountCents);
  return plan.ok ? refundRoutes(plan.value) : [];
}

/** Whether a refund by this route is done at once (cash, the datàfon), or waits for its provider to confirm it. */
export function refundDoneAtOnce(route: RefundRoute): boolean {
  switch (route) {
    case 'cashBox':
    case 'externalTerminal':
      return true;
    case 'stripe':
    case 'paycomet':
    case 'redsys':
      return false;
  }
}

/**
 * The order once the refund is made, before the server answers: a record per payment it comes from, as the API makes
 * them (cash and the datàfon succeed at once; a card refund stays `pending` until Stripe or PAYCOMET confirms it),
 * and the money worked out again. The server's answer replaces it.
 */
export function optimisticRefund(
  order: Order,
  change: {
    readonly body: RefundBody;
    readonly memberId: MemberId;
    readonly approverId?: MemberId | undefined;
    readonly now: Timestamp;
    readonly newId: () => RefundId;
  },
): Order {
  const amount = bodyCents(order, change.body);
  if (amount === undefined || amount <= 0) return order;
  const plan = planRefund(order.payments, order.refunds, amount);
  if (!plan.ok) return order;
  const lineIds = change.body.kind === 'lines' ? [...new Set(change.body.lineIds)] : [];
  const note = change.body.note;
  const added = plan.value.map((allocation): Refund => {
    const immediate = refundDoneAtOnce(allocation.route);
    return {
      id: change.newId(),
      orderId: order.id,
      paymentId: allocation.paymentId,
      method: allocation.method,
      route: allocation.route,
      amountCents: allocation.amountCents,
      status: immediate ? 'succeeded' : 'pending',
      lineIds,
      reason: change.body.reason,
      ...(note === undefined ? {} : { note }),
      memberId: change.memberId,
      ...(change.approverId === undefined ? {} : { approverId: change.approverId }),
      createdAt: change.now,
      ...(immediate ? { succeededAt: change.now } : {}),
    };
  });
  return withMoney({
    ...order,
    version: order.version + 1,
    updatedAt: change.now,
    refunds: [...order.refunds, ...added],
  });
}

/** What came out of cash: the part of these refunds a cash box gave back. */
export function cashOut(routes: readonly RefundRouteTotal[]): Cents {
  return routes.find((route) => route.route === 'cashBox')?.amountCents ?? ZERO_CENTS;
}
