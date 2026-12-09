import type { z } from 'zod';

import type { Metrics, Report } from '@comandes/contract';
import {
  cents,
  collaboratorUsage,
  GIVE_AWAY_REASONS,
  GIVE_AWAY_RECIPIENTS,
  type GiveAwayReason,
  type MemberId,
  type MenuEntryId,
  PAYMENT_METHODS,
  PAYMENT_PROVIDERS,
  type PaymentMethod,
  type PaymentProvider,
  REFUND_REASONS,
  type StationId,
  vatRate,
} from '@comandes/domain';

import type { ReportLine, ReportRefund } from '../../integrations/reports/rows.ts';
import type { RoomState } from '../../room/state.ts';
import { cashBoxViews } from '../cash/boxes.ts';
import { moneyOf, type OrderDoc, orders } from '../orders/store.ts';

/**
 * The event's figures, worked out from W2a's orders, which the room keeps in memory: a metrics read or a report reads
 * no rows (the first read after the room wakes loads the orders once, ~400 rows on a big night). Nothing is
 * precomputed, so taking an order writes no counter row; a night's orders are a few hundred, and adding them up is
 * cheaper than any row written.
 *
 * What counts:
 * - an order **counts as a sale** once it's placed (placed, ready or handed over); orders awaiting payment, expired
 *   or cancelled don't, and their stock went back;
 * - a line's **units** are its quantity, unless it was removed; given-away units are counted apart;
 * - **money** is what was paid: succeeded payments and succeeded refunds, from every order (a cancelled paid order is
 *   in both, and nets to 0).
 */

export type MetricsView = z.output<typeof Metrics>;
export type ReportView = z.output<typeof Report>;
type Line = OrderDoc['lines'][number];

const SALE_STATUSES: ReadonlySet<OrderDoc['status']> = new Set(['placed', 'ready', 'handedOver']);

export function countsAsSale(doc: Pick<OrderDoc, 'status'>): boolean {
  return SALE_STATUSES.has(doc.status);
}

/** Lines still on the order. */
function activeLines(doc: OrderDoc): Line[] {
  return doc.lines.filter((line) => line.removed === undefined);
}

function add<K>(map: Map<K, number>, key: K, amount: number): void {
  map.set(key, (map.get(key) ?? 0) + amount);
}

/** Sorts by a number first, then by a name (Catalan order). */
function thenByName(difference: number, a: string, b: string): number {
  return difference === 0 ? a.localeCompare(b, 'ca') : difference;
}

function sortedByCount<T extends { readonly quantity: number; readonly name: string }>(items: T[]): T[] {
  return items.sort((a, b) => thenByName(b.quantity - a.quantity, a.name, b.name));
}

/** Every order, from memory. */
function allOrders(room: RoomState): readonly OrderDoc[] {
  return [...orders(room).values()];
}

// Shared tallies -------------------------------------------------------------------------------------------------------

interface EntryTally {
  readonly menuEntryId: MenuEntryId;
  readonly priceLabel?: string;
  name: string;
  quantity: number;
  grossCents: number;
  giveAwayQuantity: number;
}

/**
 * Units and gross per menu entry, over the orders that count as sales. `byPriceLabel` splits an entry by the price
 * label its lines were sold at (ADR 0013): the report's «Cartró normal» at each round.
 */
function tallyEntries(sales: readonly OrderDoc[], byPriceLabel: boolean): Map<string, EntryTally> {
  const tally = new Map<string, EntryTally>();
  for (const doc of sales) {
    for (const line of activeLines(doc)) {
      if (line.kind !== 'menuEntry') continue;
      const priceLabel = byPriceLabel ? line.priceLabel : undefined;
      // A label is never empty, so `id` alone and `id` + label never collide.
      const key = priceLabel === undefined ? line.menuEntryId : `${line.menuEntryId}\n${priceLabel}`;
      const row = tally.get(key) ?? {
        menuEntryId: line.menuEntryId,
        ...(priceLabel === undefined ? {} : { priceLabel }),
        name: line.productName,
        quantity: 0,
        grossCents: 0,
        giveAwayQuantity: 0,
      };
      if (line.giveAway === undefined) {
        row.quantity += line.quantity;
        row.grossCents += line.totalCents;
      } else {
        row.giveAwayQuantity += line.quantity;
      }
      tally.set(key, row);
    }
  }
  return tally;
}

