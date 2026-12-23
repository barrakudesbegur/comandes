import { z } from 'zod';

import {
  ChangeHandoverInput,
  CollaboratorId as CollaboratorIdSchema,
  HandoverPaymentInput,
  LineId as LineIdSchema,
  MemberId as MemberIdSchema,
  OrderId as OrderIdSchema,
  PayAtHandoverInput,
  RejectInput,
  RemoveLineInput,
  StationId as StationIdSchema,
  TableId as TableIdSchema,
  text,
} from '@comandes/contract';
import {
  type Action,
  actionForOrderCommand,
  checkCustomerOrder,
  checkOrderActor,
  GIVE_AWAY_REASONS,
  giveAwayIssue,
  holdReminderAt,
  MAX_LINES_PER_ORDER,
  type OrderCommand,
  type OrderId,
  startsOnHold,
  UNPAID_ORDER_CEILING,
} from '@comandes/domain';

import { ApiProblem, fromDomainProblem } from '../../http/problem.ts';
import { type AlarmTask, alarmTasks } from '../../room/alarms.ts';
import { type CommandContext, defineCommand } from '../../room/framework.ts';
import { requireCustomer } from '../../room/handlers/customers.ts';
import { lifecycleHooks } from '../../room/handlers/event.ts';
import type { RoomState } from '../../room/state.ts';
import { emitCashBoxChanged } from '../cash/boxes.ts';
import { lockedUntil } from '../payments/lock.ts';
import { movesCash } from '../payments/refunds.ts';
import { applyCommand } from './apply.ts';
import { openUnpaidBalances, resolveDestination } from './create.ts';
import { commitOrder } from './emit.ts';
import {
  decisionContext,
  decisionMoney,
  findOrder,
  type OrderDoc,
  orders,
  orderView,
  type RefundDoc,
  refundView,
} from './store.ts';
import { ms, opt } from './util.ts';

/**
 * The order commands of everyday work and their manager variants (domain.md › Order states, Who may do what): station
 * tickets, «M'ho emporto», handover, cancelling and rejecting, removing and giving away a line; and the system's
 * expiry of orders paid now and the closing's leftovers.
 *
 * Who may: the access check runs the domain's `authorize()` with the action the domain says the command counts as
 * for this order right now (`actionForOrderCommand`: cancelling is everyday work while nothing is paid, a manager's
 * once it is). Customers act only on their own orders (`checkOrderActor`, which also sends them to the bar when part
 * was paid there). Writes to an order carry `If-Match`.
 */

const ifMatch = z.int().min(1).exactOptional();
const OrderTarget = z.object({ orderId: OrderIdSchema, ifMatch });

/** The order a command is about. Members never see an order still waiting for its payment. */
export function targetOrder(
  ctx: Pick<CommandContext<unknown>, 'room' | 'caller'>,
  orderId: OrderId,
  version?: number,
): OrderDoc {
  const doc = findOrder(ctx.room, orderId);
  if (doc === undefined || (ctx.caller.kind === 'member' && doc.placedAt === undefined)) {
    throw new ApiProblem('notFound');
  }
  if (version !== undefined && version !== doc.version) {
    throw new ApiProblem('versionConflict', { currentVersion: doc.version });
  }
  return doc;
}

/** The permission action a member's command counts as on this order now (for the access check and the audit). */
function actionOf<I extends { readonly orderId: OrderId }>(command: (input: I) => OrderCommand) {
  return (input: I, room: RoomState): Action => {
    const doc = findOrder(room, input.orderId);
    if (doc === undefined) return 'order.read'; // The command then answers notFound.
    return actionForOrderCommand(doc, command(input), decisionContext(doc)) ?? 'order.read';
  };
}

export interface CommandOutcome {
  readonly doc: OrderDoc;
  readonly refunds: readonly RefundDoc[];
}

