import { z } from 'zod';

import {
  CashBoxId,
  CustomAmountLine,
  DeviceId,
  LineName,
  MemberId,
  MenuEntryLine,
  NonNegativeCents,
  OrderHistoryEntry,
  OrderId as OrderIdSchema,
  Order as OrderSchema,
  type OrderMoney as OrderMoneySchema,
  type OrderSummary,
  PaymentId,
  PaymentMethod,
  type Payment as PaymentSchema,
  PaymentStatus,
  PositiveCents,
  Refund as RefundSchema,
  StationId as StationIdSchema,
  StockItemId,
  Timestamp,
} from '@comandes/contract';
import {
  type CustomerId,
  isOnHold,
  latest,
  linesToBring,
  type OrderId,
  PAYMENT_PROVIDERS,
  orderLineName,
  orderMoney,
  type OrderMoney,
  type RefundRecord,
  type StationId,
  stationTickets,
  TAP_TO_PAY_SOURCES,
  TICKET_STATUSES,
  upgradeLines,
} from '@comandes/domain';

import { docColumn } from '../../room/sql.ts';
import type { RoomState } from '../../room/state.ts';
import { orderViews, type OrderView, type ReadyBoardView } from '../../room/views.ts';
import { isLocked } from '../payments/lock.ts';
import { byKey, opt } from './util.ts';

/**
 * The event's orders, as the room stores them: one row per order in `orders`, whose `doc` is the whole aggregate
 * (lines, station tickets, marks) WITH its payments and refunds embedded, so taking a payment writes one row, not two.
 * The `payments` and `refunds` tables stay empty.
 *
 * Every order is also kept in memory (`room.memo`, dropped when a command rolls back or the room wakes): numbering,
 * the open orders, the ready board, the alarm and W2b's metrics read it without reading rows. A night is ~400 orders.
 *
 * The rules are the domain's (`@comandes/domain`): the doc is a domain `Order` plus what the API adds.
 */

const TakenBy = z.object({ memberId: MemberId, deviceId: DeviceId });

