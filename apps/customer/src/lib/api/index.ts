import {
  BizumRequest,
  CardForm,
  CardFormPayment,
  CustomerStreamEvent,
  Menu,
  OnlinePayment,
  Order,
  OrderCreated,
  Organization,
  page,
  PayLink,
  PaymentRedirect,
  PublicEvent,
  PublicStreamEvent,
  PushSubscription,
  SavedCardPayment,
  SavedCardState,
  Tables,
  UpcomingEvents,
} from '@comandes/contract';

import { API_BASE, CHARGE_TIMEOUT_MS, request } from './http.ts';
import { openStream, type StreamHandle, type StreamState } from './sse.ts';
import type {
  CardFormPaymentInput,
  CustomerStreamEvent as CustomerStreamEventType,
  HandoverPayment,
  OrderCreateInput,
  PayLinkCardFormInput,
  PublicStreamEvent as PublicStreamEventType,
  PushSubscriptionInput,
  SavedCardPaymentInput,
} from './types.ts';

/**
 * The comandes API for the customer app: every call it makes, typed and checked with @comandes/contract. This module
 * is the only one that knows URLs; `@comandes/client` (W4) replaces its insides later without changing its callers.
 */

export {
  ApiProblem,
  InvalidResponse,
  isRetryable,
  NetworkError,
  newIdempotencyKey,
  type CustomerProblem,
} from './http.ts';
export type { StreamState } from './sse.ts';
export type * from './types.ts';

const OrderPage = page(Order);
const enc = encodeURIComponent;

export const api = {
  organization: () => request(Organization, '/organization'),
  eventBySlug: (slug: string) => request(PublicEvent, `/events/by-slug/${enc(slug)}`),
  /** The open and upcoming events, for the front page. */
  upcomingEvents: () => request(UpcomingEvents, '/events/upcoming'),
  menu: (eventId: string) => request(Menu, `/events/${enc(eventId)}/menu`),
  tables: (eventId: string) => request(Tables, `/events/${enc(eventId)}/tables`),

  createOrder: (eventId: string, body: OrderCreateInput, idempotencyKey: string, token: string | undefined) =>
    request(OrderCreated, `/events/${enc(eventId)}/orders`, { method: 'POST', body, idempotencyKey, token }),
  listOrders: (eventId: string, token: string) =>
    request(OrderPage, `/events/${enc(eventId)}/orders?limit=50`, { token }),
  getOrder: (eventId: string, orderId: string, token: string) =>
    request(Order, `/events/${enc(eventId)}/orders/${enc(orderId)}`, { token }),
  cancelOrder: (eventId: string, orderId: string, version: number, token: string) =>
    request(Order, `/events/${enc(eventId)}/orders/${enc(orderId)}/cancel`, {
      method: 'POST',
      body: {},
      ifMatch: version,
      token,
    }),
  /**
   * «Pagar quan me la portin», on an order that was to be paid now. Safe to ask again: it answers with the order as it
   * is, also when it was paid meanwhile.
   */
  payAtHandover: (eventId: string, orderId: string, token: string, handoverPayment?: HandoverPayment) =>
    request(Order, `/events/${enc(eventId)}/orders/${enc(orderId)}/pay-at-handover`, {
      method: 'POST',
      body: handoverPayment === undefined ? {} : { handoverPayment },
      token,
    }),
  /** How they'll pay when they get it, so the member brings change or the terminal. */
  setHandoverPayment: (eventId: string, orderId: string, handoverPayment: HandoverPayment, token: string) =>
    request(Order, `/events/${enc(eventId)}/orders/${enc(orderId)}/handover-payment`, {
      method: 'PUT',
      body: { handoverPayment },
      token,
    }),
  onlinePayment: (eventId: string, orderId: string, idempotencyKey: string, token: string) =>
    request(OnlinePayment, `/events/${enc(eventId)}/orders/${enc(orderId)}/online-payment`, {
      method: 'POST',
      idempotencyKey,
      token,
    }),

  /**
   * Another try on the bank's page for the order (ADR 0015, 0017): after `payment=ko`, or on a second «Pagar». No
   * `returnUrl`: comandes' own app comes back to its order page. A new idempotency key per try. `saveCard`: they ticked
   * «Recorda-la» (Redsys only).
   */
  paymentRedirect: (eventId: string, orderId: string, idempotencyKey: string, token: string, saveCard = false) =>
    request(PaymentRedirect, `/events/${enc(eventId)}/orders/${enc(orderId)}/payment-redirect`, {
      method: 'POST',
      ...(saveCard ? { body: { saveCard: true } } : {}),
      idempotencyKey,
      token,
    }),

  /** The card this customer kept at the event (Redsys's pay-by-reference), or `null`. */
  savedCard: (eventId: string, token: string) =>
    request(SavedCardState, `/events/${enc(eventId)}/customers/me/saved-card`, { token }),
  /** «Oblida-la»: here and at Redsys. Harmless when there's none. */
  forgetSavedCard: (eventId: string, token: string) =>
    request(undefined, `/events/${enc(eventId)}/customers/me/saved-card`, { method: 'DELETE', token }),
  /**
   * Pays what the order owes with the kept card, from this browser (its details go to the bank's 3-D Secure check).
   * No `returnUrl`: if the bank wants them to confirm, Redsys's page comes back to the order page.
   */
  paySavedCard: (
    eventId: string,
    orderId: string,
    body: SavedCardPaymentInput,
    idempotencyKey: string,
    token: string,
  ) =>
    request(SavedCardPayment, `/events/${enc(eventId)}/orders/${enc(orderId)}/saved-card-payment`, {
      method: 'POST',
      body,
      idempotencyKey,
      timeoutMs: CHARGE_TIMEOUT_MS,
      token,
    }),

  /** What Redsys's card form on our own page needs, for one payment (lib/card-form.ts). */
  cardForm: (eventId: string) => request(CardForm, `/events/${enc(eventId)}/card-form`, { method: 'POST' }),
  /** Pays what the order owes with the card typed in it. No `returnUrl`: back to the order page, as above. */
  payCardForm: (eventId: string, orderId: string, body: CardFormPaymentInput, idempotencyKey: string, token: string) =>
    request(CardFormPayment, `/events/${enc(eventId)}/orders/${enc(orderId)}/card-form-payment`, {
      method: 'POST',
      body,
      idempotencyKey,
      timeoutMs: CHARGE_TIMEOUT_MS,
      token,
    }),
  /** The same for a member's pay QR. */
  payLinkCardForm: (eventId: string, payToken: string, body: PayLinkCardFormInput, idempotencyKey: string) =>
    request(CardFormPayment, `/events/${enc(eventId)}/pay/${enc(payToken)}/card-form-payment`, {
      method: 'POST',
      body,
      idempotencyKey,
      timeoutMs: CHARGE_TIMEOUT_MS,
    }),

  /**
   * Bizum from our own page (docs/plan-bizum-rtp.md): a request to pay in the customer's bank app, for what the order
   * owes. No `returnUrl`: Redsys's page, if it comes to that, comes back to the order page. A new key per request.
   */
  bizumRequest: (eventId: string, orderId: string, phone: string, idempotencyKey: string, token: string) =>
    request(BizumRequest, `/events/${enc(eventId)}/orders/${enc(orderId)}/bizum-request`, {
      method: 'POST',
      body: { phone },
      idempotencyKey,
      token,
    }),
  /** The same for a pay QR: Redsys's page comes back to the pay page. */
  payLinkBizum: (eventId: string, payToken: string, phone: string, idempotencyKey: string) =>
    request(BizumRequest, `/events/${enc(eventId)}/pay/${enc(payToken)}/bizum-request`, {
      method: 'POST',
      body: { phone },
      idempotencyKey,
    }),

  payLink: (eventId: string, payToken: string) => request(PayLink, `/events/${enc(eventId)}/pay/${enc(payToken)}`),
  payLinkPayment: (eventId: string, payToken: string, idempotencyKey: string) =>
    request(OnlinePayment, `/events/${enc(eventId)}/pay/${enc(payToken)}/online-payment`, {
      method: 'POST',
      idempotencyKey,
    }),
  /** A pay QR on the bank's page: it always comes back to the pay page. */
  payLinkRedirect: (eventId: string, payToken: string, idempotencyKey: string) =>
    request(PaymentRedirect, `/events/${enc(eventId)}/pay/${enc(payToken)}/payment-redirect`, {
      method: 'POST',
      idempotencyKey,
    }),

  subscribePush: (eventId: string, body: PushSubscriptionInput, token: string) =>
    request(PushSubscription, `/events/${enc(eventId)}/customers/me/push-subscriptions`, {
      method: 'POST',
      body,
      token,
    }),
  unsubscribePush: (eventId: string, subscriptionId: string, token: string) =>
    request(undefined, `/events/${enc(eventId)}/customers/me/push-subscriptions/${enc(subscriptionId)}`, {
      method: 'DELETE',
      token,
    }),
};

