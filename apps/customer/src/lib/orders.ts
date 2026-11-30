import type { CustomerStreamEvent, Order } from './api/index.ts';
import { eur } from './format.ts';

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

/** What open orders paid at handover still owe: the input of the unpaid limits (`canPayAtHandover`). */
export function openUnpaidBalances(orders: readonly Order[]): number[] {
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
}

function where(order: Order): string {
  if (order.handover.kind !== 'delivery') return 'a la barra';
  const { destination } = order.handover;
  return destination.kind === 'table' ? `a la taula ${destination.tableLabel}` : `a: ${destination.place}`;
}

function hasAlcohol(order: Order): boolean {
  return order.lines.some((line) => line.alcohol && line.removed === undefined);
}

function paymentTag(order: Order): OrderView['payment'] {
  if (order.status === 'awaitingPayment') return { label: 'Pagant…', tone: 'info' };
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

function stepLabels(order: Order): readonly string[] {
  return order.handover.kind === 'delivery'
    ? ['Rebuda', 'Llesta', 'De camí', 'Lliurada']
    : ['Rebuda', 'Llesta', 'Lliurada'];
}

/** Which step the order is on: -1 before it's received (awaiting payment). */
function stepIndex(order: Order, labels: readonly string[]): number {
  switch (order.status) {
    case 'awaitingPayment':
    case 'cancelled':
    case 'expired':
      return -1;
    case 'placed':
      return 0;
    case 'ready':
      return order.handover.kind === 'delivery' && order.taken !== undefined ? 2 : 1;
    case 'handedOver':
      return labels.length - 1;
  }
}

function cancelledDetail(order: Order): string {
  const { cancellation } = order;
  const back = order.money.refundedCents > 0 ? order.money.refundedCents : order.money.paidCents;
  const refund = back > 0 ? ` Et tornem ${eur(back)}.` : ' No has de pagar res.';
  if (cancellation?.by === 'customer') return `L'has cancel·lada tu.${refund}`;
  const reason = cancellation?.reason === undefined ? '' : `: ${cancellation.reason}`;
  return `La barra l'ha cancel·lada${reason}.${refund}`;
}

export function orderView(order: Order): OrderView {
  const labels = stepLabels(order);
  const index = stepIndex(order, labels);
  const last = labels.length - 1;
  const number = order.number === undefined ? '' : String(order.number);
  const alcohol = hasAlcohol(order);
  const delivery = order.handover.kind === 'delivery';
  let headline: string;
  let detail: string;
  let tone: Tone = 'neutral';

  switch (order.status) {
    case 'awaitingPayment':
      headline = 'Confirmant el pagament…';
      detail = 'Quan el pagament arribi, tindràs el número.';
      tone = 'info';
      break;
    case 'placed':
      headline = 'Rebuda';
      detail = delivery
        ? `La barra ja la prepara. Te la portem ${where(order)}.`
        : `La barra ja la prepara. Et cridarem pel ${number}.`;
      break;
    case 'ready':
      if (delivery && order.taken !== undefined) {
        headline = 'De camí';
        detail = `Arriba ara ${where(order)}.${alcohol ? ' Tingues el DNI a punt.' : ''}`;
        tone = 'info';
      } else if (delivery) {
        headline = 'Llesta';
        detail = 'Ara un membre te la porta.';
        tone = 'ok';
      } else {
        headline = 'Llesta, passa a recollir-la';
        detail = `A la barra, digues el número ${number}.${alcohol ? ' Porta el DNI.' : ''}`;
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
    canCancel: order.status === 'placed' || order.status === 'awaitingPayment',
    payment: paymentTag(order),
    handoverLine: delivery ? `Te la portem ${where(order)}` : 'La recolliràs a la barra',
  };
}

/** `2 × Cervesa · Patates xips`, for lists. */
export function orderSummary(order: Order): string {
  return order.lines
    .filter((line) => line.removed === undefined)
    .map((line) => {
      const name = line.kind === 'menuEntry' ? line.productName : line.description;
      return line.quantity > 1 ? `${String(line.quantity)} × ${name}` : name;
    })
    .join(' · ');
}

export interface PickDetail {
  readonly variantName?: string | undefined;
  readonly options: readonly { readonly name: string }[];
  readonly note?: string | undefined;
}

/** `Gin · Tònica · Poc gel`: the variant, options and note of a pick. */
export function pickDetail(pick: PickDetail): string {
  return [pick.variantName, ...pick.options.map((option) => option.name), pick.note]
    .filter((part) => part !== undefined && part !== '')
    .join(' · ');
}

/** The same, for an order line. */
export function lineDetail(line: Order['lines'][number]): string {
  return line.kind === 'menuEntry' ? pickDetail(line) : '';
}