/** A payment, as stored: the contract's Payment fields for every method, flat, plus what only the room needs. */
export const PaymentDoc = z.object({
  id: PaymentId,
  orderId: OrderIdSchema,
  method: PaymentMethod,
  amountCents: PositiveCents,
  status: PaymentStatus,
  createdAt: Timestamp,
  succeededAt: Timestamp.exactOptional(),
  failureReason: z.string().exactOptional(),
  stripePaymentIntentId: z.string().exactOptional(),
  /** The PaymentIntent's client secret, to hand it out again ("creates or reuses"). Never in a view or the log. */
  clientSecret: z.string().exactOptional(),
  source: z.enum(TAP_TO_PAY_SOURCES).exactOptional(),
  tenderedCents: PositiveCents.exactOptional(),
  changeCents: NonNegativeCents.exactOptional(),
  cashBoxId: CashBoxId.exactOptional(),
  takenBy: TakenBy.exactOptional(),
  /** A PaymentIntent the outbox still has to cancel at Stripe (`pending`), or did (`done`). */
  stripeCancel: z.enum(['pending', 'done']).exactOptional(),
  /** Failed attempts to cancel it at Stripe, and when the outbox may try again (ms). */
  attempts: z.int().min(0).exactOptional(),
  retryAt: z.int().exactOptional(),
  /** Paid from a member's pay QR. */
  viaPayLink: z.boolean().exactOptional(),
  cardBrand: z.string().exactOptional(),
  last4: z.string().exactOptional(),
  // PAYCOMET (ADR 0015) -------------------------------------------------------------------------------------------
  /** Who takes a payment on the customer's phone. Absent: Stripe (every payment stored before PAYCOMET). */
  provider: z.enum(PAYMENT_PROVIDERS).exactOptional(),
  /** PAYCOMET's reference for this attempt (`order`, in `paycomet_refs`). */
  paycometOrder: z.string().exactOptional(),
  /** PAYCOMET's page for this attempt, to hand it out again ("creates or reuses"). Never in a view or the log. */
  redirectUrl: z.string().exactOptional(),
  /** Until when the page is handed out again: the order's expiry, or about 15 minutes. */
  expiresAt: Timestamp.exactOptional(),
  /** The bank's authorization code, from PAYCOMET: its refunds need it. */
  authCode: z.string().exactOptional(),
  /** A hash of where the customer goes back to: the page is handed out again only to come back to the same place. */
  returnHash: z.string().exactOptional(),
  /** The customer came back from the page (`ok` or `ko`): it isn't handed out again, and still awaits PAYCOMET's word. */
  returned: z.enum(['ok', 'ko']).exactOptional(),
  /** How many times the alarm has asked PAYCOMET about it (`/info`). */
  polls: z.int().min(0).exactOptional(),
  /** Chargebacks PAYCOMET notified (TransactionType 106): recorded for managers; no money moved here. */
  chargebacks: z.array(z.object({ amountCents: z.int().min(0), at: z.string() })).exactOptional(),
  // Redsys (ADR 0017): `redirectUrl`, `expiresAt`, `authCode`, `returnHash`, `returned` and `polls` as above ------
  /** Redsys's order number for this try (`Ds_Merchant_Order`, in `redsys_refs`). */
  redsysOrder: z.string().exactOptional(),
  /** How it was paid on Redsys's page (`Ds_ProcessedPayMethod`: 68 Bizum, 71 Google Pay, 72 Apple Pay…). */
  payMethod: z.string().max(10).exactOptional(),
  /** A Bizum request to pay, sent to the customer's bank app (docs/plan-bizum-rtp.md): Bizum waits 4 minutes. */
  bizumRequest: z.boolean().exactOptional(),
  /**
   * When Redsys was asked to charge a card for it (typed here or kept), while nobody knows what became of it: no other
   * phone payment starts on the order (`features/payments/charging.ts`). Gone once it's settled.
   */
  chargingAt: Timestamp.exactOptional(),
  /** Its customer has their bank's check to pass (ADR 0021): what the check needs waits in `redsys_refs`. */
  checking: z.boolean().exactOptional(),
  /** Paid with a card typed on our own page. */
  typedCard: z.boolean().exactOptional(),
  /** When the bank refused that card, for the limits on refused ones (the domain's `TYPED_CARD_LIMITS`). */
  refusedAt: Timestamp.exactOptional(),
});
export type PaymentDoc = z.output<typeof PaymentDoc>;

/** A refund, as stored: the contract's Refund plus the outbox's bookkeeping for Stripe refunds. */
export const RefundDoc = RefundSchema.extend({
  failureReason: z.string().exactOptional(),
  /** Failed attempts to reach Stripe or PAYCOMET, and when the outbox may try again (ms). */
  attempts: z.int().min(0).exactOptional(),
  retryAt: z.int().exactOptional(),
  /** A PAYCOMET refund its notification (TransactionType 2) has already been matched to. */
  paycometNotified: z.boolean().exactOptional(),
  /**
   * A PAYCOMET refund the outbox has asked PAYCOMET for at least once, written before the call: from then on it asks
   * `/info` before any other try, since PAYCOMET has no idempotency key.
   */
  paycometTried: z.boolean().exactOptional(),
  /** A Redsys refund its notification (`Ds_TransactionType` 3) has already been matched to. */
  redsysNotified: z.boolean().exactOptional(),
  /**
   * A Redsys refund the outbox has asked Redsys for at least once, written before the call: from then on it asks the
   * query service before any other try, since Redsys has no idempotency key and refunds a repeat again.
   */
  redsysTried: z.boolean().exactOptional(),
});
export type RefundDoc = z.output<typeof RefundDoc>;