/**
 * A row of money by method: phone payments split by provider (ADR 0015), so the close can be checked against Stripe's
 * dashboard and PAYCOMET's panel. Keyed `customerPhone:stripe`, `cash`…
 */
type MethodKey = PaymentMethod | `customerPhone:${PaymentProvider}`;

interface MethodRow {
  readonly method: PaymentMethod;
  readonly provider?: PaymentProvider;
}

/** The rows in display order: methods as the domain lists them, a phone's providers as it lists those. */
const METHOD_ROWS: readonly (MethodRow & { readonly key: MethodKey })[] = PAYMENT_METHODS.flatMap(
  (method): (MethodRow & { readonly key: MethodKey })[] =>
    method === 'customerPhone'
      ? PAYMENT_PROVIDERS.map((provider) => ({ key: `customerPhone:${provider}` as const, method, provider }))
      : [{ key: method, method }],
);

function methodKey(method: PaymentMethod, provider: PaymentProvider | undefined): MethodKey {
  return method === 'customerPhone' ? `customerPhone:${provider ?? 'stripe'}` : method;
}

/** A refund's provider: the route it went back by, for a phone payment (Stripe, PAYCOMET or Redsys). */
function refundProvider(route: OrderDoc['refunds'][number]['route']): PaymentProvider | undefined {
  return route === 'stripe' || route === 'paycomet' || route === 'redsys' ? route : undefined;
}

interface MoneyTally {
  readonly paymentsByMethod: Map<MethodKey, number>;
  readonly paymentCountByMethod: Map<MethodKey, number>;
  readonly refundsByMethod: Map<MethodKey, number>;
  refundsCents: number;
}

/** Succeeded payments and refunds, by method (and a phone's provider), over every order. */
function tallyMoney(all: readonly OrderDoc[]): MoneyTally {
  const tally: MoneyTally = {
    paymentsByMethod: new Map(),
    paymentCountByMethod: new Map(),
    refundsByMethod: new Map(),
    refundsCents: 0,
  };
  for (const doc of all) {
    for (const payment of doc.payments) {
      if (payment.status !== 'succeeded') continue;
      const key = methodKey(payment.method, payment.provider);
      add(tally.paymentsByMethod, key, payment.amountCents);
      add(tally.paymentCountByMethod, key, 1);
    }
    for (const refund of doc.refunds) {
      if (refund.status !== 'succeeded') continue;
      add(tally.refundsByMethod, methodKey(refund.method, refundProvider(refund.route)), refund.amountCents);
      tally.refundsCents += refund.amountCents;
    }
  }
  return tally;
}

/** The rows with money in them, with the contract's `{ method, provider? }`. */
function methodRows(has: (key: MethodKey) => boolean) {
  return METHOD_ROWS.filter((row) => has(row.key)).map((row) => ({
    key: row.key,
    method: row.method,
    ...(row.provider === undefined ? {} : { provider: row.provider }),
  }));
}

function giveAwayValue(sales: readonly OrderDoc[]): number {
  let total = 0;
  for (const doc of sales) {
    for (const line of activeLines(doc)) if (line.giveAway !== undefined) total += line.totalCents;
  }
  return total;
}

/** Reasons in the order «A qui?» shows them, then the earlier ones. */
const REASON_ORDER: readonly GiveAwayReason[] = [
  ...GIVE_AWAY_RECIPIENTS,
  ...GIVE_AWAY_REASONS.filter((reason) => !(GIVE_AWAY_RECIPIENTS as readonly GiveAwayReason[]).includes(reason)),
];

interface GiveAwayTally {
  readonly byReason: { readonly reason: GiveAwayReason; readonly quantity: number; readonly valueCents: number }[];
  readonly byCollaborator: CollaboratorRow[];
}

type CollaboratorRow = ReportView['giveAwaysByCollaborator'] extends readonly (infer R)[] | undefined ? R : never;

/**
 * Give-aways by who they went to (units and value), and per collaborator: every collaborator on the list, given
 * something or not, plus any given something who has left it, most given first.
 */
