import { z } from 'zod';

import {
  CollaboratorId as CollaboratorIdSchema,
  LineId as LineIdSchema,
  MemberId as MemberIdSchema,
  OrderId as OrderIdSchema,
  RejectInput,
  RemoveLineInput,
  StationId as StationIdSchema,
  TableId as TableIdSchema,
  text,
} from '@comandes/contract';
import {
  type Action,
  actionForOrderCommand,
  checkOrderActor,
  GIVE_AWAY_REASONS,
  giveAwayIssue,
  MAX_LINES_PER_ORDER,
  type OrderCommand,
  type OrderId,
} from '@comandes/domain';

import { ApiProblem, fromDomainProblem } from '../../http/problem.ts';
import { type AlarmTask, alarmTasks } from '../../room/alarms.ts';
import { type CommandContext, defineCommand } from '../../room/framework.ts';
import { requireCustomer } from '../../room/handlers/customers.ts';
import { lifecycleHooks } from '../../room/handlers/event.ts';
import type { RoomState } from '../../room/state.ts';
import { emitCashBoxChanged } from '../cash/boxes.ts';
import { movesCash } from '../payments/refunds.ts';
import { applyCommand } from './apply.ts';
import { resolveDestination } from './create.ts';
import { commitOrder } from './emit.ts';
import { decisionContext, findOrder, type OrderDoc, orders, orderView, type RefundDoc, refundView } from './store.ts';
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
export const expire = defineCommand({
  input: z.object({ orderId: OrderIdSchema }),
  access: { callers: [] },
  run(ctx, input) {
    const doc = findOrder(ctx.room, input.orderId);
    if (doc?.status !== 'awaitingPayment') return { expired: false };
    if (doc.expiresAt !== undefined && ms(doc.expiresAt) > ctx.nowMs) return { expired: false };
    runOrderCommand(ctx, doc, { kind: 'expire' }, { action: 'order.expire' });
    return { expired: true };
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
      if (doc.status !== 'awaitingPayment' || doc.expiresAt === undefined) continue;
      const at = ms(doc.expiresAt);
      if (next === undefined || at < next) next = at;
    }
    return next;
  },
  async run(host, nowMs) {
    const due = [...orders(host.room).values()].filter(
      (doc) => doc.status === 'awaitingPayment' && doc.expiresAt !== undefined && ms(doc.expiresAt) <= nowMs,
    );
    for (const doc of due) await host.system('orders.expire', { orderId: doc.id });
  },
};
alarmTasks.orderExpiry = orderExpiry;