/** Applies a domain command to an order and commits it (nothing is written if nothing changed). */
export function runOrderCommand(
  ctx: CommandContext<unknown>,
  doc: OrderDoc,
  command: OrderCommand,
  options: { readonly action?: string; readonly reason?: string; readonly automaticRefunds?: boolean } = {},
): CommandOutcome {
  const applied = applyCommand(ctx, doc, command, {
    ...(options.automaticRefunds === true ? { automaticRefunds: true } : {}),
  });
  if (!applied.changed) return { doc, refunds: [] };
  const action =
    options.action ??
    (ctx.actor.kind === 'member' ? actionForOrderCommand(doc, command, decisionContext(doc)) : undefined) ??
    `order.${command.kind}`;
  const committed = commitOrder(ctx, {
    before: doc,
    after: applied.doc,
    types: applied.types,
    action,
    ...opt('reason', options.reason),
  });
  if (movesCash(applied.refunds)) emitCashBoxChanged(ctx);
  return { doc: committed, refunds: applied.refunds };
}

function memberView(outcome: CommandOutcome) {
  return orderView(outcome.doc, 'member');
}

// Station tickets ----------------------------------------------------------------------------------------------------

/** Some of the order's lines (ADR 0010): part of a ticket ready, or the part a member hands over. */
const LineIds = z.array(LineIdSchema).min(1).max(MAX_LINES_PER_ORDER).exactOptional();

const TicketInput = OrderTarget.extend({ stationId: StationIdSchema, lineIds: LineIds });

/** «Llest»: the ticket, or only `lineIds` of it. From any member's device: the bar's tablet, a phone, the web. */
export const markTicketReady = defineCommand({
  input: TicketInput,
  access: { callers: ['member'], action: 'order.markTicketReady', target: (input) => input.orderId },
  run(ctx, input) {
    const doc = targetOrder(ctx, input.orderId, input.ifMatch);
    return memberView(
      runOrderCommand(ctx, doc, {
        kind: 'markTicketReady',
        stationId: input.stationId,
        ...opt('lineIds', input.lineIds),
      }),
    );
  },
});

export const undoTicketReady = defineCommand({
  input: TicketInput,
  access: { callers: ['member'], action: 'order.undoTicketReady', target: (input) => input.orderId },
  run(ctx, input) {
    const doc = targetOrder(ctx, input.orderId, input.ifMatch);
    return memberView(
      runOrderCommand(ctx, doc, {
        kind: 'undoTicketReady',
        stationId: input.stationId,
        ...opt('lineIds', input.lineIds),
      }),
    );
  },
});

// Taking and handing over --------------------------------------------------------------------------------------------

/** «M'ho emporto»: all or nothing. Taking one somebody else took moves it to you. */
export const take = defineCommand({
  input: z.object({ orderIds: z.array(OrderIdSchema).min(1).max(50) }),
  access: { callers: ['member'], action: 'order.take' },
  run(ctx, input) {
    if (ctx.actor.kind !== 'member') throw new ApiProblem('forbidden');
    const { memberId } = ctx.actor;
    const taken = [...new Set(input.orderIds)].map((orderId) => {
      const doc = targetOrder(ctx, orderId);
      return memberView(runOrderCommand(ctx, doc, { kind: 'take', memberId }));
    });
    return { orders: taken };
  },
});

/**
 * «Portar-la» (ADR 0014): a pickup becomes a delivery, to its own location or to the table or place given; with
 * `take`, the member takes what's ready in the same step. Bringing one already brought changes nothing.
 */
export const bring = defineCommand({
  input: OrderTarget.extend({
    tableId: TableIdSchema.exactOptional(),
    place: text(80).exactOptional(),
    take: z.boolean().exactOptional(),
  }),
  access: { callers: ['member'], action: 'order.bring', target: (input) => input.orderId },
  run(ctx, input) {
    if (ctx.actor.kind !== 'member') throw new ApiProblem('forbidden');
    const doc = targetOrder(ctx, input.orderId, input.ifMatch);
    if (input.tableId !== undefined && input.place !== undefined) {
      throw new ApiProblem('validation', { issues: [{ path: ['place'], message: 'A table or a place, not both.' }] });
    }
    const given =
      input.tableId !== undefined
        ? resolveDestination(ctx.room, { kind: 'table', tableId: input.tableId })
        : input.place === undefined
          ? undefined
          : resolveDestination(ctx.room, { kind: 'place', place: input.place });
    return memberView(
      runOrderCommand(ctx, doc, {
        kind: 'bring',
        memberId: ctx.actor.memberId,
        ...opt('destination', given),
        ...opt('take', input.take),
      }),
    );
  },
});

