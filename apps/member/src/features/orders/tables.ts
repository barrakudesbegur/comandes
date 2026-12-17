import {
  cents,
  foldForSearch,
  ZERO_CENTS,
  type Cents,
  type OrderQueryPart,
  type TableId,
  type Timestamp,
} from '@comandes/domain';

import type { Order } from '@/api';

import { tableOf } from './arrange.ts';
import { orderNow } from './find.ts';
import { isClosed } from './model.ts';

/**
 * A table on the map, and what's at it (docs/plan-order-finder.md › Tables): for the map's colour and the table's
 * sheet. Free of React Native so it's unit tested (test/orders-arrange.test.ts).
 *
 * The map shows one state per table, the one a member acts on first:
 * - `ready`: something is ready and nobody carries it (to bring, or to be collected);
 * - `held`: an order there waits to be collected before it's prepared (ADR 0018);
 * - `preparing`: something is still being prepared;
 * - `taken`: everything ready is on its way with a member;
 * - `done`: it had orders tonight, all handed over or cancelled;
 * - `idle`: nothing yet.
 * Money still owed is a mark of its own («€»), whatever the state.
 */
export type TableStage = 'idle' | 'held' | 'preparing' | 'ready' | 'taken' | 'done';

export interface TableSummary {
  readonly tableId: TableId;
  /** Being prepared or brought (and handed-over ones still owing), newest first. */
  readonly now: readonly Order[];
  /** Handed over and settled, or cancelled, newest first. */
  readonly earlier: readonly Order[];
  /** Still to charge, across its orders. */
  readonly owedCents: Cents;
  readonly stage: TableStage;
  /** When its last order was placed. */
  readonly lastPlacedAt?: Timestamp;
}

const RANK: Readonly<Record<TableStage, number>> = { ready: 0, held: 1, preparing: 2, taken: 3, done: 4, idle: 5 };

function stageOf(order: Order): TableStage {
  if (isClosed(order)) return 'done';
  const now = orderNow(order).kind;
  return now === 'ready' || now === 'held' || now === 'preparing' || now === 'taken' ? now : 'done';
}

function placedAt(order: Order): Timestamp {
  return order.placedAt ?? order.createdAt;
}

export function emptyTable(tableId: TableId): TableSummary {
  return { tableId, now: [], earlier: [], owedCents: ZERO_CENTS, stage: 'idle' };
}

/** Every table with orders, by id. A table with none isn't in it: it's `emptyTable`. */
export function tableSummaries(orders: readonly Order[]): ReadonlyMap<TableId, TableSummary> {
  const byTable = new Map<TableId, Order[]>();
  for (const order of orders) {
    const table = tableOf(order);
    if (table === undefined) continue;
    const list = byTable.get(table.tableId);
    if (list === undefined) byTable.set(table.tableId, [order]);
    else list.push(order);
  }
  const summaries = new Map<TableId, TableSummary>();
  for (const [tableId, list] of byTable) {
    const sorted = [...list].sort((a, b) => placedAt(b).localeCompare(placedAt(a)));
    const owing = (order: Order): boolean => order.money.balanceCents > 0 && order.status === 'handedOver';
    const now = sorted.filter((order) => !isClosed(order) || owing(order));
    const earlier = sorted.filter((order) => isClosed(order) && !owing(order));
    let stage: TableStage = 'idle';
    for (const order of sorted) {
      const candidate = stageOf(order);
      if (RANK[candidate] < RANK[stage]) stage = candidate;
    }
    const owed = sorted
      .filter((order) => order.status !== 'cancelled' && order.status !== 'expired')
      .reduce((sum, order) => sum + order.money.balanceCents, 0);
    const last = sorted[0];
    summaries.set(tableId, {
      tableId,
      now,
      earlier,
      owedCents: cents(owed),
      stage,
      ...(last === undefined ? {} : { lastPlacedAt: placedAt(last) }),
    });
  }
  return summaries;
}

/**
 * The table a search names, for a shortcut to its sheet above the results (as Odoo's «Jump» goes to a table): «taula
 * 12», or a lone word that is some table's label («B3», «🌵»). A lone number is an order's first: «23» doesn't offer
 * table 23, or every number typed would.
 */
export function tableForQuery<T extends { readonly id: TableId; readonly label: string }>(
  parts: readonly OrderQueryPart[],
  tables: readonly T[],
): T | undefined {
  if (parts.length !== 1) return undefined;
  const [part] = parts;
  const label = part?.kind === 'table' ? part.label : part?.kind === 'word' ? part.text : undefined;
  if (label === undefined) return undefined;
  return tables.find((table) => foldForSearch(table.label) === label);
}
