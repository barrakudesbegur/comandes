import type { z } from 'zod';

import type { HandoverInput } from '@comandes/contract';
import { MAX_LINES_PER_ORDER, type TableId } from '@comandes/domain';

import { priceCart, type CartLine, type PriceCartContext, type PricedCart } from '../cart/cart.ts';
import { s } from '../strings.ts';

/**
 * Checkout (screens.md › Nova › Checkout): the handover («Ara», the default; «A taula» with a table or another place;
 * «Recollida», optionally with where the customer will be, ADR 0014), an optional customer name, then «Cobrar ara» or
 * «Cobrar després». Pure, so its validation is unit tested.
 */
export type HandoverChoice = 'now' | 'table' | 'pickup';

export const HANDOVER_CHOICES: readonly HandoverChoice[] = ['now', 'table', 'pickup'];

export type Destination =
  | { readonly kind: 'table'; readonly tableId: TableId; readonly label: string; readonly area?: string }
  | { readonly kind: 'place'; readonly place: string };

export interface CheckoutState {
  readonly handover: HandoverChoice;
  /** Kept when switching away from «A taula», so switching back doesn't lose it. */
  readonly destination?: Destination;
  /**
   * «Recollida», optionally: where the customer will be («On serà?»), so a member can bring it if they don't come
   * (ADR 0014). Its own field: a pickup only says where when the member chose it for the pickup.
   */
  readonly pickupDestination?: Destination;
  readonly customerName: string;
  /**
   * The cart lines (by key) handed over as the order is placed, from the member's tray (ADR 0010): they never reach
   * the bar's queue. Only for «A taula» and «Recollida»: with «Ara» everything is handed over at once anyway.
   */
  readonly handedNow?: readonly string[];
}

export const INITIAL_CHECKOUT: CheckoutState = { handover: 'now', customerName: '' };

/** Whether the tray applies: with «Ara» the whole order is handed over at once. */
export function offersTray(state: Pick<CheckoutState, 'handover'>): boolean {
  return state.handover !== 'now';
}

/** The cart lines handed over now: those still in the cart, and none with «Ara». */
export function handedNowKeys(state: CheckoutState, lines: readonly Pick<CartLine, 'key'>[]): readonly string[] {
  if (!offersTray(state)) return [];
  const keys = new Set(state.handedNow ?? []);
  return lines.filter((line) => keys.has(line.key)).map((line) => line.key);
}

/** Ticks or unticks one line for the tray. */
export function toggleHandedNow(state: CheckoutState, key: string): CheckoutState {
  const current = new Set(state.handedNow ?? []);
  if (current.has(key)) current.delete(key);
  else current.add(key);
  return { ...state, handedNow: [...current] };
}

/** The contract's limits on these fields (OrderCreateInput, HandoverInput). */
export const MAX_CUSTOMER_NAME = 40;
export const MAX_PLACE = 80;

export type HandoverBody = z.input<typeof HandoverInput>;

export type CheckoutIssue =
  | { readonly kind: 'emptyCart' }
  | { readonly kind: 'cartIssues' }
  | { readonly kind: 'tooManyLines' }
  | { readonly kind: 'needsDestination' }
  | { readonly kind: 'placeTooLong' }
  | { readonly kind: 'nameTooLong' };

export type CheckoutResult =
  | {
      readonly ok: true;
      readonly handover: HandoverBody;
      readonly customerName: string | undefined;
      /** The cart lines handed over as it's placed (the tray). */
      readonly handOverNow: readonly string[];
      readonly cart: PricedCart;
    }
  | { readonly ok: false; readonly issue: CheckoutIssue; readonly cart: PricedCart };

type DestinationBody = Extract<HandoverBody, { kind: 'delivery' }>['destination'];

/** A picked table or place as the API takes it; undefined for a place left blank. */
function destinationBody(destination: Destination): DestinationBody | undefined {
  if (destination.kind === 'table') return { kind: 'table', tableId: destination.tableId };
  const place = destination.place.trim();
  return place === '' ? undefined : { kind: 'place', place };
}

export function handoverBody(state: CheckoutState): HandoverBody | undefined {
  switch (state.handover) {
    case 'now':
      return { kind: 'onTheSpot' };
    case 'pickup': {
      const destination = state.pickupDestination === undefined ? undefined : destinationBody(state.pickupDestination);
      return destination === undefined ? { kind: 'pickup' } : { kind: 'pickup', destination };
    }
    case 'table': {
      const destination = state.destination === undefined ? undefined : destinationBody(state.destination);
      return destination === undefined ? undefined : { kind: 'delivery', destination };
    }
  }
}

/** The place the chosen handover would send, if any, to check its length. */
function placeOf(state: CheckoutState): string | undefined {
  const destination =
    state.handover === 'table' ? state.destination : state.handover === 'pickup' ? state.pickupDestination : undefined;
  return destination?.kind === 'place' ? destination.place.trim() : undefined;
}

/** Whether the order can go, and what it sends; otherwise the first thing to fix. */
export function validateCheckout(
  state: CheckoutState,
  lines: readonly CartLine[],
  context: PriceCartContext,
): CheckoutResult {
  const cart = priceCart(lines, context);
  if (lines.length === 0) return { ok: false, issue: { kind: 'emptyCart' }, cart };
  if (lines.length > MAX_LINES_PER_ORDER) return { ok: false, issue: { kind: 'tooManyLines' }, cart };
  if (!cart.ok) return { ok: false, issue: { kind: 'cartIssues' }, cart };
  if ((placeOf(state)?.length ?? 0) > MAX_PLACE) return { ok: false, issue: { kind: 'placeTooLong' }, cart };
  const handover = handoverBody(state);
  if (handover === undefined) return { ok: false, issue: { kind: 'needsDestination' }, cart };
  const name = state.customerName.trim();
  if (name.length > MAX_CUSTOMER_NAME) return { ok: false, issue: { kind: 'nameTooLong' }, cart };
  return {
    ok: true,
    handover,
    customerName: name === '' ? undefined : name,
    handOverNow: handedNowKeys(state, lines),
    cart,
  };
}

/** A few words for the issue, under the buttons. */
export function issueMessage(issue: CheckoutIssue): string {
  switch (issue.kind) {
    case 'emptyCart':
      return s.cart.empty;
    case 'cartIssues':
      return s.cart.lineChanged;
    case 'tooManyLines':
      return s.cart.tooManyLines(MAX_LINES_PER_ORDER);
    case 'needsDestination':
      return s.checkout.needsTable;
    case 'placeTooLong':
      return s.checkout.placeTooLong;
    case 'nameTooLong':
      return s.checkout.nameTooLong;
  }
}

/** «12 · Carpa», or the place as typed. */
export function destinationLabel(destination: Destination): string {
  if (destination.kind === 'place') return destination.place.trim();
  return destination.area === undefined ? destination.label : `${destination.label} · ${destination.area}`;
}