/** «Recollida», «Lliurat»: `lineIds` (what the member carries), or everything that's ready (ADR 0010). */
export const handOver = defineCommand({
  input: OrderTarget.extend({ lineIds: LineIds }),
  access: { callers: ['member'], action: 'order.handOver', target: (input) => input.orderId },
  run(ctx, input) {
    const doc = targetOrder(ctx, input.orderId, input.ifMatch);
    return memberView(runOrderCommand(ctx, doc, { kind: 'handOver', ...opt('lineIds', input.lineIds) }));
  },
});

/** «Canviar destí»: the customer sat down, changed tables, or will collect it after all. */
export const changeHandover = defineCommand({
  input: OrderTarget.extend({ handover: ChangeHandoverInput.shape.handover }),
  access: { callers: ['member'], action: 'order.changeHandover', target: (input) => input.orderId },
  run(ctx, input) {
    const doc = targetOrder(ctx, input.orderId, input.ifMatch);
    const { handover } = input;
    const destination =
      handover.destination === undefined ? undefined : resolveDestination(ctx.room, handover.destination);
    const next =
      handover.kind === 'pickup'
        ? { kind: 'pickup' as const, ...opt('destination', destination) }
        : { kind: 'delivery' as const, destination: resolveDestination(ctx.room, handover.destination) };
    return memberView(runOrderCommand(ctx, doc, { kind: 'changeHandover', handover: next }));
  },
});

// Collecting before preparing (ADR 0018) -------------------------------------------------------------------------------

/** «Cobrar abans»: out of the stations' queues until it's paid or let through. */
export const hold = defineCommand({
  input: OrderTarget,
  access: { callers: ['member'], action: 'order.hold', target: (input) => input.orderId },
  run(ctx, input) {
    const doc = targetOrder(ctx, input.orderId, input.ifMatch);
    return memberView(runOrderCommand(ctx, doc, { kind: 'hold' }));
  },
});

/** «Hi vaig»: the others see who goes to collect it. */
export const goCollect = defineCommand({
  input: OrderTarget,
  access: { callers: ['member'], action: 'order.goCollect', target: (input) => input.orderId },
  run(ctx, input) {
    if (ctx.actor.kind !== 'member') throw new ApiProblem('forbidden');
    const doc = targetOrder(ctx, input.orderId, input.ifMatch);
    return memberView(runOrderCommand(ctx, doc, { kind: 'goCollect', memberId: ctx.actor.memberId }));
  },
});

/** «Preparar igualment»: the stations get it now, unpaid. */
export const release = defineCommand({
  input: OrderTarget,
  access: { callers: ['member'], action: 'order.release', target: (input) => input.orderId },
  run(ctx, input) {
    const doc = targetOrder(ctx, input.orderId, input.ifMatch);
    return memberView(runOrderCommand(ctx, doc, { kind: 'release' }));
  },
});

// The customer's own ---------------------------------------------------------------------------------------------------

/** The order of the customer asking, with them as who does it. Another customer's is `notFound`. */
function ownOrder(ctx: CommandContext<unknown>, orderId: OrderId): OrderDoc {
  const customer = requireCustomer(ctx);
  const doc = findOrder(ctx.room, orderId);
  if (doc?.customerId !== customer.id) throw new ApiProblem('notFound');
  return doc;
}

/**
 * «Pagar quan me la portin», on an order that was to be paid now: placed, unpaid, with its number, under the same rules
 * as a new one paid at handover (blocked, the ceiling, the event's `payFirst`). Not the pause: the order is already in
 * and holds its stock. Asked twice, or once it was paid meanwhile, it answers with the order as it is.
 */