/**
 * A station ticket as stored. Since lines carry their own marks (ADR 0010) it's a copy kept in step with them, for
 * readers that predate it; its lines are worked out from the order's lines when shown.
 */
export const StoredTicket = z.object({
  stationId: StationIdSchema,
  status: z.enum(TICKET_STATUSES),
  readyAt: Timestamp.exactOptional(),
});

/** A menu-entry line as stored: the contract's, plus the stock items it took (given back with it; never shown). */
const StoredMenuEntryLine = MenuEntryLine.extend({
  stockItems: z.array(z.object({ stockItemId: StockItemId, quantity: z.int().min(1) })).exactOptional(),
});
const StoredLine = z.discriminatedUnion('kind', [StoredMenuEntryLine, CustomAmountLine]);

export const OrderDoc = OrderSchema.omit({
  lines: true,
  tickets: true,
  paymentState: true,
  refunded: true,
  money: true,
  payments: true,
  refunds: true,
  history: true,
}).extend({
  lines: z.array(StoredLine).min(1),
  tickets: z.array(StoredTicket),
  payments: z.array(PaymentDoc),
  refunds: z.array(RefundDoc),
  history: z.array(OrderHistoryEntry),
  /** When it got its number (a log seq), so the next number follows the last one issued. */
  placedSeq: z.int().min(1).exactOptional(),
  /** Only a bar dispatch schedules completion. Existing takes have no timer. Never sent to clients. */
  barDispatch: z
    .object({
      at: Timestamp,
      by: TakenBy,
      version: z.int().positive(),
      cashBoxId: CashBoxId.exactOptional(),
    })
    .exactOptional(),
});
export type OrderDoc = z.output<typeof OrderDoc>;

// The cache -------------------------------------------------------------------------------------------------------

interface OrderIndex {
  readonly byId: Map<OrderId, OrderDoc>;
  /** PaymentIntent id → order. */
  readonly byIntent: Map<string, OrderId>;
  /** Our refund id, and Stripe's, → order. */
  readonly byRefund: Map<string, OrderId>;
}

/**
 * An order as read from its row: a menu-entry line placed before line names (ADR 0011) has neither `lineName` nor
 * `otherPicks`; `upgradeOrderDoc` gives it both.
 */
const ReadMenuEntryLine = StoredMenuEntryLine.extend({
  lineName: LineName.exactOptional(),
  otherPicks: z.array(z.string()).exactOptional(),
});
export const StoredOrderDoc = OrderDoc.extend({
  lines: z.array(z.discriminatedUnion('kind', [ReadMenuEntryLine, CustomAmountLine])).min(1),
});
export type StoredOrderDoc = z.output<typeof StoredOrderDoc>;

const Row = z.object({ doc: docColumn(StoredOrderDoc) });

/** A line placed before line names (ADR 0011) gets them from its product, variant and option names. */
function namedLine(line: StoredOrderDoc['lines'][number]): OrderDoc['lines'][number] {
  if (line.kind === 'customAmount') return line;
  const { lineName, otherPicks } = orderLineName(line);
  return { ...line, lineName, otherPicks: [...otherPicks] };
}

/**
 * An order stored in an earlier shape reads in today's, so views and rules see one model. Nothing is written: the
 * next change to the order stores it so.
 * - Lines placed before line names (ADR 0011) get theirs from their names (`orderLineName`).
 * - An order stored before lines carried their own marks (ADR 0010) gets its lines' readiness from its station
 *   tickets, and one stored before lines carried `taken` (ADR 0012) its taken mark on the lines that were to bring
 *   then (domain › upgradeLines).
 */
export function upgradeOrderDoc(stored: StoredOrderDoc): OrderDoc {
  const doc: OrderDoc = { ...stored, lines: stored.lines.map(namedLine) };
  const lines = upgradeLines(doc);
  return lines === doc.lines ? doc : { ...doc, lines: [...lines] };
}