function tallyGiveAways(room: RoomState, sales: readonly OrderDoc[]): GiveAwayTally {
  const reasons = new Map<GiveAwayReason, { quantity: number; valueCents: number }>();
  const names = new Map<string, string>();
  for (const doc of sales) {
    for (const line of activeLines(doc)) {
      if (line.giveAway === undefined) continue;
      const row = reasons.get(line.giveAway.reason) ?? { quantity: 0, valueCents: 0 };
      row.quantity += line.quantity;
      row.valueCents += line.totalCents;
      reasons.set(line.giveAway.reason, row);
      const { collaboratorId, collaboratorName } = line.giveAway;
      if (collaboratorId !== undefined && collaboratorName !== undefined) names.set(collaboratorId, collaboratorName);
    }
  }
  const usage = collaboratorUsage(sales);
  const listed = room.collaborators();
  const ids = new Set([...listed.keys(), ...usage.keys()]);
  const byCollaborator = [...ids].map((id): CollaboratorRow => {
    const doc = listed.get(id);
    const used = usage.get(id);
    return {
      collaboratorId: id,
      name: doc?.name ?? names.get(id) ?? id,
      ...(doc === undefined ? {} : { kind: doc.kind }),
      ...(doc?.allowance === undefined ? {} : { allowance: doc.allowance }),
      quantity: used?.units ?? 0,
      valueCents: used?.valueCents ?? cents(0),
    };
  });
  return {
    byReason: REASON_ORDER.flatMap((reason) => {
      const row = reasons.get(reason);
      return row === undefined ? [] : [{ reason, ...row }];
    }),
    byCollaborator: sortedByCount(byCollaborator),
  };
}

// Live metrics ----------------------------------------------------------------------------------------------------------

export const TOP_ENTRIES = 10;

/** `GET /metrics`: what's happening now. Money figures only when `withMoney` (managers and admins). */
export function liveMetrics(room: RoomState, now: string, withMoney: boolean): MetricsView {
  const all = allOrders(room);
  const sales = all.filter(countsAsSale);
  const statusCount = (status: OrderDoc['status']) => all.filter((doc) => doc.status === status).length;
  let readySeconds = 0;
  let readyCount = 0;
  for (const doc of all) {
    if (doc.placedAt === undefined || doc.readyAt === undefined) continue;
    const seconds = (Date.parse(doc.readyAt) - Date.parse(doc.placedAt)) / 1000;
    if (!Number.isFinite(seconds) || seconds < 0) continue;
    readySeconds += seconds;
    readyCount += 1;
  }
  // What sells most, whatever the price label: the card shouldn't fill the list once per round.
  const entries = tallyEntries(sales, false);
  const topEntries = sortedByCount(
    [...entries.values()]
      .filter((row) => row.quantity > 0)
      .map((row) => ({ menuEntryId: row.menuEntryId, name: row.name, quantity: row.quantity })),
  ).slice(0, TOP_ENTRIES);
  const limitedStock = [...room.entries().values()]
    .flatMap((entry) => {
      if (entry.availability.kind === 'limited') return [{ entry, remaining: entry.availability.remaining }];
      if (entry.availability.kind === 'soldOut' && entry.availability.cause === 'stock') {
        return [{ entry, remaining: 0 }];
      }
      return [];
    })
    .sort((a, b) => thenByName(a.remaining - b.remaining, a.entry.name, b.entry.name))
    .map(({ entry, remaining }) => ({ menuEntryId: entry.id, name: entry.name, remaining }));

  const given = tallyGiveAways(room, sales);
  const metrics: MetricsView = {
    at: now,
    orders: {
      waiting: statusCount('placed'),
      ready: statusCount('ready'),
      handedOver: statusCount('handedOver'),
      cancelled: statusCount('cancelled'),
      ...(readyCount === 0 ? {} : { averagePlacedToReadySeconds: Math.round(readySeconds / readyCount) }),
      byChannel: {
        customer: sales.filter((doc) => doc.channel === 'customer').length,
        member: sales.filter((doc) => doc.channel === 'member').length,
      },
    },
    topEntries,
    limitedStock,
    giveAways: {
      byReason: given.byReason.map((row) => ({
        reason: row.reason,
        quantity: row.quantity,
        ...(withMoney ? { valueCents: cents(row.valueCents) } : {}),
      })),
      byCollaborator: given.byCollaborator.map(({ valueCents, ...row }) =>
        withMoney && valueCents !== undefined ? { ...row, valueCents } : row,
      ),
    },
  };
  if (!withMoney) return metrics;
  const money = tallyMoney(all);
  const byMethod = methodRows((key) => money.paymentsByMethod.has(key) || money.refundsByMethod.has(key)).map(
    ({ key, ...row }) => ({
      ...row,
      amountCents: cents((money.paymentsByMethod.get(key) ?? 0) - (money.refundsByMethod.get(key) ?? 0)),
    }),
  );
  return {
    ...metrics,
    income: {
      totalCents: cents(byMethod.reduce((total, row) => total + row.amountCents, 0)),
      byMethod,
      refundsCents: cents(money.refundsCents),
      giveAwayCents: cents(giveAwayValue(sales)),
    },
  };
}

