import { eventIterator } from '@orpc/contract';
import { z } from 'zod';

import { operation } from '../base.ts';
import { idempotencyHeaders, IfMatch, memberHeaders, pageQuery, page } from '../http.ts';
import { EventId, PayToken, PushSubscriptionId, StationId, StreamTicket, TableId, Timestamp } from '../primitives.ts';
import { CustomerStreamEvent, PublicStreamEvent } from '../realtime/streams.ts';
import { CustomerIdentity, PushSubscription, PushSubscriptionInput } from '../resources/customer.ts';
import { EventSummaries, PublicEvent, Slug, UpcomingEvents } from '../resources/event.ts';
import { LegalTexts } from '../resources/legal.ts';
import { Menu, MenuEntry, MenuEntryPatch } from '../resources/menu.ts';
import {
  IssuedCustomer,
  HandoverPaymentInput,
  Order,
  OrderCreated,
  OrderCreateInput,
  OrderReason,
  OrderStatus,
  PayAtHandoverInput,
  PayLink,
} from '../resources/order.ts';
import {
  BizumRequest,
  BizumRequestInput,
  CardForm,
  CardFormPayment,
  CardFormPaymentInput,
  OnlinePayment,
  PayLinkCardFormInput,
  PaymentRedirect,
  PaymentRedirectInput,
  PaymentState,
  SavedCardPayment,
  SavedCardPaymentInput,
  SavedCardState,
} from '../resources/payment.ts';
import { Tables } from '../resources/venue.ts';
import { entryParams, eventParams, orderParams } from './params.ts';

/**
 * The customer-facing operations, and the integration ones quina's cloud uses: the subset quina-musical builds on,
 * frozen first (README › Dates).
 */

const lastEventId = z
  .string()
  .regex(/^\d+$/u)
  .exactOptional()
  .meta({ description: 'The last `seq` you got. `EventSource` sends it by itself when it reconnects.' });

/** Streams take their ticket and resume point in the query too, for `EventSource`, which can’t set headers. */
const streamInput = z.object({
  params: eventParams,
  query: z.object({
    ticket: StreamTicket.exactOptional().meta({
      description: 'From `POST /stream-tickets`, instead of `Authorization`.',
    }),
    lastEventId: z
      .string()
      .regex(/^\d+$/u)
      .exactOptional()
      .meta({ description: 'Like `Last-Event-ID`, for clients that open a new `EventSource` themselves.' }),
  }),
  headers: z.object({ 'last-event-id': lastEventId }),
});

const arrayable = <T extends z.ZodType>(schema: T) => z.union([schema, z.array(schema)]);