function indexDoc(index: OrderIndex, doc: OrderDoc): void {
  index.byId.set(doc.id, doc);
  for (const payment of doc.payments) {
    if (payment.stripePaymentIntentId !== undefined) index.byIntent.set(payment.stripePaymentIntentId, doc.id);
  }
  for (const refund of doc.refunds) {
    index.byRefund.set(refund.id, doc.id);
    if (refund.stripeRefundId !== undefined) index.byRefund.set(refund.stripeRefundId, doc.id);
  }
}

function orderIndex(room: RoomState): OrderIndex {
  return room.memo('orders', () => {
    const index: OrderIndex = { byId: new Map(), byIntent: new Map(), byRefund: new Map() };
    for (const { doc } of room.sql.all(Row, 'SELECT doc FROM orders')) indexDoc(index, upgradeOrderDoc(doc));
    return index;
  });
}

/** Every order of the event, from memory. */
export function orders(room: RoomState): ReadonlyMap<OrderId, OrderDoc> {
  return orderIndex(room).byId;
}

export function findOrder(room: RoomState, id: OrderId): OrderDoc | undefined {
  return orderIndex(room).byId.get(id);
}

export function orderByIntent(room: RoomState, paymentIntentId: string): OrderDoc | undefined {
  const id = orderIndex(room).byIntent.get(paymentIntentId);
  return id === undefined ? undefined : findOrder(room, id);
}

export function orderByRefund(room: RoomState, refundId: string): OrderDoc | undefined {
  const id = orderIndex(room).byRefund.get(refundId);
  return id === undefined ? undefined : findOrder(room, id);
}

/**
 * Told about every order write, with the order before (undefined when new) and after, while the cache still holds
 * the order before: a tally kept beside the cache (W2b's suggestion counts) builds itself from the cache, then
 * applies the change. A rolled-back command drops every memo, so a tally never keeps a change that didn't commit.
 */
export const orderWriteListeners: ((room: RoomState, before: OrderDoc | undefined, after: OrderDoc) => void)[] = [];

/** Writes an order (one row) and keeps the cache in step. Inside a command's transaction. */
export function putOrder(room: RoomState, doc: OrderDoc): void {
  const before = orderIndex(room).byId.get(doc.id);
  for (const listener of orderWriteListeners) listener(room, before, doc);
  room.sql.exec(
    `INSERT INTO orders (id, status, customer_id, number, updated_at, doc) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET status = excluded.status, customer_id = excluded.customer_id,
       number = excluded.number, updated_at = excluded.updated_at, doc = excluded.doc`,
    doc.id,
    doc.status,
    doc.customerId ?? null,
    doc.number ?? null,
    doc.updatedAt,
    JSON.stringify(doc),
  );
  indexDoc(orderIndex(room), doc);
}

/** Whether any order has a line prepared at this station (W2b refuses to delete it then). */
export function stationHasOrders(room: RoomState, stationId: StationId): boolean {
  for (const doc of orders(room).values()) {
    if (doc.lines.some((line) => line.kind === 'menuEntry' && line.stationId === stationId)) return true;
  }
  return false;
}

// Money -----------------------------------------------------------------------------------------------------------

/** What the order owes and has paid, by the domain's rule, with refunds as they stand. */
export function moneyOf(doc: OrderDoc): OrderMoney {
  return orderMoney(doc, doc.payments, doc.refunds);
}

/**
 * Refunds as decisions must see them: a Stripe refund still pending is money already promised back, so it counts as
 * returned. Without this, a second removal while the first refund is on its way would refund the same money twice.
 */
export function committedRefunds(doc: Pick<OrderDoc, 'refunds'>): readonly RefundRecord[] {
  return doc.refunds.map((refund) => (refund.status === 'pending' ? { ...refund, status: 'succeeded' } : refund));
}

/** The payments and refunds a domain rule decides with (see `committedRefunds`). */
export function decisionContext(doc: OrderDoc): {
  readonly payments: OrderDoc['payments'];
  readonly refunds: readonly RefundRecord[];
} {
  return { payments: doc.payments, refunds: committedRefunds(doc) };
}