// The report -----------------------------------------------------------------------------------------------------------

/** Whether a box needs counting at the close: it had a float or cash went through it. */
function needsCount(box: {
  readonly floatCents?: number;
  readonly paymentsCents: number;
  readonly refundsCents: number;
}) {
  return box.floatCents !== undefined || box.paymentsCents > 0 || box.refundsCents > 0;
}

/**
 * The event report: sales by entry, money by method, member, station and cash box, give-aways and refunds by reason,
 * units, VAT, and the orders the closing handed over unpaid. Members are named by id here; the Worker puts their
 * names in (`nameMembers`), since names live in D1.
 */
export function eventReport(room: RoomState, now: string): ReportView {
  const all = allOrders(room);
  const sales = all.filter(countsAsSale);
  const entries = [...tallyEntries(sales, true).values()].sort((a, b) =>
    thenByName(b.grossCents - a.grossCents, a.name, b.name),
  );
  const money = tallyMoney(all);

  const byMember = new Map<MemberId, { orders: number; paymentsCents: number }>();
  const memberRow = (id: MemberId) => {
    const row = byMember.get(id) ?? { orders: 0, paymentsCents: 0 };
    byMember.set(id, row);
    return row;
  };
  const byStation = new Map<StationId, { orders: number; units: number; grossCents: number }>();
  const given = tallyGiveAways(room, sales);
  for (const doc of sales) {
    if (doc.placedBy !== undefined) memberRow(doc.placedBy.memberId).orders += 1;
    const stationsOfOrder = new Set<StationId>();
    for (const line of activeLines(doc)) {
      if (line.kind !== 'menuEntry') continue;
      stationsOfOrder.add(line.stationId);
      const row = byStation.get(line.stationId) ?? { orders: 0, units: 0, grossCents: 0 };
      if (line.giveAway === undefined) {
        row.units += line.quantity;
        row.grossCents += line.totalCents;
      }
      byStation.set(line.stationId, row);
    }
    for (const stationId of stationsOfOrder) {
      const row = byStation.get(stationId);
      if (row !== undefined) row.orders += 1;
    }
  }
  for (const doc of all) {
    for (const payment of doc.payments) {
      if (payment.status === 'succeeded' && payment.takenBy !== undefined) {
        memberRow(payment.takenBy.memberId).paymentsCents += payment.amountCents;
      }
    }
  }

  const refunds = new Map<string, { count: number; amountCents: number }>();
  for (const doc of all) {
    for (const refund of doc.refunds) {
      if (refund.status !== 'succeeded') continue;
      const row = refunds.get(refund.reason) ?? { count: 0, amountCents: 0 };
      row.count += 1;
      row.amountCents += refund.amountCents;
      refunds.set(refund.reason, row);
    }
  }

  const vat = new Map<number, { grossCents: number; baseCents: number; vatCents: number }>();
  const unpaidAutoClosed: ReportView['unpaidAutoClosed'] = [];
  for (const doc of sales) {
    const orderMoney = moneyOf(doc);
    for (const row of orderMoney.vat) {
      const total = vat.get(row.vatRate) ?? { grossCents: 0, baseCents: 0, vatCents: 0 };
      total.grossCents += row.grossCents;
      total.baseCents += row.baseCents;
      total.vatCents += row.vatCents;
      vat.set(row.vatRate, total);
    }
    if (doc.autoClosed && orderMoney.balanceCents > 0) {
      unpaidAutoClosed.push({
        orderId: doc.id,
        ...(doc.number === undefined ? {} : { number: doc.number }),
        balanceCents: orderMoney.balanceCents,
      });
    }
  }

  const boxes = cashBoxViews(room).filter((box) => needsCount(box) || box.count !== undefined);
  const stations = room.stations();
  const { sheetUrl } = room.event;
  return {
    eventId: room.eventId,
    generatedAt: now,
    final: room.status === 'closed' && boxes.every((box) => box.count !== undefined || !needsCount(box)),
    unitsSold: entries.reduce((total, row) => total + row.quantity, 0),
    salesByEntry: entries.map((row) => ({
      menuEntryId: row.menuEntryId,
      name: row.name,
      ...(row.priceLabel === undefined ? {} : { priceLabel: row.priceLabel }),
      quantity: row.quantity,
      grossCents: cents(row.grossCents),
      giveAwayQuantity: row.giveAwayQuantity,
    })),
    byMethod: methodRows((key) => money.paymentCountByMethod.has(key) || money.refundsByMethod.has(key)).map(
      ({ key, ...row }) => ({
        ...row,
        count: money.paymentCountByMethod.get(key) ?? 0,
        paymentsCents: cents(money.paymentsByMethod.get(key) ?? 0),
        refundsCents: cents(money.refundsByMethod.get(key) ?? 0),
      }),
    ),
    byMember: [...byMember].map(([memberId, row]) => ({
      memberId,
      name: memberId,
      orders: row.orders,
      paymentsCents: cents(row.paymentsCents),
    })),
    byStation: [...byStation].map(([stationId, row]) => ({
      stationId,
      name: stations.get(stationId)?.name ?? stationId,
      orders: row.orders,
      units: row.units,
      grossCents: cents(row.grossCents),
    })),
    byCashBox: boxes.map((box) => ({
      cashBoxId: box.id,
      label: box.label,
      expectedCents: box.expectedCents,
      ...(box.count === undefined
        ? {}
        : { countedCents: box.count.countedCents, differenceCents: box.count.differenceCents }),
    })),
    giveAways: given.byReason.map((row) => ({
      reason: row.reason,
      quantity: row.quantity,
      valueCents: cents(row.valueCents),
    })),
    giveAwaysByCollaborator: given.byCollaborator,
    refunds: REFUND_REASONS.flatMap((reason) => {
      const row = refunds.get(reason);
      return row === undefined ? [] : [{ reason, count: row.count, amountCents: cents(row.amountCents) }];
    }),
    vat: [...vat]
      .sort(([a], [b]) => a - b)
      .map(([rate, row]) => ({
        vatRate: vatRate(rate),
        grossCents: cents(row.grossCents),
        baseCents: cents(row.baseCents),
        vatCents: cents(row.vatCents),
      })),
    unpaidAutoClosed,
    ...(sheetUrl === undefined ? {} : { sheetUrl }),
  };
}