export interface StreamCallbacks<E> {
  readonly onEvent: (event: E) => void;
  readonly onState?: (state: StreamState) => void;
  readonly onFatal?: (status: number) => void;
}

/** The event's public stream: opening and closing, ordering paused, menu changes, the ready board. */
export function streamEvent(eventId: string, callbacks: StreamCallbacks<PublicStreamEventType>): StreamHandle {
  return openStream({
    url: `${API_BASE}/events/${enc(eventId)}/stream`,
    onMessage: (message) => {
      const parsed = PublicStreamEvent.safeParse(safeJson(message.data));
      if (parsed.success) callbacks.onEvent(parsed.data);
    },
    ...(callbacks.onState === undefined ? {} : { onState: callbacks.onState }),
    ...(callbacks.onFatal === undefined ? {} : { onFatal: callbacks.onFatal }),
  });
}

/** This customer's orders, live: a snapshot first, then every change with the whole order. */
export function streamCustomerOrders(
  eventId: string,
  token: string,
  callbacks: StreamCallbacks<CustomerStreamEventType>,
): StreamHandle {
  return openStream({
    url: `${API_BASE}/events/${enc(eventId)}/customers/me/stream`,
    headers: () => ({ Authorization: `Bearer ${token}` }),
    onMessage: (message) => {
      const parsed = CustomerStreamEvent.safeParse(safeJson(message.data));
      if (parsed.success) callbacks.onEvent(parsed.data);
    },
    ...(callbacks.onState === undefined ? {} : { onState: callbacks.onState }),
    ...(callbacks.onFatal === undefined ? {} : { onFatal: callbacks.onFatal }),
  });
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