/** The money a decision works with: pending Stripe refunds count as returned. */
export function decisionMoney(doc: OrderDoc): OrderMoney {
  return orderMoney(doc, doc.payments, committedRefunds(doc));
}

// Views -----------------------------------------------------------------------------------------------------------

export type PaymentView = z.output<typeof PaymentSchema>;
export type RefundView = z.output<typeof RefundSchema>;
export type MoneyView = z.output<typeof OrderMoneySchema>;
export type OrderSummaryView = z.output<typeof OrderSummary>;
export type Audience = 'member' | 'customer';

export function paymentView(payment: PaymentDoc): PaymentView {
  const base = {
    id: payment.id,
    orderId: payment.orderId,
    amountCents: payment.amountCents,
    status: payment.status,
    createdAt: payment.createdAt,
    ...opt('succeededAt', payment.succeededAt),
    ...opt('failureReason', payment.failureReason),
  };
  switch (payment.method) {
    case 'customerPhone':
      return {
        ...base,
        method: 'customerPhone',
        ...opt('provider', payment.provider),
        ...opt('stripePaymentIntentId', payment.stripePaymentIntentId),
        ...opt('paycometOrder', payment.paycometOrder),
        ...opt('redsysOrder', payment.redsysOrder),
        ...opt('bizumRequest', payment.bizumRequest),
        ...(isLocked(payment, Date.now()) ? { confirming: true } : {}),
      };
    case 'tapToPay':
      return {
        ...base,
        method: 'tapToPay',
        source: payment.source ?? 'memberApp',
        stripePaymentIntentId: payment.stripePaymentIntentId ?? '',
        ...opt('takenBy', payment.takenBy),
      };
    case 'externalTerminal':
      if (payment.takenBy === undefined) throw new Error(`Payment ${payment.id} has no takenBy`);
      return { ...base, method: 'externalTerminal', takenBy: payment.takenBy };
    case 'cash':
      if (payment.takenBy === undefined || payment.cashBoxId === undefined) {
        throw new Error(`Cash payment ${payment.id} has no box or member`);
      }
      return {
        ...base,
        method: 'cash',
        tenderedCents: payment.tenderedCents ?? payment.amountCents,
        changeCents: payment.changeCents ?? NonNegativeCents.parse(0),
        cashBoxId: payment.cashBoxId,
        takenBy: payment.takenBy,
      };
  }
}

export function refundView(refund: RefundDoc): RefundView {
  const {
    failureReason: _failureReason,
    attempts: _attempts,
    retryAt: _retryAt,
    paycometNotified: _paycometNotified,
    paycometTried: _paycometTried,
    redsysNotified: _redsysNotified,
    redsysTried: _redsysTried,
    ...view
  } = refund;
  return view;
}

export function moneyView(money: OrderMoney): MoneyView {
  return {
    itemsCents: money.itemsCents,
    giveAwayCents: money.giveAwayCents,
    dueCents: money.dueCents,
    paidCents: money.paidCents < 0 ? NonNegativeCents.parse(0) : money.paidCents,
    balanceCents: money.balanceCents,
    refundedCents: money.refundedCents,
    pendingCents: money.pendingCents,
    vat: [...money.vat],
  };
}

/** The contract's Order. Members also get its history; customers never see orders' internals. */
export function orderView(doc: OrderDoc, audience: Audience): OrderView {
  const {
    tickets: _tickets,
    payments,
    refunds,
    history,
    placedSeq: _placedSeq,
    barDispatch: _dispatch,
    lines,
    ...rest
  } = doc;
  const money = moneyOf(doc);
  return {
    ...rest,
    lines: lines.map((line) => {
      if (line.kind !== 'menuEntry') return line;
      const { stockItems: _stockItems, ...shown } = line;
      return shown;
    }),
    tickets: stationTickets(doc).map((ticket) => ({ ...ticket, lineIds: [...ticket.lineIds] })),
    paymentState: money.paymentState,
    refunded: money.refunded,
    money: moneyView(money),
    payments: payments.map(paymentView),
    refunds: refunds.map(refundView),
    ...(audience === 'member' ? { history } : {}),
  };
}

