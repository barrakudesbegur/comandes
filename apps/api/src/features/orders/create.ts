import type { z } from 'zod';

import { type DestinationInput, type HandoverInput, OrderCreateInput } from '@comandes/contract';
import {
  type Cents,
  checkCustomerOrder,
  createOrder,
  type CustomerId,
  type EventLogEntryType,
  type DeliveryDestination,
  type Handover,
  isPageProvider,
  type LineInput,
  type NewOrderLine,
  ONLINE_MINIMUM_CENTS,
  type OrderChannel,
  type OrderId,
  type PaymentId,
  parseId,
  type PricedOrder,
  priceOrder,
  startsOnHold,
  type StationId,
  UNNAMED_MEMBER_ID,
  UNPAID_ORDER_CEILING,
  ZERO_CENTS,
} from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { ApiProblem, fromDomainProblem } from '../../http/problem.ts';
import { defineCommand } from '../../room/framework.ts';
import {
  type CustomerDoc,
  customerByTokenHash,
  insertCustomer,
  type NewCustomerToken,
  prepareCustomer,
  recordedToken,
  requireCustomer,
} from '../../room/handlers/customers.ts';
import type { RoomState } from '../../room/state.ts';
import type { RoomCaller } from '../../room/types.ts';
import { paymentsGateway } from '../payments/gateway.ts';
import {
  attemptDescription,
  attemptExpiry,
  attemptPayment,
  orderPageUrl,
  type PageAttempt,
  redirectView,
} from '../payments/page.ts';
import { requirePaycomet, startAttempt } from '../payments/paycomet.ts';
import { requireRedsys, startRedsysAttempt } from '../payments/redsys.ts';
import { takeStockItems } from '../stock/items.ts';
import { readVenue } from '../venue/venue.ts';
import { applyCommand, nextOrderNumber, toDoc } from './apply.ts';
import { commitOrder } from './emit.ts';
import { takeStock } from './stock.ts';
import { customerOrderDocs, moneyOf, type OrderDoc, type PaymentDoc, orderView } from './store.ts';
import { opt } from './util.ts';

/**
 * `POST /events/{eventId}/orders`: a member's order, a customer's (the customer app, or an app such as quina's with
 * its client key), all through the domain's rules:
 * - customers: the event open, ordering not paused, not blocked (domain › checkCustomerOrder); one paid at handover may
 *   start on hold, collected before it's prepared, by the event's `payFirst` (ADR 0018); prices always computed here, against the `expectedTotalCents` the app
 *   showed (`priceChanged`, `soldOut`, `optionSoldOut`, `unavailable`);
 * - stock reserved all or nothing, the number from the domain's allocator, the station tickets: those of stations
 *   that prepare nothing (`prepares: false`, such as «Cartrons») start ready;
 * - on the spot (members only): lines at the placing shared device's own station are done at once, and so is the
 *   order when nothing else is left (handed over). Otherwise it's placed with no number and waits for its other
 *   stations' tickets, and is handed over by itself when the last one is ready (domain › Handover per kind);
 * - lines with `handOverNow` (members only, any handover: the tray) are handed over as the order is placed, and the
 *   rest is prepared and handed over later (ADR 0010);
 * - `payNow`: a PaymentIntent for the total, created in `prepare` (Stripe is the network), the order awaiting payment
 *   with no number until Stripe's webhook says it succeeded (`payments.stripeIntentUpdated`). With
 *   `paymentProvider: 'paycomet'` or `'redsys'` (ADR 0015, 0017), that bank's page for the total instead (`redirect`),
 *   paid when the bank's notification says so (`payments.paycometUpdated`, `payments.redsysUpdated`); if the event's
 *   provider isn't that bank, or its page can't be made, nothing is created and `paymentProviderChanged` sends the app
 *   to Stripe. A request that names no provider pays with Stripe, whatever the event's provider (ADR 0015): API
 *   clients stay on Stripe until they ask for a bank's page.
 *
 * Rows written: the order, the log row, the Idempotency-Key, plus one per limited entry and one per stock item whose
 * stock moved, and one for a new customer.
 */

type CreateInput = z.output<typeof OrderCreateInput>;
type HandoverIn = z.output<typeof HandoverInput>;
type DestinationIn = z.output<typeof DestinationInput>;

interface Prepared {
  readonly orderId: OrderId;
  readonly customer?: NewCustomerToken;
  readonly intent?: {
    readonly paymentId: PaymentId;
    readonly id: string;
    readonly clientSecret: string;
    readonly amountCents: Cents;
  };
  /** With `paymentProvider` `paycomet` or `redsys`: the try on that bank's page. */
  readonly redirect?: PageAttempt;
}

