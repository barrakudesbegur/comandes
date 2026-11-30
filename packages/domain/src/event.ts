import type { EventStatus } from './enums.ts';
import type { OrderId } from './ids.ts';
import type { Order } from './order.ts';
import type { DomainProblem } from './problems.ts';
import { err, ok, type Result } from './result.ts';

/**
 * The event lifecycle (domain.md › Event lifecycle): draft, open, closed, and reopening a closed event to fix a
 * mistake. Everyday work and customer orders happen only while it's open.
 */
export const EVENT_COMMANDS = ['open', 'close', 'reopen'] as const;
export type EventCommand = (typeof EVENT_COMMANDS)[number];

const EVENT_TRANSITIONS: Readonly<Record<EventCommand, { readonly from: EventStatus; readonly to: EventStatus }>> = {
  open: { from: 'draft', to: 'open' },
  close: { from: 'open', to: 'closed' },
  reopen: { from: 'closed', to: 'open' },
};

export function nextEventStatus(status: EventStatus, command: EventCommand): Result<EventStatus, DomainProblem> {
  const transition = EVENT_TRANSITIONS[command];
  return status === transition.from ? ok(transition.to) : err({ code: 'eventNotOpen', eventStatus: status });
}

/** What closing does, in order. The member app's «Tancar l'esdeveniment» walks through what remains. */
export const CLOSING_STEPS = [
  'closeLeftoverOrders',
  'expirePayNowOrders',
  'countCashBoxes',
  'sendFinalReport',
  'expireSharedDevices',
  'endInvitations',
] as const;
export type ClosingStep = (typeof CLOSING_STEPS)[number];

export interface ClosePlan {
  /** Placed and ready orders, closed as handed over with `autoClosed` set. */
  readonly autoClose: readonly OrderId[];
  /** Of those, the ones that still owe money: listed as unpaid in the report. */
  readonly autoClosedUnpaid: readonly OrderId[];
  /** Orders paid now still waiting for their payment: they expire and give their stock back. */
  readonly expire: readonly OrderId[];
}

export function planEventClose(
  orders: Iterable<Pick<Order, 'id' | 'status'> & { readonly balanceCents: number }>,
): ClosePlan {
  const autoClose: OrderId[] = [];
  const autoClosedUnpaid: OrderId[] = [];
  const expire: OrderId[] = [];
  for (const order of orders) {
    if (order.status === 'placed' || order.status === 'ready') {
      autoClose.push(order.id);
      if (order.balanceCents > 0) autoClosedUnpaid.push(order.id);
    } else if (order.status === 'awaitingPayment') {
      expire.push(order.id);
    }
  }
  return { autoClose, autoClosedUnpaid, expire };
}

/** Customer push subscriptions are deleted when the customer's orders close, or 24 h after the event closes. */
export const PUSH_SUBSCRIPTION_RETENTION_AFTER_CLOSE_MS = 24 * 60 * 60 * 1000;