/** What webhooks carry about an order: never a token, never personal data. */
export function orderSummary(doc: OrderDoc): OrderSummaryView {
  const money = moneyOf(doc);
  return {
    id: doc.id,
    ...opt('number', doc.number),
    status: doc.status,
    channel: doc.channel,
    ...opt('customerId', doc.customerId),
    ...opt('apiClientId', doc.apiClientId),
    handover: doc.handover,
    paymentState: money.paymentState,
    ...(isOnHold(doc) ? { held: true as const } : {}),
    refunded: money.refunded,
    totalCents: money.dueCents,
    balanceCents: money.balanceCents,
    ...opt('takenAt', doc.taken?.at),
    ...opt('reason', doc.cancellation?.reason),
    updatedAt: doc.updatedAt,
    version: doc.version,
  };
}

/**
 * Where a pickup's number is on the ready board: `ready` while some part of it waits to be collected (ADR 0010),
 * `preparing` while it's open with nothing to collect, `gone` once closed. Deliveries, on-the-spot orders and orders
 * without a number are never on it.
 */
export function boardPlace(
  doc: Pick<OrderDoc, 'handover' | 'number' | 'status' | 'lines' | 'hold'> | undefined,
): 'preparing' | 'ready' | 'gone' {
  if (doc?.handover.kind !== 'pickup' || doc.number === undefined) return 'gone';
  // On hold, nobody makes it, and nothing of it is collected (ADR 0018): it comes back once paid or let through.
  if (isOnHold(doc)) return 'gone';
  if (doc.status !== 'placed' && doc.status !== 'ready') return 'gone';
  return linesToBring(doc).length > 0 ? 'ready' : 'preparing';
}

/** When a pickup's part waiting at the bar got ready: the latest of its lines to collect. */
function readyToCollectAt(doc: OrderDoc): string {
  return latest(linesToBring(doc).map((line) => line.readyAt ?? line.handedOver?.at)) ?? doc.readyAt ?? doc.updatedAt;
}

/** The pickup numbers ready (some part to collect) and still being prepared, oldest first. */
export function readyBoard(room: RoomState): ReadyBoardView {
  const pickups = [...orders(room).values()];
  const numbers = (place: 'preparing' | 'ready', at: (doc: OrderDoc) => string) =>
    pickups
      .filter((doc) => boardPlace(doc) === place)
      .sort(byKey(at))
      .flatMap((doc) => (doc.number === undefined ? [] : [doc.number]));
  return {
    ready: numbers('ready', readyToCollectAt),
    preparing: numbers('preparing', (doc) => doc.placedAt ?? doc.createdAt),
  };
}

/** The open orders members see (placed and ready), oldest first. */
export function openOrderDocs(room: RoomState): OrderDoc[] {
  return [...orders(room).values()]
    .filter((doc) => doc.status === 'placed' || doc.status === 'ready')
    .sort(byKey((doc) => doc.placedAt ?? doc.createdAt));
}

/** One customer's orders, newest first. */
export function customerOrderDocs(room: RoomState, customerId: CustomerId): OrderDoc[] {
  return [...orders(room).values()]
    .filter((doc) => doc.customerId === customerId)
    .sort(byKey((doc) => doc.id))
    .reverse();
}

orderViews.openOrders = (room) => openOrderDocs(room).map((doc) => orderView(doc, 'member'));
orderViews.customerOrders = (room, customerId) =>
  customerOrderDocs(room, customerId).map((doc) => orderView(doc, 'customer'));
orderViews.readyBoard = readyBoard;