function channelOf(caller: RoomCaller): OrderChannel {
  return caller.kind === 'member' ? 'member' : 'customer';
}

function lineInputs(input: CreateInput): LineInput[] {
  return input.lines.map((line): LineInput => {
    const giveAway =
      line.giveAway === undefined
        ? undefined
        : {
            reason: line.giveAway.reason,
            ...opt('note', line.giveAway.note),
            ...opt('collaboratorId', line.giveAway.collaboratorId),
            ...opt('recipientMemberId', line.giveAway.recipientMemberId),
          };
    return line.kind === 'customAmount'
      ? {
          kind: 'customAmount',
          description: line.description,
          amountCents: line.amountCents,
          ...opt('giveAway', giveAway),
        }
      : {
          kind: 'menuEntry',
          menuEntryId: line.menuEntryId,
          variantId: line.variantId,
          optionIds: line.optionIds,
          quantity: line.quantity,
          ...opt('note', line.note),
          ...opt('giveAway', giveAway),
          ...opt('expectedPriceLabel', line.expectedPriceLabel),
        };
  });
}

/** Where to bring an order. A table must be on the venue map; the order keeps its label as it is now. */
export function resolveDestination(room: RoomState, destination: DestinationIn): DeliveryDestination {
  if (destination.kind === 'place') return { kind: 'place', place: destination.place };
  const table = readVenue(room.sql).doc.tables.find((candidate) => candidate.id === destination.tableId);
  if (table === undefined) throw new ApiProblem('unknownTable', { tableId: destination.tableId });
  return { kind: 'table', tableId: table.id, tableLabel: table.label };
}

/** Where the order goes: a delivery's destination, and a pickup's when the customer said where they'll be (ADR 0014). */
function resolveHandover(room: RoomState, handover: HandoverIn): Handover {
  switch (handover.kind) {
    case 'onTheSpot':
      return handover;
    case 'pickup':
      return handover.destination === undefined
        ? { kind: 'pickup' }
        : { kind: 'pickup', destination: resolveDestination(room, handover.destination) };
    case 'delivery':
      return { kind: 'delivery', destination: resolveDestination(room, handover.destination) };
  }
}

/**
 * Orders paid now that a customer may have waiting for their payment at once. Each holds its stock for 15 minutes,
 * and the unpaid limits don't count them, so without a cap one customer could hold every limited entry. The customer
 * app keeps one (a changed cart cancels the old one first); two leave room for a second tab.
 */
export const MAX_AWAITING_PAYMENT_PER_CUSTOMER = 2;

/** Refuses a customer's order paid now while they have too many still waiting for their payment. */
function checkAwaitingPayment(room: RoomState, customerId: CustomerId | undefined, nowMs: number): void {
  if (customerId === undefined) return;
  const waiting = customerOrderDocs(room, customerId).filter((doc) => doc.status === 'awaitingPayment');
  if (waiting.length < MAX_AWAITING_PAYMENT_PER_CUSTOMER) return;
  const soonest = Math.min(...waiting.map((doc) => (doc.expiresAt === undefined ? nowMs : Date.parse(doc.expiresAt))));
  throw new ApiProblem(
    'rateLimited',
    { retryAfterSeconds: Math.max(1, Math.ceil((soonest - nowMs) / 1000)) },
    'Too many orders waiting for their payment: pay or cancel one first.',
  );
}

/** What a customer's open orders paid at handover still owe: the ceiling and the event's `payFirst` count them. */
export function openUnpaidBalances(room: RoomState, customerId: CustomerId | undefined): Cents[] {
  if (customerId === undefined) return [];
  return customerOrderDocs(room, customerId)
    .filter((doc) => (doc.status === 'placed' || doc.status === 'ready') && doc.paymentChoice !== 'payNow')
    .map((doc) => moneyOf(doc).balanceCents)
    .filter((balance) => balance > 0);
}

/**
 * Everything that decides whether the order can be placed, without writing: run in `prepare` (so a refused order
 * never reaches Stripe) and again in `run` (the state may have moved meanwhile).
 */