export const payAtHandover = defineCommand({
  input: z.object({ orderId: OrderIdSchema, handoverPayment: PayAtHandoverInput.shape.handoverPayment }),
  access: { callers: ['customer'] },
  run(ctx, input) {
    const doc = ownOrder(ctx, input.orderId);
    if (doc.status !== 'awaitingPayment') {
      return orderView(runOrderCommand(ctx, doc, { kind: 'payAtHandover', onHold: false }).doc, 'customer');
    }
    const totalCents = decisionMoney(doc).balanceCents;
    const balances = openUnpaidBalances(ctx.room, doc.customerId);
    const allowed = checkCustomerOrder({
      eventStatus: ctx.room.status,
      customerOrderingPaused: false,
      customerBlocked: requireCustomer(ctx).blocked,
      limits: UNPAID_ORDER_CEILING,
      openUnpaidBalances: balances,
      paymentChoice: 'atHandover',
      totalCents,
    });
    if (!allowed.ok) throw fromDomainProblem(allowed.error);
    const outcome = runOrderCommand(
      ctx,
      doc,
      {
        kind: 'payAtHandover',
        onHold: startsOnHold(ctx.room.event.payFirst, { totalCents, openUnpaidBalances: balances }),
        ...opt('handoverPayment', input.handoverPayment),
      },
      { action: 'order.payAtHandover' },
    );
    return orderView(outcome.doc, 'customer');
  },
});

/** How they'll pay at handover, so the member brings change or the terminal. `null` takes it back. */
export const setHandoverPayment = defineCommand({
  input: z.object({ orderId: OrderIdSchema, handoverPayment: HandoverPaymentInput.shape.handoverPayment }),
  access: { callers: ['customer'] },
  run(ctx, input) {
    const doc = ownOrder(ctx, input.orderId);
    if (ctx.room.status !== 'open') throw new ApiProblem('eventNotOpen', { eventStatus: ctx.room.status });
    const outcome = runOrderCommand(
      ctx,
      doc,
      { kind: 'setHandoverPayment', ...opt('handoverPayment', input.handoverPayment ?? undefined) },
      { action: 'order.setHandoverPayment' },
    );
    return orderView(outcome.doc, 'customer');
  },
});

// Cancelling and rejecting -------------------------------------------------------------------------------------------

const CancelInput = OrderTarget.extend({ reason: text(200).exactOptional() });

/**
 * A customer cancels their own order while it awaits payment or is placed (their phone payments are refunded
 * automatically; money taken at the bar sends them to the bar: `cancelNeedsBar`). A member cancels an unpaid order
 * before it's ready; a paid or ready one needs a manager, and is refunded by the original methods.
 */
export const cancel = defineCommand({
  input: CancelInput,
  access: {
    callers: ['member', 'customer'],
    action: actionOf((input) => ({ kind: 'cancel', ...opt('reason', input.reason) })),
    target: (input) => input.orderId,
  },
  run(ctx, input) {
    const command: OrderCommand = { kind: 'cancel', ...opt('reason', input.reason) };
    if (ctx.caller.kind === 'customer') {
      const customer = requireCustomer(ctx);
      const doc = findOrder(ctx.room, input.orderId);
      if (doc?.customerId !== customer.id) throw new ApiProblem('notFound');
      if (input.ifMatch !== undefined && input.ifMatch !== doc.version) {
        throw new ApiProblem('versionConflict', { currentVersion: doc.version });
      }
      if (ctx.room.status !== 'open' && doc.status !== 'awaitingPayment') {
        throw new ApiProblem('eventNotOpen', { eventStatus: ctx.room.status });
      }
      const allowed = checkOrderActor(
        doc,
        command,
        { kind: 'customer', customerId: customer.id },
        decisionContext(doc),
      );
      if (!allowed.ok) {
        const problem = allowed.error.code === 'cancelNeedsBar' ? { ...allowed.error, orderId: doc.id } : allowed.error;
        throw fromDomainProblem(problem);
      }
      const outcome = runOrderCommand(ctx, doc, command, {
        action: 'order.cancelByCustomer',
        automaticRefunds: true,
        ...opt('reason', input.reason),
      });
      return orderView(outcome.doc, 'customer');
    }
    const doc = targetOrder(ctx, input.orderId, input.ifMatch);
    return memberView(runOrderCommand(ctx, doc, command, opt('reason', input.reason)));
  },
});

