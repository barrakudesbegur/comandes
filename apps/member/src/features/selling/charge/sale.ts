import type { z } from 'zod';

import type { OrderCreateInput } from '@comandes/contract';
import { ZERO_CENTS, type Cents, type EventId, type GiveAwayInput } from '@comandes/domain';

import type { Order } from '@/api/types';

import { cartCount, cartToOrderLines, type CartLine } from '../cart/cart.ts';
import type { HandoverBody } from '../checkout/checkout.ts';
import { s } from '../strings.ts';

/**
 * A sale: a checked-out cart that becomes an order together with its first payment («Cobrar ara»), or on its own
 * («Cobrar després»). Nothing is sent until the member picks how it's paid, so backing out of the charge sheet leaves
 * no order behind.
 *
 * The order's `POST /orders` has one Idempotency-Key for the sale's whole life (`orderKey`). Every payment of the
 * sale sends the order first with that key: the first time the API creates it, every later time it replays the same
 * answer. So a payment queued offline needs no order id from an earlier response, and a sale's order and its payments
 * replay in order after a drop or a restart (ADR 0007).
 */
export type OrderCreateBody = z.input<typeof OrderCreateInput>;

/** What a mutation carries to create (or replay) the sale's order. JSON, so it persists with a paused mutation. */
export interface SaleOrder {
  readonly eventId: EventId;
  readonly orderKey: string;
  readonly body: OrderCreateBody;
}

export interface Sale extends SaleOrder {
  /** Local, to tell sales apart on screen. */
  readonly draftId: string;
  readonly lines: readonly CartLine[];
  readonly totalCents: Cents;
  readonly count: number;
  readonly handoverKind: HandoverBody['kind'];
  /** The cart lines handed over as it's placed, from the tray (ADR 0010). */
  readonly handOverNow?: readonly string[];
}

export interface NewSaleInput {
  readonly eventId: EventId;
  readonly lines: readonly CartLine[];
  readonly handover: HandoverBody;
  readonly customerName?: string | undefined;
  /** What the app showed, sent as `expectedTotalCents`: a price changed meanwhile fails with `priceChanged`. */
  readonly totalCents: Cents;
  /** Two fresh keys: the draft's id and the order's Idempotency-Key. */
  readonly newKey: () => string;
  /** The cart lines handed over as it's placed, from the tray (ADR 0010). */
  readonly handOverNow?: readonly string[];
}

export function newSale(input: NewSaleInput): Sale {
  const name = input.customerName?.trim();
  const body: OrderCreateBody = {
    lines: cartToOrderLines(input.lines, undefined, input.handOverNow),
    handover: input.handover,
    ...(name === undefined || name === '' ? {} : { customerName: name }),
    expectedTotalCents: input.totalCents,
  };
  return {
    draftId: input.newKey(),
    eventId: input.eventId,
    orderKey: input.newKey(),
    body,
    lines: input.lines,
    totalCents: input.totalCents,
    count: cartCount(input.lines),
    handoverKind: input.handover.kind,
    ...(input.handOverNow === undefined || input.handOverNow.length === 0 ? {} : { handOverNow: input.handOverNow }),
  };
}

export function saleOrder(sale: Sale): SaleOrder {
  return { eventId: sale.eventId, orderKey: sale.orderKey, body: sale.body };
}

/**
 * «Invitació» on a sale nobody paid yet: the same order with every line given away, so it costs nothing. It's
 * another body, so it gets its own key (a key sent again with another body is refused).
 */
export function giveAwaySaleOrder(sale: Sale, giveAway: GiveAwayInput): SaleOrder {
  return {
    eventId: sale.eventId,
    orderKey: `${sale.orderKey}.gift`,
    body: {
      ...sale.body,
      lines: cartToOrderLines(sale.lines, giveAway, sale.handOverNow),
      expectedTotalCents: ZERO_CENTS,
    },
  };
}

/**
 * What to tell the customer of a sale with something still to come: the number they'll be called by, or the table it
 * goes to. Undefined for a sale on the spot, and until the order is back (offline, it's only queued).
 */
export function saleHandoff(
  order: Pick<Order, 'handover' | 'number'> | undefined,
): { readonly label: string; readonly detail: string } | undefined {
  if (order === undefined) return undefined;
  if (order.handover.kind === 'delivery') {
    const { destination } = order.handover;
    const label = destination.kind === 'table' ? s.done2.toTable(destination.tableLabel) : destination.place;
    return { label, detail: s.done2.weBring(order.number) };
  }
  if (order.handover.kind !== 'pickup' || order.number === undefined) return undefined;
  return { label: s.done2.number(order.number), detail: s.done2.theyCollect };
}
