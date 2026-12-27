import {
  ApprovalIssued,
  exampleId,
  OrderId as OrderIdSchema,
  PROBLEMS,
  Problem,
  StationId as StationIdSchema,
  toProblemBody,
} from '@comandes/contract';
import { UNNAMED_MEMBER_ID, parseId, type OrderId } from '@comandes/domain';

import type { Event, Order } from '@/api';
// The fake throws what the real client's errors become, without pulling in the client (it's unit tested).
import { ApiError } from '@/api/errors';
import { optimisticTake } from '@/features/orders/model';

import { DEMO_ARRIVALS, DEMO_PIN, demoEvent, demoMenu, demoOrder, demoOrders, demoRoster } from './fixtures.ts';
import { withHandedOver, withTicketReady, withTicketUnready } from './model.ts';
import type { BarClient } from './types.ts';

/**
 * A pretend API for the bar view's demo (`/dev/bar`) and its tests: the calls the bar makes (`BarClient`), answered
 * from memory with the same rules the server applies (model.ts' transitions), a short delay, and orders arriving on
 * demand. Every answer is a contract-shaped resource, so the app can't tell it from the real thing.
 */
export interface FakeBar {
  readonly client: BarClient;
  readonly orders: () => readonly Order[];
  readonly event: () => Event;
  /** A new order arrives, as the socket would bring it. */
  readonly arrive: () => Order;
  /** Every request the client got, for tests: the operation and the acting member it named. */
  readonly calls: readonly { readonly operation: string; readonly actingMember: string | undefined }[];
}

function problem(code: 'pinIncorrect' | 'pinLocked' | 'invalidTransition', data: Record<string, unknown> = {}) {
  const definition = PROBLEMS[code];
  const body = Problem.parse(toProblemBody({ code, status: definition.status, message: definition.title, data }, {}));
  return new ApiError('problem', definition.title, { status: definition.status, problem: body });
}

export function createFakeBar(options: { readonly now?: () => number; readonly delayMs?: number } = {}): FakeBar {
  const now = options.now ?? Date.now;
  const delay = options.delayMs ?? 250;
  let seq = 100;
  let arrivals = 0;
  let lastNumber = 24;
  const orders = new Map<OrderId, Order>(demoOrders(now()).map((order) => [order.id, order]));
  let event = demoEvent(now());
  const failures = new Map<string, number>();
  const calls: { operation: string; actingMember: string | undefined }[] = [];
  const roster = demoRoster();

  const wait = (): Promise<void> =>
    delay === 0
      ? Promise.resolve()
      : new Promise((resolve) => {
          setTimeout(resolve, delay);
        });

  const record = (operation: string, actingMember: string | undefined): void => {
    calls.push({ operation, actingMember });
  };

  async function change(orderId: OrderId, apply: (order: Order, at: string) => Order): Promise<Order> {
    await wait();
    const current = orders.get(orderId);
    if (current === undefined) throw problem('invalidTransition');
    const at = new Date(now()).toISOString();
    const next = apply(current, at);
    if (next === current) return current;
    seq += 1;
    const saved: Order = { ...next, seq, version: current.version + 1, updatedAt: at };
    orders.set(orderId, saved);
    return saved;
  }

  const menu = demoMenu(now());
  const client: BarClient = {
    menu: {
      setBoard: async ({ body }) => {
        await wait();
        const layout = { version: body.version + 1, rows: body.rows };
        menu.boards = { ...menu.boards, [body.device]: layout };
        return layout;
      },
      updateEntry: async ({ params, body }) => {
        await wait();
        const entry = menu.entries.find((item) => item.id === params.entryId);
        if (entry === undefined) throw problem('invalidTransition');
        entry.sortOrder = body.sortOrder ?? entry.sortOrder;
        return entry;
      },
    },
    orders: {
      markTicketReady: async ({ params }, call) => {
        record('markTicketReady', call?.actingMember);
        const stationId = StationIdSchema.parse(params.stationId);
        return change(OrderIdSchema.parse(params.orderId), (order, at) => withTicketReady(order, stationId, at));
      },
      undoTicketReady: async ({ params }, call) => {
        record('undoTicketReady', call?.actingMember);
        const stationId = StationIdSchema.parse(params.stationId);
        return change(OrderIdSchema.parse(params.orderId), (order) => withTicketUnready(order, stationId));
      },
      dispatch: async ({ params, body }, call) => {
        record('dispatch', call.actingMember);
        if (body?.undo === true) {
          return change(OrderIdSchema.parse(params.orderId), (order) => {
            const { taken: _previous, ...rest } = order;
            return { ...rest, lines: order.lines.map(({ taken: _taken, ...line }) => line) };
          });
        }
        return change(OrderIdSchema.parse(params.orderId), (order, at) =>
          optimisticTake(order, parseId('member', call.actingMember) ?? UNNAMED_MEMBER_ID, at),
        );
      },
      handOver: async ({ params }, call) => {
        record('handOver', call?.actingMember);
        return change(OrderIdSchema.parse(params.orderId), (order, at) => withHandedOver(order, at));
      },
    },
    events: {
      setCustomerOrdering: async ({ body }, call) => {
        record('setCustomerOrdering', call?.actingMember);
        await wait();
        event = { ...event, customerOrdering: { paused: body.paused } };
        return event;
      },
    },
    approvals: {
      create: async ({ body }, call) => {
        record('createApproval', call?.actingMember);
        await wait();
        const failed = failures.get(body.memberId) ?? 0;
        if (failed >= 5) throw problem('pinLocked');
        if (body.pin !== DEMO_PIN) {
          failures.set(body.memberId, failed + 1);
          if (failed + 1 >= 5) throw problem('pinLocked');
          throw problem('pinIncorrect', { attemptsLeft: 5 - (failed + 1) });
        }
        failures.set(body.memberId, 0);
        return ApprovalIssued.parse({
          approval: `apr_${'d'.repeat(32)}`,
          approverId: roster.find((member) => member.id === body.memberId)?.id ?? body.memberId,
          action: body.action,
          expiresAt: new Date(now() + 120_000).toISOString(),
        });
      },
    },
    devices: {
      enrollShared: async () => {
        record('enrollShared', undefined);
        await wait();
        throw new ApiError('problem', 'Not in the demo', { status: 403 });
      },
      revoke: async (_input, call) => {
        record('revokeDevice', call?.actingMember);
        await wait();
        throw new ApiError('problem', 'Not in the demo', { status: 403 });
      },
    },
  };

  return {
    client,
    orders: () => [...orders.values()],
    event: () => event,
    arrive: () => {
      const template = DEMO_ARRIVALS[arrivals % DEMO_ARRIVALS.length];
      if (template === undefined) throw new Error('No demo arrivals');
      arrivals += 1;
      const held = new Set([...orders.values()].map((order) => order.number));
      let number = lastNumber;
      for (let tries = 0; tries < 99; tries += 1) {
        number = number >= 99 ? 1 : number + 1;
        if (!held.has(number)) break;
      }
      lastNumber = number;
      seq += 1;
      const order = demoOrder({ ...template, n: 100 + arrivals, number, minutesAgo: 0 }, now(), seq);
      const id: OrderId = exampleId('order', 100 + arrivals);
      orders.set(id, order);
      return order;
    },
    calls,
  };
}