export const reject = defineCommand({
  input: OrderTarget.extend({ reason: RejectInput.shape.reason }),
  access: {
    callers: ['member'],
    action: actionOf((input) => ({ kind: 'reject', reason: input.reason })),
    target: (input) => input.orderId,
  },
  run(ctx, input) {
    const doc = targetOrder(ctx, input.orderId, input.ifMatch);
    return memberView(runOrderCommand(ctx, doc, { kind: 'reject', reason: input.reason }, { reason: input.reason }));
  },
});

// Lines --------------------------------------------------------------------------------------------------------------

const LineTarget = OrderTarget.extend({ lineId: LineIdSchema });

/**
 * «Treure línia». With `idCheckFailed` (alcohol lines, at handover) any member may, and what was paid for it goes back
 * by the method it was paid with: Stripe through Stripe, cash from this device's box, the external terminal by hand.
 */
export const removeLine = defineCommand({
  input: LineTarget.extend({ reason: RemoveLineInput.shape.reason, note: RemoveLineInput.shape.note }),
  access: {
    callers: ['member'],
    action: actionOf((input) => ({
      kind: 'removeLine',
      lineId: input.lineId,
      reason: input.reason,
      ...opt('note', input.note),
    })),
    target: (input) => input.orderId,
  },
  run(ctx, input) {
    const doc = targetOrder(ctx, input.orderId, input.ifMatch);
    const outcome = runOrderCommand(ctx, doc, {
      kind: 'removeLine',
      lineId: input.lineId,
      reason: input.reason,
      ...opt('note', input.note),
    });
    return { order: memberView(outcome), refunds: outcome.refunds.map(refundView) };
  },
});

/** «Invitar línia»: free, with a reason. A line already paid for needs a manager, and is refunded. */
const GiveAwayLineInput = LineTarget.extend({
  reason: z.enum(GIVE_AWAY_REASONS),
  note: text(200).exactOptional(),
  collaboratorId: CollaboratorIdSchema.exactOptional(),
  recipientMemberId: MemberIdSchema.exactOptional(),
});

/** The order machine's command for a line give-away, with the collaborator's name as it is now. */
function giveAwayCommand(input: z.output<typeof GiveAwayLineInput>, room: RoomState): OrderCommand {
  const name = input.collaboratorId === undefined ? undefined : room.collaborator(input.collaboratorId)?.name;
  return {
    kind: 'giveAwayLine',
    lineId: input.lineId,
    reason: input.reason,
    ...opt('note', input.note),
    ...opt('collaboratorId', input.collaboratorId),
    ...opt('collaboratorName', name),
    ...opt('recipientMemberId', input.recipientMemberId),
  };
}

export const giveAwayLine = defineCommand({
  input: GiveAwayLineInput,
  access: {
    callers: ['member'],
    action: actionOf((input) => ({ kind: 'giveAwayLine', lineId: input.lineId, reason: input.reason })),
    target: (input) => input.orderId,
  },
  run(ctx, input) {
    const doc = targetOrder(ctx, input.orderId, input.ifMatch);
    // One rule for both doors (creating an order, and this): the domain's, with the event's collaborators.
    const issue = giveAwayIssue(input, (id) => ctx.room.collaborator(id) !== undefined);
    if (issue === 'giveAwayCollaboratorUnknown') {
      throw new ApiProblem('validation', { issues: [{ path: ['collaboratorId'], message: 'No such collaborator.' }] });
    }
    const outcome = runOrderCommand(ctx, doc, giveAwayCommand(input, ctx.room));
    return { order: memberView(outcome), refunds: outcome.refunds.map(refundView) };
  },
});

// The system ---------------------------------------------------------------------------------------------------------