function plan(
  room: RoomState,
  input: CreateInput,
  channel: OrderChannel,
  customer: CustomerDoc | undefined,
): { readonly priced: PricedOrder; readonly handover: Handover } {
  const paidNow = channel === 'customer' && input.paymentChoice === 'payNow';
  if (input.handoverPayment !== undefined && input.paymentChoice !== 'atHandover') {
    throw new ApiProblem('validation', {
      issues: [{ path: ['handoverPayment'], message: 'Only with `paymentChoice: "atHandover"`' }],
    });
  }
  if (!paidNow && (input.paymentProvider !== undefined || input.returnUrl !== undefined)) {
    throw new ApiProblem('validation', {
      issues: [
        {
          path: [input.paymentProvider === undefined ? 'returnUrl' : 'paymentProvider'],
          message: 'Only with `paymentChoice: "payNow"`',
        },
      ],
    });
  }
  if (channel === 'customer') {
    if (input.paymentChoice === undefined) {
      throw new ApiProblem('validation', { issues: [{ path: ['paymentChoice'], message: 'Required for customers' }] });
    }
    if (input.expectedTotalCents === undefined) {
      throw new ApiProblem('validation', {
        issues: [{ path: ['expectedTotalCents'], message: 'Required for customers' }],
      });
    }
    // The event, pausing and blocking come first, before anything about the cart.
    const gate = checkCustomerOrder({
      eventStatus: room.status,
      customerOrderingPaused: room.customerOrdering.paused,
      customerBlocked: customer?.blocked ?? false,
      limits: UNPAID_ORDER_CEILING,
      openUnpaidBalances: [],
      paymentChoice: 'payNow',
      totalCents: ZERO_CENTS, // Not used for an order paid now.
    });
    if (!gate.ok) throw fromDomainProblem(gate.error);
    // Before any stock is reserved for it.
    if (input.paymentChoice === 'payNow') checkAwaitingPayment(room, customer?.id, Date.now());
    if (input.handover.kind === 'onTheSpot') {
      throw new ApiProblem('validation', { issues: [{ path: ['handover', 'kind'], message: 'Members only' }] });
    }
    const atOnce = input.lines.findIndex((line) => line.handOverNow === true);
    if (atOnce !== -1) {
      throw new ApiProblem('validation', {
        issues: [{ path: ['lines', atOnce, 'handOverNow'], message: 'Members only' }],
      });
    }
  }
  const priced = priceOrder((id) => room.entry(id), lineInputs(input), {
    channel,
    defaultVatRate: room.event.defaultVatRate,
    stockItemOf: (id) => room.stockItem(id),
    collaboratorExists: (id) => room.collaborator(id) !== undefined,
    ...opt('expectedTotalCents', channel === 'customer' ? input.expectedTotalCents : undefined),
  });
  if (!priced.ok) throw fromDomainProblem(priced.error);
  if (channel === 'customer' && input.paymentChoice !== undefined) {
    const limits = checkCustomerOrder({
      eventStatus: room.status,
      customerOrderingPaused: room.customerOrdering.paused,
      customerBlocked: customer?.blocked ?? false,
      limits: UNPAID_ORDER_CEILING,
      openUnpaidBalances: openUnpaidBalances(room, customer?.id),
      paymentChoice: input.paymentChoice,
      totalCents: priced.value.totalCents,
    });
    if (!limits.ok) throw fromDomainProblem(limits.error);
    if (
      input.paymentChoice === 'payNow' &&
      priced.value.totalCents > 0 &&
      priced.value.totalCents < ONLINE_MINIMUM_CENTS
    ) {
      throw new ApiProblem('amountTooLow', { minimumCents: ONLINE_MINIMUM_CENTS });
    }
  }
  return { priced: priced.value, handover: resolveHandover(room, input.handover) };
}

/** The stations whose tickets start ready: those that prepare nothing. */
function nonPreparingStations(room: RoomState): StationId[] {
  return [...room.stations().values()].filter((station) => !station.prepares).map((station) => station.id);
}

/**
 * On the spot, the stations whose lines are done as the order is placed: the placing shared device's own station (a
 * «Venda» on the bar's tablet), or the station a member's own phone or tablet says it's working at (`atStationId`,
 * from its bar view). A phone selling from «Nova» names none, so every station with lines waits.
 */
function stationsDoneAtOnce(room: RoomState, caller: RoomCaller, atStationId: string | undefined): StationId[] {
  if (caller.kind !== 'member') return [];
  if (caller.device.kind === 'shared') {
    const own = caller.device.stationId === undefined ? undefined : parseId('station', caller.device.stationId);
    return own === undefined ? [] : [own];
  }
  if (atStationId === undefined) return [];
  const stationId = parseId('station', atStationId);
  if (stationId === undefined || !room.stations().has(stationId)) {
    throw new ApiProblem('notFound', {}, 'No such station at this event.');
  }
  return [stationId];
}

function existingCustomer(room: RoomState, caller: RoomCaller): CustomerDoc | undefined {
  return caller.kind === 'customer' ? customerByTokenHash(room.sql, caller.tokenHash) : undefined;
}

