import { problemFromDomain, toProblemBody } from '@comandes/contract';
import {
  allocateOrderNumber,
  calculateChange,
  cents,
  collaboratorUsage,
  checkNewPayment,
  createIdFactory,
  createOrder,
  DEFAULT_VAT_RATE,
  isOpenOrder,
  orderMoney,
  priceOrder,
  stationTickets,
  withStockAvailability,
  ZERO_CENTS,
  type Cents,
  type CollaboratorId,
  type CollaboratorKind,
  type DeliveryDestination,
  type DomainProblem,
  type GiveAwayInput,
  type EventId,
  type IdFactory,
  type LineInput,
  type MenuEntryId,
  type Order as DomainOrder,
  type OrderId,
  type PaymentId,
  type StationId,
  type StockItemId,
  sameCollaboratorName,
} from '@comandes/domain';

import type { Collaborator, Menu, Order, StockItem, Tables } from '@/api/types';

import { fakeCashBoxId, fakeDeviceId, fakeEventId, fakeMemberId } from './fake-ids.ts';
import { fakeCollaborators, fakeMenu, fakeStockItems, fakeTablesList } from './fake-menu.ts';

/**
 * The selling fake's event: an in-memory stand-in for the API's EventRoom, built from the contract and the domain's
 * rules (pricing, stock, order creation, money, change), so orders and payments behave as the real API will. It
 * replays a stored answer for an Idempotency-Key, as the API does. fake-api.ts serves it over HTTP to the typed
 * client; the tests build orders with it. Dev only: it never runs against the real API.
 */

type Payment = Order['payments'][number];

export interface FakeReply {
  readonly status: number;
  readonly body: unknown;
}

export class FakeProblem extends Error {
  readonly reply: FakeReply;
  constructor(problem: DomainProblem | { readonly code: string; readonly status: number; readonly data?: object }) {
    const encoded =
      'status' in problem ? { ...problem, message: '', data: problem.data ?? {} } : problemFromDomain(problem);
    super(encoded.code);
    this.reply = { status: encoded.status, body: toProblemBody(encoded) };
  }
}

interface StoredOrder {
  order: DomainOrder;
  payments: Payment[];
  seq: number;
}

const DEFAULT_OPTIONS = {
  now: (): number => Date.now(),
  randomBytes: (length: number): Uint8Array => {
    const bytes = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    return bytes;
  },
};

export class FakeRoom {
  /** The menu as stored; `menu` is what it shows, with what the stock items say (`withStockAvailability`). */
  private storedMenu: Menu = fakeMenu();
  /** The shared counts (the Coca-Cola and Nestea cans), taken from as orders are made. */
  stockItems: StockItem[] = fakeStockItems();
  /** The DJ, the band, the crew: what each was given is counted from the orders, as the API does. */
  private readonly storedCollaborators: Omit<Collaborator, 'used'>[] = fakeCollaborators();
  readonly tables: Tables = fakeTablesList();
  private readonly orders = new Map<OrderId, StoredOrder>();
  private readonly replies = new Map<string, FakeReply>();
  private readonly newId: IdFactory;
  private readonly now: () => number;
  private seq = 100;
  private lastNumber: number | undefined;
  readonly eventId: EventId;

  constructor(
    options: {
      readonly eventId?: EventId;
      readonly now?: () => number;
      readonly randomBytes?: (length: number) => Uint8Array;
    } = {},
  ) {
    this.eventId = options.eventId ?? fakeEventId;
    this.now = options.now ?? DEFAULT_OPTIONS.now;
    this.newId = createIdFactory({ now: this.now, randomBytes: options.randomBytes ?? DEFAULT_OPTIONS.randomBytes });
  }

  private timestamp(): string {
    return new Date(this.now()).toISOString();
  }

  /** Runs `work` once per Idempotency-Key and replays its answer, as the API does. */
  idempotent(key: string | undefined, work: () => FakeReply): FakeReply {
    if (key === undefined) return work();
    const stored = this.replies.get(key);
    if (stored !== undefined) return stored;
    let reply: FakeReply;
    try {
      reply = work();
    } catch (error) {
      if (error instanceof FakeProblem) reply = error.reply;
      else throw error;
    }
    this.replies.set(key, reply);
    return reply;
  }

  private readonly stockItemOf = (id: StockItemId) => this.stockItems.find((item) => item.id === id);

  get menu(): Menu {
    return {
      ...this.storedMenu,
      entries: this.storedMenu.entries.map((entry) => withStockAvailability(entry, this.stockItemOf)),
    };
  }