// Detail rows (W3's CSV, the sheet's detail tabs, the archive) ----------------------------------------------------------

/** Shares a refund of lines over its lines, in proportion to their totals; the cents left over go to the last line. */
function refundedByLine(doc: OrderDoc): Map<string, number> {
  const result = new Map<string, number>();
  for (const refund of doc.refunds) {
    if (refund.status !== 'succeeded' || refund.lineIds.length === 0) continue;
    const lines = doc.lines.filter((line) => refund.lineIds.includes(line.id));
    const total = lines.reduce((sum, line) => sum + line.totalCents, 0);
    let left: number = refund.amountCents;
    for (const [index, line] of lines.entries()) {
      const share =
        index === lines.length - 1 || total === 0 ? left : Math.floor((refund.amountCents * line.totalCents) / total);
      add(result, line.id, share);
      left -= share;
    }
  }
  return result;
}

/** A give-away's collaborator for the detail rows: their name now, or as it was given if they've left the list. */
function collaboratorOf(room: RoomState, giveAway: NonNullable<Line['giveAway']>) {
  const { collaboratorId } = giveAway;
  if (collaboratorId === undefined) return {};
  const name = room.collaborator(collaboratorId)?.name ?? giveAway.collaboratorName;
  return { collaboratorId, ...(name === undefined ? {} : { collaboratorName: name }) };
}

