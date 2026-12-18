import type { AnyProcedure } from '@orpc/server';

// W2a: orders, payments, cash (./cash, ./orders, ./payments). W2b: menu, stations, venue, metrics.
import { CASH_PROCEDURES } from './cash/procedures.ts';
import { COLLABORATOR_PROCEDURES } from './collaborators/procedures.ts';
import { MENU_PROCEDURES } from './menu/procedures.ts';
import { REPORT_PROCEDURES } from './metrics/procedures.ts';
import { ORDER_PROCEDURES } from './orders/procedures.ts';
import { PAYMENT_PROCEDURES, SAVED_CARD_PROCEDURES } from './payments/procedures.ts';
import { STATION_PROCEDURES } from './stations/procedures.ts';
import { STOCK_PROCEDURES } from './stock/procedures.ts';
import { VENUE_PROCEDURES } from './venue/procedures.ts';

/**
 * W2's oRPC procedures, by contract group: `{ orders: { create: os.orders.create.handler(...) } }`. They're merged
 * into the platform's router group by group (src/api/router.ts). A procedure usually authorizes nothing itself: it
 * calls `runInRoom(ctx, eventId, '<command>', input, { approvalAction })` or `queryRoom(...)` (src/api/context.ts,
 * src/room/stub.ts), and the room checks the action against its own event status.
 */
export const FEATURE_PROCEDURES: Record<string, Record<string, AnyProcedure>> = {
  // W2a
  orders: ORDER_PROCEDURES,
  payments: PAYMENT_PROCEDURES,
  customers: SAVED_CARD_PROCEDURES,
  cash: CASH_PROCEDURES,
  // W2b
  menu: MENU_PROCEDURES,
  stock: STOCK_PROCEDURES,
  stations: STATION_PROCEDURES,
  venue: VENUE_PROCEDURES,
  reports: REPORT_PROCEDURES,
  collaborators: COLLABORATOR_PROCEDURES,
};
