import type { AnyCommand, AnyQuery } from '../room/framework.ts';
// W2a: orders, payments, cash (./cash, ./orders, ./payments). W2b: menu, stations, venue, metrics, closing.
import { CASH_COMMANDS, CASH_QUERIES } from './cash/index.ts';
import { CLOSE_COMMANDS } from './close/close.ts';
import { COLLABORATOR_COMMANDS, COLLABORATOR_QUERIES } from './collaborators/collaborators.ts';
import { MENU_COMMANDS, MENU_QUERIES } from './menu/entries.ts';
import { FOLLOW_CATALOG_COMMANDS } from './menu/follow-catalog.ts';
import { REPORT_QUERIES } from './metrics/reports.ts';
import { ORDER_COMMANDS, ORDER_QUERIES } from './orders/index.ts';
import { PAYMENT_COMMANDS, PAYMENT_QUERIES } from './payments/index.ts';
import { STATION_COMMANDS, STATION_QUERIES } from './stations/stations.ts';
import { STOCK_COMMANDS, STOCK_QUERIES } from './stock/items.ts';
import { VENUE_COMMANDS, VENUE_QUERIES } from './venue/venue.ts';

/**
 * W2's event features: menu operations and stock, stations, the venue map and assignments, orders and tickets,
 * order numbers, handover, payments, refunds, cash boxes, metrics and closing the event.
 *
 * How to add one (see docs/plan.md › W2 and the worked examples in src/room/handlers/event.ts and menu.ts):
 * 1. A room command or query in `src/features/<area>.ts`, with `defineCommand` / `defineQuery`.
 * 2. Register it below by name (`'orders.create': orders.create`).
 * 3. Its oRPC procedure in `src/features/procedures.ts`, calling `callRoom(ctx, eventId, 'orders.create', input)`.
 * 4. A test in `apps/api/test/`, including its rows written (`reply.rowsWritten`).
 */
export const FEATURE_COMMANDS = {
  // W2a
  ...ORDER_COMMANDS,
  ...PAYMENT_COMMANDS,
  ...CASH_COMMANDS,
  // W2b
  ...MENU_COMMANDS,
  ...FOLLOW_CATALOG_COMMANDS,
  ...STOCK_COMMANDS,
  ...STATION_COMMANDS,
  ...VENUE_COMMANDS,
  ...CLOSE_COMMANDS,
  // Collaborators
  ...COLLABORATOR_COMMANDS,
} satisfies Record<string, AnyCommand>;

export const FEATURE_QUERIES = {
  // W2a
  ...ORDER_QUERIES,
  ...PAYMENT_QUERIES,
  ...CASH_QUERIES,
  // W2b
  ...MENU_QUERIES,
  ...STOCK_QUERIES,
  ...STATION_QUERIES,
  ...VENUE_QUERIES,
  ...REPORT_QUERIES,
  // Collaborators
  ...COLLABORATOR_QUERIES,
} satisfies Record<string, AnyQuery>;