  saveBoard(device: 'phone' | 'tablet', layout: NonNullable<NonNullable<Menu['boards']>['phone']>): FakeReply {
    this.storedMenu = { ...this.storedMenu, boards: { ...this.storedMenu.boards, [device]: layout } };
    return { status: 200, body: layout };
  }
  moveEntry(id: MenuEntryId, sortOrder: number): FakeReply {
    this.storedMenu = {
      ...this.storedMenu,
      entries: this.storedMenu.entries.map((entry) => (entry.id === id ? { ...entry, sortOrder } : entry)),
    };
    const entry = this.entryOf(id);
    if (entry === undefined) throw new FakeProblem({ code: 'notFound', status: 404 });
    return { status: 200, body: entry };
  }

  private readonly entryOf = (id: MenuEntryId) => this.menu.entries.find((entry) => entry.id === id);

  get collaborators(): Collaborator[] {
    const usage = collaboratorUsage([...this.orders.values()].map((stored) => stored.order));
    return this.storedCollaborators
      .map((collaborator) => ({ ...collaborator, used: usage.get(collaborator.id)?.units ?? 0 }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ca'));
  }

  /** «+ Nou» from the charge sheet: a name and a kind; a name already there is `conflict`, as in the API. */
  createCollaborator(body: { readonly name: string; readonly kind: CollaboratorKind }): FakeReply {
    if (this.storedCollaborators.some((other) => sameCollaboratorName(other.name, body.name))) {
      throw new FakeProblem({ code: 'conflict', status: 409, data: {} });
    }
    const now = this.timestamp();
    const collaborator = {
      id: this.newId('collaborator'),
      name: body.name.trim(),
      kind: body.kind,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    this.storedCollaborators.push(collaborator);
    return { status: 201, body: { ...collaborator, used: 0 } };
  }

  private collaboratorName(id: CollaboratorId | undefined): { collaboratorName?: string } {
    const name = this.storedCollaborators.find((collaborator) => collaborator.id === id)?.name;
    return name === undefined ? {} : { collaboratorName: name };
  }

  view(id: OrderId): Order {
    const stored = this.orders.get(id);
    if (stored === undefined) throw new FakeProblem({ code: 'notFound', status: 404 });
    return toContractOrder(stored);
  }

  createOrder(body: {
    readonly lines: readonly (LineInput & { readonly handOverNow?: boolean })[];
    readonly handover: {
      readonly kind: string;
      readonly destination?: { readonly kind: string; readonly tableId?: string; readonly place?: string };
    };
    readonly customerName?: string;
    readonly expectedTotalCents?: number;
  }): FakeReply {
    const priced = priceOrder(this.entryOf, body.lines, {
      channel: 'member',
      defaultVatRate: DEFAULT_VAT_RATE,
      stockItemOf: this.stockItemOf,
      collaboratorExists: (id) => this.storedCollaborators.some((collaborator) => collaborator.id === id),
      ...(body.expectedTotalCents === undefined ? {} : { expectedTotalCents: cents(body.expectedTotalCents) }),
    });
    if (!priced.ok) throw new FakeProblem(priced.error);
    const now = this.timestamp();
    const handover = this.handover(body.handover);
    const created = createOrder({
      id: this.newId('order'),
      eventId: this.eventId,
      channel: 'member',
      ...(body.customerName === undefined ? {} : { customerName: body.customerName }),
      placedBy: { memberId: fakeMemberId, deviceId: fakeDeviceId },
      handover,
      // A personal phone has no station of its own: on the spot, every station's lines wait (domain › Handover).
      ...(handover.kind === 'onTheSpot' ? { stationsDoneAtOnce: [] } : {}),
      lines: priced.value.lines.map((line, index) => {
        const giveAway = body.lines[index]?.giveAway;
        return {
          ...line,
          id: this.newId('line'),
          ...(body.lines[index]?.handOverNow === true ? { handOverNow: true } : {}),
          ...(giveAway === undefined
            ? {}
            : {
                giveAway: {
                  ...giveAway,
                  ...this.collaboratorName(giveAway.collaboratorId),
                  memberId: fakeMemberId,
                  at: now,
                },
              }),
        };
      }),
      now,
    });
    if (!created.ok) throw new FakeProblem(created.error);
    let order = created.value.order;
    if (created.value.effects.some((effect) => effect.kind === 'assignNumber')) {
      const held = new Set(
        [...this.orders.values()].flatMap((stored) =>
          isOpenOrder(stored.order.status) && stored.order.number !== undefined ? [stored.order.number] : [],
        ),
      );
      const number = allocateOrderNumber(this.lastNumber, held);
      this.lastNumber = number;
      order = { ...order, number };
    }
    for (const change of priced.value.stock) {
      this.storedMenu = {
        ...this.storedMenu,
        entries: this.storedMenu.entries.map((entry) =>
          entry.id === change.menuEntryId ? { ...entry, availability: change.after } : entry,
        ),
      };
    }
    const at = this.timestamp();
    for (const change of priced.value.stockItems) {
      this.stockItems = this.stockItems.map((item) =>
        item.id === change.stockItemId
          ? { ...item, remaining: change.after, version: item.version + 1, updatedAt: at }
          : item,
      );
    }
    this.seq += 1;
    const stored: StoredOrder = { order, payments: [], seq: this.seq };
    this.orders.set(order.id, stored);
    return { status: 201, body: { order: toContractOrder(stored) } };
  }

  private handover(input: Parameters<FakeRoom['createOrder']>[0]['handover']): DomainOrder['handover'] {
    if (input.kind === 'onTheSpot') return { kind: 'onTheSpot' };
    // A pickup may say where the customer will be (ADR 0014), the same way as a delivery.
    if (input.kind === 'pickup') {
      return input.destination === undefined
        ? { kind: 'pickup' }
        : { kind: 'pickup', destination: this.destination(input.destination) };
    }
    return { kind: 'delivery', destination: this.destination(input.destination) };
  }

  private destination(input: Parameters<FakeRoom['createOrder']>[0]['handover']['destination']): DeliveryDestination {
    if (input?.kind === 'table') {
      const table = this.tables.tables.find((candidate) => candidate.id === input.tableId);
      if (table === undefined) throw new FakeProblem({ code: 'unknownTable', status: 422, data: {} });
      return { kind: 'table', tableId: table.id, tableLabel: table.label };
    }
    return { kind: 'place', place: input?.place ?? '' };
  }

  createPayment(
    orderId: OrderId,
    body: {
      readonly method: 'cash' | 'externalTerminal' | 'tapToPay';
      readonly amountCents: number;
      readonly tenderedCents?: number;
    },
  ): FakeReply {
    const stored = this.stored(orderId);
    const money = orderMoney(stored.order, stored.payments, []);
    const checked = checkNewPayment(money.balanceCents, {
      method: body.method,
      amountCents: cents(body.amountCents),
      ...(body.tenderedCents === undefined ? {} : { tenderedCents: cents(body.tenderedCents) }),
    });
    if (!checked.ok) throw new FakeProblem(checked.error);
    const now = this.timestamp();
    const takenBy = { memberId: fakeMemberId, deviceId: fakeDeviceId };
    const base = { id: this.newId('payment'), orderId, amountCents: checked.value.amountCents, createdAt: now };
    let payment: Payment;
    let extra: object = {};
    switch (body.method) {
      case 'cash': {
        const tendered = checked.value.tenderedCents ?? checked.value.amountCents;
        const change = calculateChange(checked.value.amountCents, tendered);
        payment = {
          ...base,
          method: 'cash',
          status: 'succeeded',
          succeededAt: now,
          tenderedCents: tendered,
          changeCents: change?.changeCents ?? ZERO_CENTS,
          cashBoxId: fakeCashBoxId,
          takenBy,
        };
        extra = { change: { changeCents: change?.changeCents ?? ZERO_CENTS, pieces: change?.pieces ?? [] } };
        break;
      }
      case 'externalTerminal':
        payment = { ...base, method: 'externalTerminal', status: 'succeeded', succeededAt: now, takenBy };
        break;
      case 'tapToPay': {
        const intent = `pi_fake${base.id.slice(-12)}`;
        payment = {
          ...base,
          method: 'tapToPay',
          status: 'pending',
          source: 'memberApp',
          stripePaymentIntentId: intent,
          takenBy,
        };
        extra = { terminal: { clientSecret: `${intent}_secret_fake` } };
        break;
      }
    }
    stored.payments.push(payment);
    this.touch(stored);
    return { status: 201, body: { payment, ...extra } };
  }

  /** A pending card payment settling (the webhook, in the real API). */
  settlePayment(orderId: OrderId, paymentId: PaymentId, status: 'succeeded' | 'cancelled' | 'failed'): Order {
    const stored = this.stored(orderId);
    stored.payments = stored.payments.map((payment) =>
      payment.id === paymentId && payment.status === 'pending'
        ? { ...payment, status, ...(status === 'succeeded' ? { succeededAt: this.timestamp() } : {}) }
        : payment,
    );
    this.touch(stored);
    return toContractOrder(stored);
  }

  /** The customer paying the pay QR on their phone. */
  payByLink(orderId: OrderId): Order {
    const stored = this.stored(orderId);
    const money = orderMoney(stored.order, stored.payments, []);
    if (money.balanceCents > 0) {
      const now = this.timestamp();
      stored.payments.push({
        id: this.newId('payment'),
        orderId,
        amountCents: money.balanceCents,
        status: 'succeeded',
        createdAt: now,
        succeededAt: now,
        method: 'customerPhone',
        stripePaymentIntentId: 'pi_fake_customer',
      });
      this.touch(stored);
    }
    return toContractOrder(stored);
  }

  giveAwayLine(orderId: OrderId, lineId: string, body: GiveAwayInput, version: number | undefined): FakeReply {
    const stored = this.stored(orderId);
    if (version !== undefined && version !== stored.order.version) {
      throw new FakeProblem({ code: 'versionConflict', status: 412, data: { currentVersion: stored.order.version } });
    }
    const now = this.timestamp();
    stored.order = {
      ...stored.order,
      lines: stored.order.lines.map((line) =>
        line.id === lineId
          ? {
              ...line,
              giveAway: {
                reason: body.reason,
                ...(body.note === undefined ? {} : { note: body.note }),
                ...(body.collaboratorId === undefined ? {} : { collaboratorId: body.collaboratorId }),
                ...this.collaboratorName(body.collaboratorId),
                ...(body.recipientMemberId === undefined ? {} : { recipientMemberId: body.recipientMemberId }),
                memberId: fakeMemberId,
                at: now,
              },
            }
          : line,
      ),
    };
    this.touch(stored);
    return { status: 200, body: { order: toContractOrder(stored), refunds: [] } };
  }

  /** The bar finishing an on-the-spot order: every ticket ready, and it hands over by itself. */
  finishOnTheSpot(orderId: OrderId): Order {
    const stored = this.stored(orderId);
    if (stored.order.handover.kind !== 'onTheSpot' || stored.order.status !== 'placed') return toContractOrder(stored);
    const now = this.timestamp();
    const by = { memberId: fakeMemberId, deviceId: fakeDeviceId, at: now };
    stored.order = {
      ...stored.order,
      status: 'handedOver',
      lines: stored.order.lines.map((line) =>
        line.kind === 'menuEntry'
          ? { ...line, readyAt: line.readyAt ?? now, handedOver: line.handedOver ?? by }
          : { ...line, handedOver: line.handedOver ?? by },
      ),
      tickets: [],
      readyAt: now,
      handedOverAt: now,
      closedAt: now,
    };
    this.touch(stored);
    return toContractOrder(stored);
  }

  cancelPayment(orderId: OrderId, paymentId: PaymentId): FakeReply {
    return { status: 200, body: this.settlePayment(orderId, paymentId, 'cancelled') };
  }

  private stored(orderId: OrderId): StoredOrder {
    const stored = this.orders.get(orderId);
    if (stored === undefined) throw new FakeProblem({ code: 'notFound', status: 404 });
    return stored;
  }

  private touch(stored: StoredOrder): void {
    this.seq += 1;
    stored.seq = this.seq;
    stored.order = { ...stored.order, version: stored.order.version + 1 };
  }
}

/** The domain's order, its payments and its money, in the contract's shape. */
function toContractOrder(stored: StoredOrder): Order {
  const { order, payments } = stored;
  const money = orderMoney(order, payments, []);
  const tickets = stationTickets(order).map((ticket) => ({ ...ticket, lineIds: [...ticket.lineIds] }));
  return {
    ...order,
    lines: order.lines.map((line) =>
      line.kind === 'menuEntry'
        ? { ...line, options: [...line.options], otherPicks: [...line.otherPicks] }
        : { ...line },
    ),
    tickets,
    paymentState: money.paymentState,
    refunded: money.refunded,
    money: {
      itemsCents: money.itemsCents,
      giveAwayCents: money.giveAwayCents,
      dueCents: money.dueCents,
      paidCents: money.paidCents,
      balanceCents: money.balanceCents,
      refundedCents: money.refundedCents,
      pendingCents: money.pendingCents,
      vat: [...money.vat],
    },
    payments: [...payments],
    refunds: [],
    updatedAt: new Date().toISOString(),
    seq: stored.seq,
  };
}

/** A placed order of one custom-amount line, for tests of what happens to an order. */
export function buildFakeOrder(options: { readonly totalCents: Cents; readonly stationId?: StationId }): Order {
  const room = new FakeRoom({ now: () => Date.UTC(2026, 11, 27, 21, 0, 0) });
  const reply = room.createOrder({
    lines: [{ kind: 'customAmount', description: 'Prova', amountCents: options.totalCents }],
    handover: { kind: 'pickup' },
  });
  const body = reply.body;
  if (typeof body !== 'object' || body === null || !('order' in body)) throw new Error('The fake made no order');
  // createOrder's 201 body is `{ order }`, built by toContractOrder just above.
  return (body as { readonly order: Order }).order;
}
