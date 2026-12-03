import type { z } from 'zod';

import type { OrderHistoryEntry } from '@comandes/contract';
import { changedLineIds, ENTRY_AUDIENCES, type EventLogEntryType } from '@comandes/domain';

import type { CommandContext } from '../../room/framework.ts';
import type { NewLogEntry } from '../../room/types.ts';
import { emitCollaboratorUse } from '../collaborators/view.ts';
import { boardPlace, moneyOf, type OrderDoc, orderSummary, orderView, putOrder, readyBoard } from './store.ts';
import { opt } from './util.ts';

/**
 * Committing a change to an order: one row (the whole aggregate), and one log entry per thing that happened, each
 * rendered for its audiences (domain › ENTRY_AUDIENCES):
 * - members: `order.upserted` with the order as it is now and the `change` (bar sounds and pushes key off its type),
 *   with the lines the command touched (`lineIds`);
 * - the order's customer: their stream's event (the webhook names, plus `order.created`), also kept for an order
 *   with no customer, for a pay token's stream of that one order;
 * - the public stream: the ready board, for pickups with a number, when the number moves on it;
 * - webhooks: `{ type, data: { order: OrderSummary, change: { type, lineIds } } }`, `change` being this entry;
 * - the audit log: on the first entry, the action, the target and a minimal before and after.
 * Every entry also goes into the order's own history, with who did it.
 */

type HistoryEntry = z.output<typeof OrderHistoryEntry>;

/** The statuses that change what the order is, as opposed to its money. */
const STATUS_TYPES: ReadonlySet<EventLogEntryType> = new Set([
  'order.placed',
  'order.ready',
  'order.unready',
  'order.handed_over',
  'order.cancelled',
  'order.expired',
]);

/**
 * Entries about part of an order (ADR 0010). When the same change moves the whole order (ready, ready no more, handed
 * over), that entry tells the customer and the webhooks, so these go to members only then.
 */
const PART_TYPES: ReadonlySet<EventLogEntryType> = new Set([
  'order.ticket_ready',
  'order.ticket_unready',
  'order.lines_handed_over',
]);

/**
 * `order.payment_updated` fires when what the order has paid changes: its payment state, what is paid, or whether
 * money went back. A cancellation that moves no money doesn't count (its due amount drops to 0, which `order.cancelled`
 * already says).
 */
export function paymentChanged(before: OrderDoc | undefined, after: OrderDoc): boolean {
  if (before === undefined) return false;
  const was = moneyOf(before);
  const now = moneyOf(after);
  const moneyMoved = was.paidCents !== now.paidCents || was.refunded !== now.refunded;
  const closing = (after.status === 'cancelled' || after.status === 'expired') && before.status !== after.status;
  if (closing) return moneyMoved;
  return moneyMoved || was.paymentState !== now.paymentState;
}

function withPaymentUpdated(
  types: readonly EventLogEntryType[],
  before: OrderDoc | undefined,
  after: OrderDoc,
): EventLogEntryType[] {
  const list = [...types];
  if (list.includes('order.payment_updated') || !paymentChanged(before, after)) return list;
  const at = list.findIndex((type) => STATUS_TYPES.has(type));
  list.splice(at === -1 ? list.length : at, 0, 'order.payment_updated');
  return list;
}

export interface OrderChange {
  readonly before: OrderDoc | undefined;
  /** The order with its new state. Its version, `updatedAt`, `seq` and history are set here. */
  readonly after: OrderDoc;
  /** What happened, in order. `order.payment_updated` is added when the money changed. */
  readonly types: readonly EventLogEntryType[];
  /** The audit action: the permission action, or what the system did (`order.expire`). */
  readonly action: string;
  readonly reason?: string;
}

/** Writes the order and appends its log entries. Returns the stored order. */
export function commitOrder(ctx: CommandContext<unknown>, change: OrderChange): OrderDoc {
  const { before, after } = change;
  const types = withPaymentUpdated(change.types, before, after);
  if (types.length === 0) return before ?? after;
  const first = ctx.nextSeq();
  const { actor } = ctx;
  const who =
    actor.kind === 'member'
      ? {
          memberId: actor.memberId,
          identification: actor.identification,
          ...opt('approverId', actor.approverId),
        }
      : {};
  const history: HistoryEntry[] = types.map((type, index) => ({ seq: first + index, type, at: ctx.now, ...who }));
  const doc: OrderDoc = {
    ...after,
    version: (before?.version ?? 0) + 1,
    updatedAt: ctx.now,
    seq: first + types.length - 1,
    history: [...after.history, ...history],
  };
  putOrder(ctx.room, doc);

  // An order paid now is invisible to members until it's paid; one that expires or is cancelled before stays so.
  const hidden = doc.placedAt === undefined;
  const memberOrder = hidden ? undefined : orderView(doc, 'member');
  // Customer-facing too when it has no customer: a pay token streams this one order (a member's pay QR).
  const customerOrder = orderView(doc, 'customer');
  const summary = orderSummary(doc);
  // The ready board follows where the pickup's number is (some part to collect, or not), once per change.
  const wasOnBoard = boardPlace(before);
  const onBoard = boardPlace(doc);
  const boardIndex = wasOnBoard === onBoard ? -1 : types.findIndex((type) => ENTRY_AUDIENCES[type].public);
  const wholeOrderMoved = types.some((type) => STATUS_TYPES.has(type));
  // The lines whose marks moved (ADR 0012), the same on every entry of the command.
  const lineIds = [...changedLineIds(before, doc)];
  for (const [index, type] of types.entries()) {
    const partOnly = PART_TYPES.has(type) && wholeOrderMoved;
    const audience = partOnly
      ? { ...ENTRY_AUDIENCES[type], customer: false, webhook: undefined }
      : ENTRY_AUDIENCES[type];
    const customerType = type === 'order.created' ? type : audience.webhook;
    const entry: NewLogEntry = {
      type,
      ...(audience.members && memberOrder !== undefined
        ? { members: { type: 'order.upserted', order: memberOrder, change: { ...ctx.change(type), lineIds } } }
        : {}),
      ...(audience.customer && customerType !== undefined
        ? {
            customer: {
              ...opt('customerId', doc.customerId),
              orderId: doc.id,
              message: { type: customerType, order: customerOrder },
            },
          }
        : {}),
      ...(index === boardIndex && doc.number !== undefined
        ? {
            public: {
              type: 'ready_board.updated',
              readyBoard: readyBoard(ctx.room),
              change: { kind: onBoard, number: doc.number },
            },
          }
        : {}),
      ...(audience.webhook === undefined
        ? {}
        : { webhook: { type: audience.webhook, data: { order: summary, change: { type, lineIds } } } }),
      ...(index === 0
        ? {
            audit: {
              action: change.action,
              target: { kind: 'order', id: doc.id },
              ...(before === undefined ? {} : { before: { status: before.status, version: before.version } }),
              after: { status: doc.status, version: doc.version },
              ...opt('reason', change.reason),
            },
          }
        : {}),
    };
    const seq = ctx.emit(entry);
    if (seq !== first + index) {
      throw new Error(`Order ${doc.id}: expected log seq ${String(first + index)}, got ${String(seq)}`);
    }
  }
  // A give-away to a collaborator (or its order cancelled, or the line removed) moves what they were given.
  emitCollaboratorUse(ctx, before, doc);
  return doc;
}
