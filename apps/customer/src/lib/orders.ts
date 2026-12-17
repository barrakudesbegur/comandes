import {
  broughtAfterWaiting,
  type Cents,
  countedLineName,
  isOnHold,
  lineStage,
  linesToBring,
  linesToHandOver,
  orderLineName,
} from '@comandes/domain';

import type { CustomerStreamEvent, Order } from './api/index.ts';
import { clock, eur } from './format.ts';

/**
 * The customer's orders as the stream tells them: a snapshot, then whole orders as they change. Pure, so it's tested
 * on its own. An order's `version` only goes up, so an update older than the one held is a late arrival (a REST
 * answer that crossed a stream message) and is dropped.
 */

export interface OrdersState {
  /** The last `seq` seen: what `Last-Event-ID` would ask from. */
  readonly seq: number;
  readonly byId: Readonly<Record<string, Order>>;
}

export const NO_ORDERS: OrdersState = { seq: 0, byId: {} };

export function upsertOrder(state: OrdersState, order: Order): OrdersState {
  const held = state.byId[order.id];
  if (held !== undefined && held.version > order.version) return state;
  return { seq: Math.max(state.seq, order.seq), byId: { ...state.byId, [order.id]: order } };
}

export function applyCustomerEvent(state: OrdersState, event: CustomerStreamEvent): OrdersState {
  if (event.type === 'snapshot') {
    // The snapshot is the whole truth, but a newer order we already hold (from a REST answer) survives it.
    let next: OrdersState = { seq: event.seq, byId: {} };
    for (const order of event.orders) next = upsertOrder(next, order);
    for (const order of Object.values(state.byId)) {
      if (order.version > (next.byId[order.id]?.version ?? 0)) next = upsertOrder(next, order);
    }
    return next;
  }
  const next = upsertOrder(state, event.order);
  return { ...next, seq: Math.max(next.seq, event.seq) };
}