export const getEvent = operation({
  method: 'GET',
  path: '/events/{eventId}',
  operationId: 'getEvent',
  summary: 'Get an event’s public info',
  description:
    'Name, whether it’s open, whether customer ordering is paused, which unpaid orders are collected before they’re ' +
    'prepared (`payFirst`), where cash payers are asked what they’ll hand over (`askCashAmount`), the seller and the notices to show, the Stripe publishable key to load Stripe.js with, and `paycomet` or `redsys` while customers ' +
    'pay on that bank’s page.',
  tag: 'Events',
  auth: ['client', 'member', 'secret'],
  quina: true,
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(PublicEvent);

export const getLegalTexts = operation({
  method: 'GET',
  path: '/events/{eventId}/legal',
  operationId: 'getLegalTexts',
  summary: 'Get the legal texts',
  description:
    'Who sells and the terms of the sale (refunds included), and the privacy policy: what the checkout links to, as ' +
    'blocks any app renders without leaving. The seller’s details are the event’s `seller`; while there’s none, a ' +
    '`note` paragraph says so.',
  tag: 'Events',
  auth: ['client', 'member', 'secret'],
  quina: true,
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(LegalTexts);

export const getMenu = operation({
  method: 'GET',
  path: '/events/{eventId}/menu',
  operationId: 'getMenu',
  summary: 'Get the menu',
  description:
    'Categories and entries, in display order, with variants, option groups, prices, availability, sold-out options, ' +
    'the alcohol flag, notes and illustrations at every level. Customers get the customer-visible entries; members ' +
    'get them all. Follow changes on the event’s stream.',
  tag: 'Menu',
  auth: ['client', 'member', 'secret'],
  quina: true,
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(Menu);

export const listTables = operation({
  method: 'GET',
  path: '/events/{eventId}/tables',
  operationId: 'listTables',
  summary: 'List the tables',
  description:
    'Tables (`id`, `label`, `areaId`) and areas, for pickers and for showing the label of a saved table id, and the ' +
    'venue map to draw them on (`map`: where each table, landmark and area is). Table ids survive copying the venue ' +
    'map, so a saved id stays valid at later events. `version` is the map’s; the public stream’s ' +
    '`venue_map.updated` says when it changes.',
  tag: 'Venue',
  auth: ['client', 'member', 'secret'],
  quina: true,
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(Tables);

export const createCustomer = operation({
  method: 'POST',
  path: '/events/{eventId}/customers',
  operationId: 'createCustomer',
  summary: 'Create a customer',
  description:
    'Issues a customer and its token. Optional: placing the first order without a token creates one too. Keep the ' +
    'token on the phone (localStorage plus a cookie copy).',
  tag: 'Customers',
  auth: ['client'],
  quina: true,
  successStatus: 201,
  problems: ['eventNotOpen'],
})
  .input(
    z.object({
      params: eventParams,
      headers: z.object({ 'idempotency-key': idempotencyHeaders['idempotency-key'].exactOptional() }),
    }),
  )
  .output(IssuedCustomer);

export const getMyCustomer = operation({
  method: 'GET',
  path: '/events/{eventId}/customers/me',
  operationId: 'getMyCustomer',
  summary: 'Get this customer’s id and proof',
  description:
    'The customer this token belongs to, with its `customerProof` for the calling app: what a phone sends its own ' +
    'server, instead of the token. For a phone that lost the proof it got when the customer was issued, or after ' +
    'the app’s proof key was rotated.',
  tag: 'Customers',
  auth: ['customer'],
  quina: true,
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(CustomerIdentity);

export const createOrder = operation({
  method: 'POST',
  path: '/events/{eventId}/orders',
  operationId: 'createOrder',
  summary: 'Place an order',
  description: [
    'A customer order (client key, plus the customer token if the phone has one) or a member order (member session).',
    '',
    '- **Customers:** `pickup` or `delivery`; `paymentChoice` and `expectedTotalCents` are required. Without a token, ' +
      'the response carries a new `customer`. With `payNow` the order is `awaitingPayment` and holds its stock; confirm ' +
      '`payment.clientSecret` with Stripe.js, or, with `paymentProvider` `paycomet` or `redsys`, send the customer to ' +
      '`redirect.url` (ADR 0015, 0017). It gets its number once the payment succeeds, and expires after 15 minutes without ' +
      'one. A `payNow` total under the online minimum (0,50 €) is refused with `amountTooLow`: offer `atHandover` ' +
      'instead. With `atHandover` it may be on hold (`hold`): collected before it’s prepared, by the event’s `payFirst`.',
    '- **Members:** also `onTheSpot`, custom amounts and give-aways. An on-the-spot order is created handed over when ' +
      'everything on it is done at once (the placing device’s own station prepares it, or there’s nothing to ' +
      'prepare). Otherwise it’s `placed`, with no number, until the other stations’ tickets are ready, and is then ' +
      'handed over by itself.',
    '',
    'The server always computes the price. If it differs from `expectedTotalCents` the order is refused with ' +
      '`priceChanged` and the new total; if stock ran out meanwhile, with `soldOut` and how many are left. A line ' +
      'that sends `expectedPriceLabel` is refused the same way when its entry’s price label is different now, with ' +
      'the label and unit price now in the problem’s `lines` (ADR 0013).',
  ].join('\n'),
  tag: 'Orders',
  auth: ['customer', 'client', 'member'],
  access: 'everyday',
  quina: true,
  successStatus: 201,
  problems: [
    'eventNotOpen',
    'orderingPaused',
    'customerBlocked',
    'unpaidLimitReached',
    'soldOut',
    'optionSoldOut',
    'unavailable',
    'priceChanged',
    'invalidSelection',
    'unknownTable',
    'amountTooLow',
    'idempotencyKeyMissing',
    'idempotencyKeyReused',
    'idempotencyKeyInUse',
    'paymentProviderUnavailable',
    'paymentProviderChanged',
  ],
})
  .input(
    z.object({
      params: eventParams,
      headers: z.object({ ...idempotencyHeaders, ...memberHeaders }),
      body: OrderCreateInput,
    }),
  )
  .output(OrderCreated);

export const listOrders = operation({
  method: 'GET',
  path: '/events/{eventId}/orders',
  operationId: 'listOrders',
  summary: 'List orders',
  description: [
    '- **A customer token:** that customer’s orders, newest first.',
    '- **A member session:** the event’s orders, filtered. Orders awaiting payment are never listed to members.',
    '- **A secret key** (scope `orders`): the orders placed through its own API client; with `updatedSince`, those ' +
      'changed since then, oldest change first, to catch up on missed webhooks.',
  ].join('\n'),
  tag: 'Orders',
  auth: ['customer', 'member', 'secret'],
  quina: true,
  problems: [],
})
  .input(
    z.object({
      params: eventParams,
      query: z.object({
        status: arrayable(OrderStatus)
          .exactOptional()
          .meta({ description: 'One status, or several (`status=placed&status=ready`).' }),
        paymentState: arrayable(PaymentState).exactOptional(),
        stationId: StationId.exactOptional().meta({ description: 'Orders with a ticket at this station.' }),
        tableId: TableId.exactOptional().meta({ description: 'Deliveries to this table.' }),
        mine: z.boolean().exactOptional().meta({ description: 'Members: orders I placed or took («Meves»).' }),
        updatedSince: Timestamp.exactOptional(),
        ...pageQuery,
      }),
    }),
  )
  .output(page(Order));

export const getOrder = operation({
  method: 'GET',
  path: '/events/{eventId}/orders/{orderId}',
  operationId: 'getOrder',
  summary: 'Get an order',
  description:
    'One order with its lines, payments and refunds; members also get its history. A customer token only reaches ' +
    'its own orders; a secret key (scope `orders`) only the orders placed through its own API client, as a fallback ' +
    'when a webhook was missed; any other order is `notFound`.',
  tag: 'Orders',
  auth: ['customer', 'member', 'secret'],
  quina: true,
  problems: [],
})
  .input(z.object({ params: orderParams }))
  .output(Order);

export const cancelOrder = operation({
  method: 'POST',
  path: '/events/{eventId}/orders/{orderId}/cancel',
  operationId: 'cancelOrder',
  summary: 'Cancel an order',
  description:
    'A customer can cancel their own order while it’s `awaitingPayment` or `placed`, paid or not: what they paid on ' +
    'their phone is refunded automatically. If part of it was paid another way (cash, card at the bar), the customer ' +
    'gets `cancelNeedsBar` and has to ask at the bar. Any member can cancel an unpaid order before it’s ready; a paid ' +
    'or ready order needs a manager, and its payments are refunded. Pending payments are cancelled and the stock ' +
    'comes back.',
  tag: 'Orders',
  auth: ['customer', 'member'],
  access: 'everyday',
  quina: true,
  problems: [
    'invalidTransition',
    'cancelNeedsBar',
    'versionConflict',
    'preconditionRequired',
    'approvalRequired',
    'eventNotOpen',
  ],
})
  .input(
    z.object({
      params: orderParams,
      headers: z.object({ 'if-match': IfMatch, ...memberHeaders }),
      body: OrderReason.optional(),
    }),
  )
  .output(Order);

export const payOrderAtHandover = operation({
  method: 'POST',
  path: '/events/{eventId}/orders/{orderId}/pay-at-handover',
  operationId: 'payOrderAtHandover',
  summary: 'Pay at handover instead of now',
  description:
    'The order’s own customer gives up paying now: an order `awaitingPayment` becomes `placed` with `paymentChoice` ' +
    '`atHandover`, keeping its id and its stock, and gets its number (`order.placed`). It may start on hold, as a new ' +
    'order paid at handover would. A payment still open on the customer’s phone is cancelled; if its money arrives all ' +
    'the same, it counts, and whatever goes beyond what the order owes is refunded (`overpaid`). Asking again, or once ' +
    'it was paid meanwhile, changes nothing and returns the order as it is. An expired or cancelled order is ' +
    '`invalidTransition`. It works while customer ordering is paused: the order is already in.',
  tag: 'Orders',
  auth: ['customer'],
  quina: true,
  problems: ['invalidTransition', 'customerBlocked', 'unpaidLimitReached', 'eventNotOpen'],
})
  .input(z.object({ params: orderParams, body: PayAtHandoverInput.optional() }))
  .output(Order);

export const setHandoverPayment = operation({
  method: 'PUT',
  path: '/events/{eventId}/orders/{orderId}/handover-payment',
  operationId: 'setHandoverPayment',
  summary: 'Say how you’ll pay at handover',
  description:
    'Cash (with which note, if they like) or card, so the member comes prepared. By the order’s own customer, while ' +
    'it’s open and paid at handover. Members see it at once (`order.updated`, `change.type` ' +
    '`order.handover_payment_changed`).',
  tag: 'Orders',
  auth: ['customer'],
  quina: true,
  problems: ['invalidTransition', 'eventNotOpen'],
})
  .input(z.object({ params: orderParams, body: HandoverPaymentInput }))
  .output(Order);

export const createOnlinePayment = operation({
  method: 'POST',
  path: '/events/{eventId}/orders/{orderId}/online-payment',
  operationId: 'createOnlinePayment',
  summary: 'Pay on the customer’s phone',
  description:
    'Creates, or reuses, a PaymentIntent for what the order still owes, and returns its client secret for Stripe.js, ' +
    'for the order’s own customer. A member’s pay QR uses `POST /events/{eventId}/pay/{payToken}/online-payment`.',
  tag: 'Payments',
  auth: ['customer'],
  quina: true,
  problems: [
    'invalidTransition',
    'amountTooLow',
    'amountChanged',
    'conflict',
    'eventNotOpen',
    'idempotencyKeyMissing',
    'idempotencyKeyReused',
    'idempotencyKeyInUse',
    'paymentProviderUnavailable',
  ],
})
  .input(z.object({ params: orderParams, headers: z.object(idempotencyHeaders) }))
  .output(OnlinePayment);

const redirectProblems = [
  'invalidTransition',
  'amountTooLow',
  'amountChanged',
  'conflict',
  'eventNotOpen',
  'idempotencyKeyMissing',
  'idempotencyKeyReused',
  'idempotencyKeyInUse',
  'paymentProviderChanged',
  'featureDisabled',
] as const;

export const createPaymentRedirect = operation({
  method: 'POST',
  path: '/events/{eventId}/orders/{orderId}/payment-redirect',
  operationId: 'createPaymentRedirect',
  summary: 'Pay on the bank’s page',
  description:
    'Creates, or reuses, a payment on the bank’s page for what the order still owes, for the order’s own customer: ' +
    'another try after `payment=ko`, or paying now an order placed to pay at handover. Only while the event has ' +
    '`paycomet` or `redsys`, on that one; otherwise `paymentProviderChanged`, and the order pays with Stripe ' +
    '(`POST …/online-payment`). A PAYCOMET try for the same amount that hasn’t expired is reused. A Redsys try ' +
    'never is: Redsys refuses an order number twice, so each call makes a new one. Call it when the customer taps. ' +
    'Any other try is superseded. If a superseded try is paid anyway, it still counts, and whatever goes beyond what ' +
    'the order owes is refunded (`overpaid`). ' +
    'A member’s pay QR uses `POST /events/{eventId}/pay/{payToken}/payment-redirect`.',
  tag: 'Payments',
  auth: ['customer'],
  quina: true,
  problems: [...redirectProblems],
})
  .input(
    z.object({ params: orderParams, headers: z.object(idempotencyHeaders), body: PaymentRedirectInput.optional() }),
  )
  .output(PaymentRedirect);

const bizumProblems = [...redirectProblems, 'validation', 'rateLimited'] as const;

const BIZUM_REQUEST_DESCRIPTION =
  'Bizum from your own page (Redsys’s Bizum «request to pay»): sends a payment request for what the order still owes ' +
  'to the customer’s mobile, and they approve it in their bank’s app. Only while the event has `redsys` with ' +
  '`bizumRequest`; otherwise `paymentProviderChanged`, as for `POST …/payment-redirect`. The answer says what to do ' +
  'next (`BizumRequest`): wait for the order’s stream, go to Redsys’s page (the customer’s bank takes no requests to ' +
  'pay, or Bizum wants its own confirmation), or offer another number or the card. Any other try is superseded, as ' +
  'with `POST …/payment-redirect`. Each request buzzes somebody’s phone, so they’re few: 3 per order, a few per ' +
  'number in a quarter of an hour and per customer in an hour, and a resend for the same order only 20 seconds after ' +
  'the last (`rateLimited`).';

export const requestBizumPayment = operation({
  method: 'POST',
  path: '/events/{eventId}/orders/{orderId}/bizum-request',
  operationId: 'requestBizumPayment',
  summary: 'Ask for Bizum in the customer’s bank app',
  description: `${BIZUM_REQUEST_DESCRIPTION} A member’s pay QR uses \`POST /events/{eventId}/pay/{payToken}/bizum-request\`.`,
  tag: 'Payments',
  auth: ['customer'],
  quina: true,
  problems: [...bizumProblems],
})
  .input(z.object({ params: orderParams, headers: z.object(idempotencyHeaders), body: BizumRequestInput }))
  .output(BizumRequest);

export const paySavedCard = operation({
  method: 'POST',
  path: '/events/{eventId}/orders/{orderId}/saved-card-payment',
  operationId: 'paySavedCard',
  summary: 'Pay with the kept card',
  description:
    'Pays what the order still owes with the card this customer kept (`GET …/customers/me/saved-card`), through ' +
    'Redsys’s pay-by-reference over REST, with the customer’s bank’s 3-D Secure check (and the low-value exemption ' +
    'where the bank allows it). Only while the event has `redsys` with `savedCards`; otherwise ' +
    '`paymentProviderChanged` or `featureDisabled`. No card kept: `notFound`. Call it from the customer’s own browser ' +
    'when they tap «Paga amb la targeta ···1234»: comandes adds its `User-Agent` and `Accept` to `browser` for the ' +
    'bank’s 3-D Secure check. Any other try is superseded, as with `POST …/payment-redirect`. The answer ' +
    '(`SavedCardPayment`):\n\n' +
    '- `paid`: done. The order’s stream says so too (`paymentState` `paid`).\n' +
    '- `confirm`: the bank wants the customer to confirm it (3-D Secure). Send them to `redirect.url`, Redsys’s page ' +
    'with the kept card (no card to type, only the bank’s check); they come back to `returnUrl` with `payment=ok` or ' +
    '`payment=ko`, as from the bank’s page.\n' +
    '- `pending`: Redsys didn’t answer in time. It may still be paid: wait for the order’s stream, as after a Bizum ' +
    'request’s `sent`, and don’t charge again meanwhile.\n' +
    '- `refused`: the bank refused the card; with `forgotten`, the card is forgotten too (expired, or unknown to ' +
    'the bank). Offer the bank’s page (`POST …/payment-redirect`).',
  tag: 'Payments',
  auth: ['customer'],
  quina: true,
  problems: [...redirectProblems, 'validation', 'notFound'],
})
  .input(z.object({ params: orderParams, headers: z.object(idempotencyHeaders), body: SavedCardPaymentInput }))
  .output(SavedCardPayment);

export const createCardForm = operation({
  method: 'POST',
  path: '/events/{eventId}/card-form',
  operationId: 'createCardForm',
  summary: 'Get a card form for your own page',
  description:
    'What a page needs to show Redsys’s card form in a frame of its own (ADR 0021), so the customer types their card ' +
    'without leaving it. Each form pays once: ask for another after a payment, whatever became of it. Nothing is ' +
    'stored until it pays, so asking and not using it is fine. Only while the event has `redsys` with `cardForm`; ' +
    'otherwise `featureDisabled`. The frame answers only on the sites the bank lists: if it doesn’t, use Redsys’s page ' +
    '(`POST …/payment-redirect`). No card number ever reaches your page or comandes.',
  tag: 'Payments',
  auth: ['client'],
  quina: true,
  problems: ['featureDisabled'],
})
  .input(z.object({ params: eventParams }))
  .output(CardForm);

const CARD_FORM_PAYMENT =
  'The answer (`CardFormPayment`):\n\n' +
  '- `paid`: done. The order’s stream says so too (`paymentState` `paid`).\n' +
  '- `confirm`: send the customer to `redirect.url`, in the same tab: their bank’s own check (3-D Secure), or Redsys’s ' +
  'page for a card that can’t be paid this way. They come back to `returnUrl` with `payment=ok` or `payment=ko`.\n' +
  '- `pending`: Redsys didn’t answer in time. It may still be paid: wait for the order’s stream, and don’t charge ' +
  'again meanwhile.\n' +
  '- `refused`: the bank refused the card. Ask for another form, or offer Redsys’s page.\n\n' +
  'A form already used: `validation`, so ask for another. Another card payment on its way: `conflict`, as for every way ' +
  'of paying it by phone; the payment is `confirming` meanwhile. What it owes changed: `amountChanged`; read the order ' +
  'again. After too many refused cards (5 for a customer in an hour), or while the form is off: `featureDisabled`; ' +
  'offer Redsys’s page.';

export const payCardForm = operation({
  method: 'POST',
  path: '/events/{eventId}/orders/{orderId}/card-form-payment',
  operationId: 'payCardForm',
  summary: 'Pay with the card typed in the form',
  description:
    'Pays what the order still owes with the card the customer typed in Redsys’s frame on your page ' +
    '(`POST …/card-form`), with the low-value exemption where the bank allows it. Call it from the customer’s own ' +
    'browser: comandes adds its `User-Agent` and `Accept` to `browser` for the bank’s 3-D Secure check. With ' +
    '`saveCard` (only when the customer ticked it, where the event has `savedCards`) the bank always asks for its ' +
    `check. Any other try is superseded, as with \`POST …/payment-redirect\`. ${CARD_FORM_PAYMENT}`,
  tag: 'Payments',
  auth: ['customer'],
  quina: true,
  problems: [...redirectProblems, 'validation'],
})
  .input(z.object({ params: orderParams, headers: z.object(idempotencyHeaders), body: CardFormPaymentInput }))
  .output(CardFormPayment);

export const getSavedCard = operation({
  method: 'GET',
  path: '/events/{eventId}/customers/me/saved-card',
  operationId: 'getSavedCard',
  summary: 'Get the kept card',
  description:
    'The card this customer kept at this event (`saveCard` on a payment on Redsys’s page, only when the customer ' +
    'ticked it), as Redsys describes it, or `null`. Read it again after such a payment succeeds: the bank’s word ' +
    'comes with it. `brand` and `last4` are there when the bank sends them; after `expiry` (its last month) the ' +
    'card is forgotten. Redsys keeps the card; comandes keeps only Redsys’s reference to it.',
  tag: 'Customers',
  auth: ['customer'],
  quina: true,
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(SavedCardState);

export const forgetSavedCard = operation({
  method: 'DELETE',
  path: '/events/{eventId}/customers/me/saved-card',
  operationId: 'forgetSavedCard',
  summary: 'Forget the kept card',
  description:
    'Forgets this customer’s kept card, here and at Redsys. Answers 204 whether or not there was one. Kept cards ' +
    'are forgotten anyway when the event closes.',
  tag: 'Customers',
  auth: ['customer'],
  quina: true,
  successStatus: 204,
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(z.void());

export const streamEvent = operation({
  method: 'GET',
  path: '/events/{eventId}/stream',
  operationId: 'streamEvent',
  summary: 'Stream the event’s public changes (SSE)',
  description:
    'The event opening or closing, customer ordering paused or resumed, menu changes (prices, availability), the ' +
    'ready board, and the venue map being saved. Each SSE message’s `id` is the `seq`; reconnecting with ' +
    '`Last-Event-ID` sends what was missed.',
  tag: 'Streams',
  auth: ['client', 'member', 'ticket', 'public'],
  quina: true,
  problems: [],
})
  .input(streamInput)
  .output(eventIterator(PublicStreamEvent));

export const streamCustomerOrders = operation({
  method: 'GET',
  path: '/events/{eventId}/customers/me/stream',
  operationId: 'streamCustomerOrders',
  summary: 'Stream a customer’s orders (SSE)',
  description:
    'Every change to this customer’s orders, each with the whole order. Opens with a `snapshot` unless ' +
    '`Last-Event-ID` lets it send just what was missed. From a browser’s `EventSource`, authenticate with ' +
    '`?ticket=` from `POST /stream-tickets`. A pay token streams just its one order.',
  tag: 'Streams',
  auth: ['customer', 'pay', 'ticket'],
  quina: true,
  problems: [],
})
  .input(streamInput)
  .output(eventIterator(CustomerStreamEvent));

export const updateMenuEntry = operation({
  method: 'PATCH',
  path: '/events/{eventId}/menu/entries/{entryId}',
  operationId: 'updateMenuEntry',
  summary: 'Change a menu entry',
  description:
    'Sets prices, availability, sold-out options and the rest. Each value is absolute, and sending the same value ' +
    'again is harmless (ADR 0004). A secret key may only change the fields its scopes allow, for the products they ' +
    'name: quina’s cloud sets the card entries’ price, price label and availability this way. The price label goes ' +
    'with `prices` (ADR 0013). The whole PATCH is one change, sent as one `menu.entry_updated`. Every price change is ' +
    'recorded.',
  tag: 'Menu',
  auth: ['secret', 'member'],
  access: 'manager',
  quina: true,
  problems: ['approvalRequired', 'invalidSelection'],
})
  .input(z.object({ params: entryParams, headers: z.object(memberHeaders), body: MenuEntryPatch }))
  .output(MenuEntry);

export const health = operation({
  method: 'GET',
  path: '/health',
  operationId: 'health',
  summary: 'Health check',
  description:
    '`openEvents` is how many events are open right now: release tooling refuses to ship while it is above 0 ' +
    '(docs/ops/deploy.md). Only the count, nothing about the events.',
  tag: 'System',
  auth: ['public'],
  problems: [],
})
  .input(z.object({}))
  .output(
    z.object({
      status: z.literal('ok'),
      version: z.string(),
      openEvents: z
        .int()
        .nonnegative()
        .meta({ description: 'How many events are open, not counting the app stores’ demo event (ADR 0009).' }),
    }),
  );

export const getEventBySlug = operation({
  method: 'GET',
  path: '/events/by-slug/{slug}',
  operationId: 'getEventBySlug',
  summary: 'Find an event by its slug',
  description: 'For links such as `/<slug>/t/<tableId>`. The same as `GET /events/{eventId}`.',
  tag: 'Events',
  auth: ['client', 'member', 'secret'],
  problems: [],
})
  .input(z.object({ params: z.object({ slug: Slug }) }))
  .output(PublicEvent);

export const listUpcomingEvents = operation({
  method: 'GET',
  path: '/events/upcoming',
  operationId: 'listUpcomingEvents',
  summary: 'List the open and upcoming events',
  description:
    'What the customer app’s front page lists, so that someone without a table QR finds where to order: every open ' +
    'event, and every draft with a start date whose end (`endsAt`, else 12 hours after `startsAt`) is still ahead. ' +
    'Never a closed event, a draft without a date, or the app stores’ demo event (ADR 0009).',
  tag: 'Events',
  auth: ['client', 'member', 'secret'],
  problems: [],
})
  .input(z.object({}))
  .output(UpcomingEvents);

export const listEventSummaries = operation({
  method: 'GET',
  path: '/events/summaries',
  operationId: 'listEventSummaries',
  summary: 'List every event, for a server',
  description:
    'Every event’s summary, drafts and closed ones too, newest first, so a server (quina’s cloud) can offer them by ' +
    'name. Only the public fields of `GET /events/upcoming`. Never the app stores’ demo event (ADR 0009).',
  tag: 'Events',
  auth: ['secret'],
  problems: [],
})
  .input(z.object({}))
  .output(EventSummaries);

const payParams = z.object({ eventId: EventId, payToken: PayToken });

export const getPayLink = operation({
  method: 'GET',
  path: '/events/{eventId}/pay/{payToken}',
  operationId: 'getPayLink',
  summary: 'Open a pay link',
  description:
    'What a member’s pay QR leads to: the order’s number, its lines and what is left to pay. The pay token in the ' +
    'path is the only credential. It pays only what that order owes now, and expires.',
  tag: 'Payments',
  auth: ['public'],
  problems: [],
})
  .input(z.object({ params: payParams }))
  .output(PayLink);

export const createPayLinkPayment = operation({
  method: 'POST',
  path: '/events/{eventId}/pay/{payToken}/online-payment',
  operationId: 'createPayLinkPayment',
  summary: 'Pay a pay link on the customer’s phone',
  description:
    'Creates, or reuses, a PaymentIntent for what the order still owes, as `POST …/orders/{orderId}/online-payment` ' +
    'does. The pay token is single-use per balance: once that balance is paid, the link is spent.',
  tag: 'Payments',
  auth: ['public'],
  problems: [
    'invalidTransition',
    'amountTooLow',
    'amountChanged',
    'conflict',
    'eventNotOpen',
    'idempotencyKeyMissing',
    'idempotencyKeyReused',
    'idempotencyKeyInUse',
    'paymentProviderUnavailable',
  ],
})
  .input(z.object({ params: payParams, headers: z.object(idempotencyHeaders) }))
  .output(OnlinePayment);

export const createPayLinkRedirect = operation({
  method: 'POST',
  path: '/events/{eventId}/pay/{payToken}/payment-redirect',
  operationId: 'createPayLinkRedirect',
  summary: 'Pay a pay link on the bank’s page',
  description:
    'As `POST …/orders/{orderId}/payment-redirect`, for a member’s pay QR. The customer comes back to the pay page ' +
    'in comandes’ customer app.',
  tag: 'Payments',
  auth: ['public'],
  problems: [...redirectProblems],
})
  .input(z.object({ params: payParams, headers: z.object(idempotencyHeaders) }))
  .output(PaymentRedirect);

export const payPayLinkCardForm = operation({
  method: 'POST',
  path: '/events/{eventId}/pay/{payToken}/card-form-payment',
  operationId: 'payPayLinkCardForm',
  summary: 'Pay a pay link with the card typed in the form',
  description:
    'As `POST …/orders/{orderId}/card-form-payment`, for a member’s pay QR: the card is never kept. A `confirm` comes ' +
    'back to the pay page in comandes’ customer app.',
  tag: 'Payments',
  auth: ['public'],
  problems: [...redirectProblems, 'validation'],
})
  .input(z.object({ params: payParams, headers: z.object(idempotencyHeaders), body: PayLinkCardFormInput }))
  .output(CardFormPayment);

export const requestPayLinkBizumPayment = operation({
  method: 'POST',
  path: '/events/{eventId}/pay/{payToken}/bizum-request',
  operationId: 'requestPayLinkBizumPayment',
  summary: 'Ask for Bizum for a pay link',
  description:
    'As `POST …/orders/{orderId}/bizum-request`, for a member’s pay QR. A `redirect` comes back to the pay page in ' +
    'comandes’ customer app.',
  tag: 'Payments',
  auth: ['public'],
  problems: [...bizumProblems],
})
  .input(
    z.object({
      params: payParams,
      headers: z.object(idempotencyHeaders),
      body: BizumRequestInput.pick({ phone: true }),
    }),
  )
  .output(BizumRequest);

export const createPushSubscription = operation({
  method: 'POST',
  path: '/events/{eventId}/customers/me/push-subscriptions',
  operationId: 'createPushSubscription',
  summary: 'Save a Web Push subscription',
  description:
    'For apps that use comandes’ own push (the customer app; `PublicEvent.webPush` has the VAPID key). The quina ' +
    'player app gets its pushes from quina’s cloud instead. Saving the same endpoint again returns the same one. ' +
    '`featureDisabled` (`webPush`) when comandes’ Web Push is off, or the calling app doesn’t use it.',
  tag: 'Customers',
  auth: ['customer'],
  successStatus: 201,
  problems: ['featureDisabled'],
})
  .input(z.object({ params: eventParams, body: PushSubscriptionInput }))
  .output(PushSubscription);

export const deletePushSubscription = operation({
  method: 'DELETE',
  path: '/events/{eventId}/customers/me/push-subscriptions/{subscriptionId}',
  operationId: 'deletePushSubscription',
  summary: 'Delete a Web Push subscription',
  tag: 'Customers',
  auth: ['customer'],
  successStatus: 204,
  problems: [],
})
  .input(z.object({ params: z.object({ eventId: EventId, subscriptionId: PushSubscriptionId }) }))
  .output(z.void());