function lineRow(doc: OrderDoc, line: Line, room: RoomState, refunded: ReadonlyMap<string, number>): ReportLine {
  const paid = doc.payments.filter((payment) => payment.status === 'succeeded');
  const methods = [...new Set(paid.map((payment) => payment.method))];
  const phoneProviders = [
    ...new Set(paid.flatMap((payment) => (payment.method === 'customerPhone' ? [payment.provider ?? 'stripe'] : []))),
  ];
  const base = {
    orderId: doc.id,
    ...(doc.number === undefined ? {} : { orderNumber: doc.number }),
    channel: doc.channel,
    orderStatus: doc.status,
    placedAt: doc.placedAt ?? doc.createdAt,
    ...(doc.handedOverAt === undefined ? {} : { handedOverAt: doc.handedOverAt }),
    autoClosed: doc.autoClosed,
    lineId: line.id,
    kind: line.kind,
    quantity: line.quantity,
    unitPriceCents: line.unitPriceCents,
    totalCents: line.totalCents,
    vatRate: line.vatRate,
    ...(line.kind === 'menuEntry' && line.priceLabel !== undefined ? { priceLabel: line.priceLabel } : {}),
    ...(line.giveAway === undefined
      ? {}
      : {
          giveAway: {
            reason: line.giveAway.reason,
            ...(line.giveAway.note === undefined ? {} : { note: line.giveAway.note }),
            ...collaboratorOf(room, line.giveAway),
            ...(line.giveAway.recipientMemberId === undefined
              ? {}
              : { recipientMemberId: line.giveAway.recipientMemberId }),
            memberId: line.giveAway.memberId,
          },
        }),
    ...(line.removed === undefined ? {} : { removed: { reason: line.removed.reason } }),
    refundedCents: cents(refunded.get(line.id) ?? 0),
    ...(doc.placedBy === undefined ? {} : { placedByMemberId: doc.placedBy.memberId }),
    paymentMethods: methods,
    ...(phoneProviders.length === 0 ? {} : { phoneProviders }),
  };
  if (line.kind === 'customAmount') return { ...base, name: line.description, options: [] };
  const station = room.stations().get(line.stationId);
  return {
    ...base,
    name: line.productName,
    ...(line.variantName === undefined ? {} : { variant: line.variantName }),
    options: line.options.map((option) => option.name),
    stationId: line.stationId,
    ...(station === undefined ? {} : { stationName: station.name }),
  };
}

/** Every line of every order that was placed (cancelled ones too, marked by their status), and every refund. */
export function reportRows(room: RoomState): { lines: ReportLine[]; refunds: ReportRefund[] } {
  const docs = allOrders(room)
    .filter((doc) => doc.status !== 'awaitingPayment' && doc.status !== 'expired')
    .sort((a, b) => (a.placedAt ?? a.createdAt).localeCompare(b.placedAt ?? b.createdAt));
  const lines = docs.flatMap((doc) => {
    const refunded = refundedByLine(doc);
    return doc.lines.map((line) => lineRow(doc, line, room, refunded));
  });
  const refunds = allOrders(room)
    .flatMap((doc) =>
      doc.refunds.map((refund): ReportRefund => ({
        refundId: refund.id,
        orderId: doc.id,
        ...(doc.number === undefined ? {} : { orderNumber: doc.number }),
        paymentId: refund.paymentId,
        method: refund.method,
        route: refund.route,
        amountCents: refund.amountCents,
        status: refund.status,
        reason: refund.reason,
        ...(refund.note === undefined ? {} : { note: refund.note }),
        ...(refund.memberId === undefined ? {} : { memberId: refund.memberId }),
        ...(refund.approverId === undefined ? {} : { approverId: refund.approverId }),
        createdAt: refund.createdAt,
      })),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { lines, refunds };
}