/** Newest first. */
export function orderList(state: OrdersState): readonly Order[] {
  return Object.values(state.byId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function isOpen(order: Pick<Order, 'status'>): boolean {
  return order.status === 'awaitingPayment' || order.status === 'placed' || order.status === 'ready';
}

/** What open orders paid at handover still owe: with a new one, whether it waits for its money (`startsOnHold`). */
export function openUnpaidBalances(orders: readonly Order[]): Cents[] {
  return orders
    .filter((order) => isOpen(order) && order.paymentChoice === 'atHandover' && order.money.balanceCents > 0)
    .map((order) => order.money.balanceCents);
}

// What the order page shows --------------------------------------------------------------------------------------

export type Tone = 'neutral' | 'ok' | 'info' | 'warn' | 'bad';

export interface Step {
  readonly label: string;
  readonly state: 'done' | 'current' | 'todo';
}

export interface OrderView {
  readonly headline: string;
  readonly detail: string;
  /** The big card's colour. */
  readonly tone: Tone;
  readonly steps: readonly Step[];
  /** 0 to 1, for the progress track. */
  readonly progress: number;
  /** Still moving: sound and push make sense. */
  readonly live: boolean;
  readonly canCancel: boolean;
  readonly payment: { readonly label: string; readonly tone: Tone };
  readonly handoverLine: string;
  /** «Ja tens una part. La resta, de seguida.» while it's handed over in parts; empty otherwise. */
  readonly partNote: string;
  /**
   * A pickup a member brings instead (ADR 0014), while it's open: «Te la portem a la taula B3», or «No t'hem vist: te
   * la portem a la taula B3» when it had waited ready. Empty otherwise.
   */
  readonly broughtNote: string;
  /** Whether each line shows where it is (some parts are further on than others). */
  readonly showLineProgress: boolean;
}

// Parts (ADR 0010): an order can be brought or collected in parts --------------------------------------------------

type OrderLine = Order['lines'][number];

/** Where one line is: still prepared, ready, on its way to the table, already handed over, or taken off the order. */
export type LineProgress = 'preparing' | 'ready' | 'onItsWay' | 'handedOver' | 'removed';

/**
 * Each line on its own (ADR 0012): only what a member actually carries is «De camí». A line that got ready after the
 * member left reads ready, so the bikini isn't promised when only the beer is coming.
 */
export function lineProgress(order: Order, line: OrderLine): LineProgress {
  switch (lineStage(order, line)) {
    case undefined:
      return 'removed';
    case 'handedOver':
      return 'handedOver';
    case 'preparing':
      return 'preparing';
    case 'ready':
      return 'ready';
    case 'taken':
      return 'onItsWay';
  }
}

/** How many lines a member is bringing right now. */
export function onItsWayCount(order: Order): number {
  if (order.handover.kind !== 'delivery') return 0;
  return order.lines.filter((line) => lineStage(order, line) === 'taken').length;
}

/** A line's progress in words, and its colour. Empty for a removed line (it's struck through instead). */
export function lineProgressTag(
  order: Pick<Order, 'handover'>,
  progress: LineProgress,
): { readonly label: string; readonly tone: Tone } | undefined {
  const pickup = order.handover.kind === 'pickup';
  switch (progress) {
    case 'preparing':
      return { label: 'En preparació', tone: 'neutral' };
    case 'ready':
      return pickup ? { label: 'Passa a recollir-ho', tone: 'ok' } : { label: 'Llest', tone: 'ok' };
    case 'onItsWay':
      return { label: 'De camí', tone: 'info' };
    case 'handedOver':
      return pickup ? { label: 'Recollit', tone: 'ok' } : { label: 'Lliurat', tone: 'ok' };
    case 'removed':
      return undefined;
  }
}

/** Some lines are in the customer's hands and others still to come. */
export function inParts(order: Order): boolean {
  if (order.status !== 'placed' && order.status !== 'ready') return false;
  return order.lines.some((line) => line.handedOver !== undefined) && linesToHandOver(order).length > 0;
}

/** A part is ready (or on its way) while the rest is still prepared. */
function partReady(order: Order): boolean {
  return order.status === 'placed' && linesToBring(order).length > 0;
}

/** Everything still to hand over is in a member's hands. */
function allOnItsWay(order: Order): boolean {
  const carried = onItsWayCount(order);
  return carried > 0 && carried === linesToHandOver(order).length;
}

/**
 * Something that says the order's lines aren't all at the same point: handed over in parts, or a part ready while
 * the rest is prepared. Then each line shows where it is.
 */
function linesDiffer(order: Order): boolean {
  if (order.status !== 'placed' && order.status !== 'ready') return false;
  const kinds = new Set(
    order.lines.filter((line) => line.removed === undefined).map((line) => lineProgress(order, line)),
  );
  return kinds.size > 1;
}

/** How many lines are ready to collect or bring: a part ready makes the phone chime, as a whole order does. */
export function readyCount(order: Order): number {
  return order.status === 'placed' || order.status === 'ready' ? linesToBring(order).length : 0;
}

type Destination = Extract<Order['handover'], { kind: 'delivery' }>['destination'];

function whereTo(destination: Destination): string {
  return destination.kind === 'table' ? `a la taula ${destination.tableLabel}` : `a: ${destination.place}`;
}

function where(order: Order): string {
  return order.handover.kind === 'delivery' ? whereTo(order.handover.destination) : 'a la barra';
}

/** «Te la portem a la taula B3», or «No t'hem vist: …» when it waited ready (ADR 0014). Empty unless brought. */
export function broughtNote(order: Order): string {
  if (order.handover.kind !== 'delivery' || order.handover.fromPickup === undefined || !isOpen(order)) return '';
  const to = whereTo(order.handover.destination);
  return broughtAfterWaiting(order) ? `No t'hem vist: te la portem ${to}` : `Te la portem ${to}`;
}

/** Where the order is handed over, for the line under the lines. Empty while the brought note already says it. */
function handoverLine(order: Order): string {
  if (broughtNote(order) !== '') return '';
  if (order.handover.kind === 'delivery') return `Te la portem ${where(order)}`;
  const destination = order.handover.kind === 'pickup' ? order.handover.destination : undefined;
  return destination === undefined
    ? 'La recolliràs a la barra'
    : `La recolliràs a la barra. Si no passes, te la portem ${whereTo(destination)}.`;
}

function paymentTag(order: Order): OrderView['payment'] {
  if (order.refunded) return { label: 'Retornada', tone: 'info' };
  switch (order.paymentState) {
    case 'paid':
      return { label: 'Pagada', tone: 'ok' };
    case 'partlyPaid':
      return { label: 'Pagada en part', tone: 'warn' };
    case 'nothingDue':
      return { label: 'Res a pagar', tone: 'neutral' };
    case 'unpaid':
      return order.status === 'cancelled' || order.status === 'expired'
        ? { label: 'Res a pagar', tone: 'neutral' }
        : { label: 'Per pagar', tone: 'warn' };
  }
}

/**
 * Whether the order waits, or waited, for its money before it's prepared (ADR 0018): on hold, or let through by its
 * payment. Then «Pagada» is a step of its own. One let through unpaid (the bar trusted them) has no such step.
 */
export function paidFirst(order: Pick<Order, 'hold' | 'releasedAt' | 'paymentState'>): boolean {
  if (order.hold !== undefined) return true;
  return order.releasedAt !== undefined && (order.paymentState === 'paid' || order.paymentState === 'nothingDue');
}

function stepLabels(order: Order): readonly string[] {
  const paid = paidFirst(order) ? ['Pagada'] : [];
  return order.handover.kind === 'delivery'
    ? ['Rebuda', ...paid, 'Llesta', 'De camí', 'Lliurada']
    : ['Rebuda', ...paid, 'Llesta', 'Lliurada'];
}

/** Which step the order is on: -1 before it's received (awaiting payment). */
function stepIndex(order: Order, labels: readonly string[]): number {
  // «Pagada» sits between «Rebuda» and «Llesta» when it's a step.
  const paid = paidFirst(order) ? 1 : 0;
  switch (order.status) {
    case 'awaitingPayment':
    case 'cancelled':
    case 'expired':
      return -1;
    case 'placed':
      return isOnHold(order) ? 0 : paid;
    case 'ready':
      return (allOnItsWay(order) ? 2 : 1) + paid;
    case 'handedOver':
      return labels.length - 1;
  }
}

function cancelledDetail(order: Order): string {
  const { cancellation } = order;
  const back = order.money.refundedCents > 0 ? order.money.refundedCents : order.money.paidCents;
  const refund = back > 0 ? ` Et tornem ${eur(back)}.` : ' No has de pagar res.';
  if (cancellation?.by === 'customer') return `L'has cancel·lada tu.${refund}`;
  // The bar's reasons are sentences: «Hem vingut a cobrar-te i no t'hem trobat.» One full stop, not two.
  const said = cancellation?.reason?.trim().replace(/[.!…]+$/u, '');
  const reason = said === undefined || said === '' ? '' : `: ${said}`;
  return `La barra l'ha cancel·lada${reason}.${refund}`;
}

export function orderView(order: Order): OrderView {
  const labels = stepLabels(order);
  const index = stepIndex(order, labels);
  const last = labels.length - 1;
  const number = order.number === undefined ? '' : String(order.number);
  const delivery = order.handover.kind === 'delivery';
  const carried = onItsWayCount(order) > 0;
  let headline: string;
  let detail: string;
  let tone: Tone = 'neutral';

  switch (order.status) {
    // Nothing says it's being paid: they left the bank's page, say. While a payment is on its way, `payingView`
    // (paying.ts) says so instead.
    case 'awaitingPayment':
      headline = 'Falta pagar-la';
      detail =
        order.expiresAt === undefined
          ? "La comanda encara t'espera."
          : `Te la guardem fins a les ${clock(order.expiresAt)}.`;
      tone = 'warn';
      break;
    case 'placed':
      if (isOnHold(order)) {
        // Collected before it's prepared (ADR 0018): what happens next, never why.
        // A member goes to wherever they are, a pickup's spot too (the floor is told so); with none, the bar.
        headline =
          order.handover.kind === 'onTheSpot' || order.handover.destination === undefined
            ? 'Paga-la a la barra'
            : 'Ara passem a cobrar-te';
        detail = 'Quan estigui pagada, la preparem.';
        tone = 'info';
      } else if (partReady(order) && carried) {
        headline = 'Una part de camí';
        detail = `Arriba ara ${where(order)}. La resta, de seguida.`;
        tone = 'info';
      } else if (partReady(order) && delivery) {
        headline = 'Una part llesta';
        detail = 'Ara un membre te la porta. La resta, de seguida.';
        tone = 'ok';
      } else if (partReady(order)) {
        headline = 'Una part llesta';
        detail = `Passa a recollir-la: digues el número ${number}. La resta, de seguida.`;
        tone = 'ok';
      } else {
        // Collected first and paid: the step it's on (ADR 0018).
        headline = paidFirst(order) ? 'Pagada' : 'Rebuda';
        detail = delivery
          ? `La barra ja la prepara. Te la portem ${where(order)}.`
          : `La barra ja la prepara. Et cridarem pel ${number}.`;
      }
      break;
    case 'ready':
      if (allOnItsWay(order)) {
        headline = 'De camí';
        detail = `Arriba ara ${where(order)}.`;
        tone = 'info';
      } else if (carried) {
        // Some of it left with a member; the rest got ready after: it comes next.
        headline = 'Una part de camí';
        detail = `Arriba ara ${where(order)}. La resta, de seguida.`;
        tone = 'info';
      } else if (delivery) {
        headline = 'Llesta';
        detail = 'Ara un membre te la porta.';
        tone = 'ok';
      } else {
        headline = 'Llesta, passa a recollir-la';
        detail = `A la barra, digues el número ${number}.`;
        tone = 'ok';
      }
      break;
    case 'handedOver':
      headline = 'Lliurada';
      detail = 'Bon profit!';
      break;
    case 'cancelled':
      headline = 'Cancel·lada';
      detail = cancelledDetail(order);
      tone = 'bad';
      break;
    case 'expired':
      headline = 'Caducada';
      detail = "No s'ha pagat a temps i no t'hem cobrat res.";
      tone = 'bad';
      break;
  }

  const open = isOpen(order);
  if (
    open &&
    order.status !== 'awaitingPayment' &&
    !isOnHold(order) &&
    order.paymentChoice === 'atHandover' &&
    order.money.balanceCents > 0
  ) {
    detail += ` La pagues en rebre-la: ${eur(order.money.balanceCents)}.`;
  }

  const steps = labels.map((label, i): Step => {
    const done = i < index || (i === index && i === last);
    return { label, state: done ? 'done' : i === index ? 'current' : 'todo' };
  });

  return {
    headline,
    detail,
    tone,
    steps,
    progress: index <= 0 ? 0 : index / last,
    live: open,
    // Once part of it is in your hands, only the bar can call the rest off.
    canCancel:
      (order.status === 'placed' || order.status === 'awaitingPayment') &&
      !order.lines.some((line) => line.handedOver !== undefined),
    payment: paymentTag(order),
    handoverLine: handoverLine(order),
    partNote: inParts(order) ? 'Ja tens una part. La resta, de seguida.' : '',
    broughtNote: broughtNote(order),
    showLineProgress: linesDiffer(order),
  };
}

/** `2 Cerveses · Patates xips`, for lists: each line's name with its count (ADR 0011). */
export function orderSummary(order: Order): string {
  return order.lines
    .filter((line) => line.removed === undefined)
    .map((line) => countedLineName(line.quantity, orderLineName(line).lineName))
    .join(' · ');
}

/** What a line is called, with its count: «2 Estrelles», «Bikini de pernil», «2 × Patates xips». */
export function lineTitle(line: OrderLine): string {
  return countedLineName(line.quantity, orderLineName(line).lineName);
}

/** `Fanta taronja · Poc gel`: the picks a line's name doesn't say, then its note. Quieter text after the name. */
export function pickExtras(otherPicks: readonly string[], note?: string): string {
  return [...otherPicks, note].filter((part) => part !== undefined && part !== '').join(' · ');
}

/** The same, for an order line. */
export function lineDetail(line: OrderLine): string {
  return line.kind === 'menuEntry' ? pickExtras(orderLineName(line).otherPicks, line.note) : '';
}