export const create = defineCommand({
  input: OrderCreateInput,
  access: { callers: ['member', 'customer', 'client'], action: 'order.place' },
  idempotent: true,
  async prepare(ctx, input): Promise<Prepared> {
    if (
      ctx.caller.kind === 'member' &&
      ctx.caller.member.id === UNNAMED_MEMBER_ID &&
      input.lines.some((line) => line.giveAway !== undefined)
    ) {
      throw new ApiProblem('forbidden');
    }
    const orderId = newId('order');
    const channel = channelOf(ctx.caller);
    const customer =
      ctx.caller.kind === 'client' ? await prepareCustomer(ctx.config.sessionPepper, ctx.idempotencyKey) : undefined;
    if (channel !== 'customer' || input.paymentChoice !== 'payNow') return { orderId, ...opt('customer', customer) };
    if (ctx.caller.kind === 'customer' && existingCustomer(ctx.room, ctx.caller) === undefined) {
      throw new ApiProblem('unauthorized', {}, 'Unknown customer token for this event.');
    }
    const { priced } = plan(ctx.room, input, channel, existingCustomer(ctx.room, ctx.caller));
    if (priced.totalCents === 0) return { orderId, ...opt('customer', customer) };
    if (isPageProvider(input.paymentProvider)) {
      const attempt = {
        orderId,
        paymentId: newId('payment'),
        amountCents: priced.totalCents,
        returnUrl: input.returnUrl ?? orderPageUrl(ctx.config.publicOrigin, ctx.room.event.slug, orderId),
        description: attemptDescription(ctx.room, undefined),
      };
      let redirect: PageAttempt;
      if (input.paymentProvider === 'paycomet') {
        redirect = await startAttempt(ctx, requirePaycomet(ctx), attempt);
      } else {
        const gateway = await requireRedsys(ctx);
        // The order isn't made yet: it'll expire 15 minutes from now, as the try does.
        const expiresAt = attemptExpiry({ status: 'awaitingPayment' }, Date.parse(ctx.now));
        // Keep the card paid with, when the customer asked and kept cards are on (Redsys's pay-by-reference).
        const saveCard = input.saveCard === true && ctx.config.redsys?.savedCards === true;
        redirect = await startRedsysAttempt(ctx, gateway, {
          ...attempt,
          expiresAt,
          ...(saveCard ? { card: { kind: 'save' } } : {}),
        });
      }
      return { orderId, ...opt('customer', customer), redirect };
    }
    const gateway = paymentsGateway(ctx.env, ctx.config);
    if (gateway === undefined) {
      throw new ApiProblem('paymentProviderUnavailable', {}, 'Online payments are not set up for this environment.');
    }
    const paymentId = newId('payment');
    const intent = await gateway.createOnlineIntent({
      eventId: ctx.room.eventId,
      orderId,
      paymentId,
      amountCents: priced.totalCents,
      description: `${ctx.room.event.name} · comanda`,
      idempotencyKey: paymentId,
    });
    return {
      orderId,
      ...opt('customer', customer),
      intent: { paymentId, id: intent.id, clientSecret: intent.clientSecret, amountCents: priced.totalCents },
    };
  },
  run(ctx, input) {
    const { caller } = ctx;
    const channel = channelOf(caller);
    const prepared = ctx.prepared;
    let customer: CustomerDoc | undefined;
    if (caller.kind === 'customer') customer = requireCustomer(ctx);
    const { priced, handover } = plan(ctx.room, input, channel, customer);
    let issued: { readonly customerId: CustomerId; readonly token: NewCustomerToken['token'] } | undefined;
    if (caller.kind === 'client') {
      if (prepared.customer === undefined) throw new Error('A client order without a prepared customer');
      customer = insertCustomer(ctx, prepared.customer, caller.apiClientId);
      issued = { customerId: prepared.customer.id, token: prepared.customer.token };
    }
    const member = ctx.actor.kind === 'member' ? ctx.actor : undefined;
    const apiClientId = caller.kind === 'customer' || caller.kind === 'client' ? caller.apiClientId : undefined;
    const lines: NewOrderLine[] = priced.lines.map((line, index) => {
      const giveAway = input.lines[index]?.giveAway;
      // From the tray (ADR 0010). A customer's is refused by the domain (members only).
      const handOverNow = input.lines[index]?.handOverNow === true;
      return {
        ...line,
        id: newId('line'),
        ...(handOverNow ? { handOverNow } : {}),
        ...(giveAway === undefined || member === undefined
          ? {}
          : {
              giveAway: {
                reason: giveAway.reason,
                ...opt('note', giveAway.note),
                ...opt('collaboratorId', giveAway.collaboratorId),
                ...opt(
                  'collaboratorName',
                  giveAway.collaboratorId === undefined
                    ? undefined
                    : ctx.room.collaborator(giveAway.collaboratorId)?.name,
                ),
                ...opt('recipientMemberId', giveAway.recipientMemberId),
                memberId: member.memberId,
                at: ctx.now,
              },
            }),
      };
    });
    const created = createOrder({
      id: prepared.orderId,
      eventId: ctx.room.eventId,
      channel,
      ...opt('apiClientId', apiClientId),
      ...opt('customerId', customer?.id),
      ...opt('customerName', input.customerName),
      ...(member?.deviceId === undefined ? {} : { placedBy: { memberId: member.memberId, deviceId: member.deviceId } }),
      handover,
      ...opt('paymentChoice', channel === 'customer' ? input.paymentChoice : undefined),
      ...opt('handoverPayment', channel === 'customer' ? input.handoverPayment : undefined),
      // A big one, or one too many unpaid, is collected before it's prepared (ADR 0018).
      onHold:
        channel === 'customer' &&
        input.paymentChoice === 'atHandover' &&
        startsOnHold(ctx.room.event.payFirst, {
          totalCents: priced.totalCents,
          openUnpaidBalances: openUnpaidBalances(ctx.room, customer?.id),
        }),
      lines,
      now: ctx.now,
      nonPreparingStations: nonPreparingStations(ctx.room),
      ...(handover.kind === 'onTheSpot'
        ? { stationsDoneAtOnce: stationsDoneAtOnce(ctx.room, caller, input.atStationId) }
        : {}),
    });
    if (!created.ok) throw fromDomainProblem(created.error);
    takeStock(ctx, priced.stock);
    takeStockItems(ctx, priced.stockItems);

    let doc: OrderDoc = toDoc(created.value.order, {
      payments: [],
      refunds: [],
      history: [],
      updatedAt: ctx.now,
      seq: ctx.nextSeq(),
    });
    let types: EventLogEntryType[] = [];
    for (const effect of created.value.effects) {
      if (effect.kind === 'assignNumber') {
        doc = { ...doc, number: nextOrderNumber(ctx.room, doc.id), placedSeq: ctx.nextSeq() };
      }
      if (effect.kind === 'log') types.push(effect.type);
    }

    let payment: { paymentId: PaymentId; clientSecret: string; amountCents: Cents; currency: 'eur' } | undefined;
    let redirect: ReturnType<typeof redirectView> | undefined;
    if (doc.status === 'awaitingPayment') {
      const { intent } = prepared;
      if (priced.totalCents === 0) {
        // Nothing to pay: it's placed straight away.
        const settled = applyCommand(ctx, doc, { kind: 'settlePayment' });
        doc = settled.doc;
        types = [...types, ...settled.types];
      } else if (isPageProvider(input.paymentProvider)) {
        const attempt = prepared.redirect;
        if (attempt?.amountCents !== priced.totalCents) {
          throw new ApiProblem('priceChanged', {
            totalCents: priced.totalCents,
            expectedTotalCents: attempt?.amountCents ?? 0,
          });
        }
        const pending = attemptPayment(ctx, doc, attempt, false);
        doc = { ...doc, payments: [pending] };
        redirect = redirectView(pending);
      } else {
        if (intent?.amountCents !== priced.totalCents) {
          throw new ApiProblem('priceChanged', {
            totalCents: priced.totalCents,
            expectedTotalCents: intent?.amountCents ?? 0,
          });
        }
        const pending: PaymentDoc = {
          id: intent.paymentId,
          orderId: doc.id,
          method: 'customerPhone',
          amountCents: intent.amountCents,
          status: 'pending',
          createdAt: ctx.now,
          stripePaymentIntentId: intent.id,
          clientSecret: intent.clientSecret,
        };
        doc = { ...doc, payments: [pending] };
        payment = {
          paymentId: intent.paymentId,
          clientSecret: intent.clientSecret,
          amountCents: intent.amountCents,
          currency: 'eur',
        };
      }
    }
    doc = commitOrder(ctx, { before: undefined, after: doc, types, action: 'order.place' });
    return {
      order: orderView(doc, channel === 'member' ? 'member' : 'customer'),
      ...opt('customer', issued),
      ...opt('payment', payment),
      ...opt('redirect', redirect),
    };
  },
  // A first order's customer token is kept sealed in the idempotency record (S7).
  recordAs: (output, prepared) =>
    output.customer === undefined || prepared.customer === undefined
      ? output
      : { ...output, customer: { ...output.customer, token: recordedToken(prepared.customer) } },
});