/** An order paid now that wasn't paid in 15 minutes: it expires and gives its stock back. Harmless if it's gone. */
/**
 * When an order paid now expires: at its 15 minutes, but never while a card is being charged for it. It'd be charged and
 * given back, for an order that was about to be paid. The lock ends by itself (`lock.ts`), so this always comes.
 */
function expiryOf(doc: OrderDoc): number | undefined {
  if (doc.status !== 'awaitingPayment' || doc.expiresAt === undefined) return undefined;
  return Math.max(ms(doc.expiresAt), lockedUntil(doc.payments) ?? 0);
}

export const expire = defineCommand({
  input: z.object({ orderId: OrderIdSchema }),
  access: { callers: [] },
  run(ctx, input) {
    const doc = findOrder(ctx.room, input.orderId);
    if (doc?.status !== 'awaitingPayment') return { expired: false };
    if ((expiryOf(doc) ?? 0) > ctx.nowMs) return { expired: false };
    runOrderCommand(ctx, doc, { kind: 'expire' }, { action: 'order.expire' });
    return { expired: true };
  },
});

/** An order on hold that nobody has gone to collect: the floor is told again, once (domain › holdReminderAt). */
export const remindHold = defineCommand({
  input: z.object({ orderId: OrderIdSchema }),
  access: { callers: [] },
  run(ctx, input) {
    const doc = findOrder(ctx.room, input.orderId);
    if (doc === undefined) return { reminded: false };
    return { reminded: runOrderCommand(ctx, doc, { kind: 'remindHold' }).doc !== doc };
  },
});

/**
 * Closing the event (domain › planEventClose): every order still placed or ready is closed as handed over with
 * `autoClosed`, and orders paid now still waiting expire. Idempotent, so W2b's close hook may call it too.
 */
export function closeLeftoverOrders(ctx: CommandContext<unknown>): {
  readonly autoClosed: number;
  readonly expired: number;
} {
  let autoClosed = 0;
  let expired = 0;
  for (const doc of [...orders(ctx.room).values()]) {
    if (doc.status === 'placed' || doc.status === 'ready') {
      runOrderCommand(ctx, doc, { kind: 'autoClose' }, { action: 'order.autoClose' });
      autoClosed += 1;
    } else if (doc.status === 'awaitingPayment') {
      runOrderCommand(ctx, doc, { kind: 'expire' }, { action: 'order.expire' });
      expired += 1;
    }
  }
  return { autoClosed, expired };
}

lifecycleHooks.beforeClose.push((ctx) => {
  closeLeftoverOrders(ctx);
});

/** The alarm: expire each order paid now once its 15 minutes are up. Due times come from the orders, not rows. */
const orderExpiry: AlarmTask = {
  name: 'orderExpiry',
  nextAt(host) {
    let next: number | undefined;
    for (const doc of orders(host.room).values()) {
      const at = expiryOf(doc);
      if (at === undefined) continue;
      if (next === undefined || at < next) next = at;
    }
    return next;
  },
  async run(host, nowMs) {
    const due = [...orders(host.room).values()].filter((doc) => (expiryOf(doc) ?? Infinity) <= nowMs);
    for (const doc of due) await host.system('orders.expire', { orderId: doc.id });
  },
};
alarmTasks.orderExpiry = orderExpiry;

/** The alarm: the floor is told again about each order on hold nobody went for. Due times come from the orders. */
const holdReminders: AlarmTask = {
  name: 'holdReminders',
  nextAt(host) {
    if (host.room.status !== 'open') return undefined;
    let next: number | undefined;
    for (const doc of orders(host.room).values()) {
      const due = holdReminderAt(doc);
      if (due === undefined) continue;
      const at = ms(due);
      if (next === undefined || at < next) next = at;
    }
    return next;
  },
  async run(host, nowMs) {
    const due = [...orders(host.room).values()].filter((doc) => {
      const at = holdReminderAt(doc);
      return at !== undefined && ms(at) <= nowMs;
    });
    for (const doc of due) await host.system('orders.remindHold', { orderId: doc.id });
  },
};
alarmTasks.holdReminders = holdReminders;
