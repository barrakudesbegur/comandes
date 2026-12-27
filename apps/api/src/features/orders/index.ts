import type { AnyCommand, AnyQuery } from '../../room/framework.ts';
import * as commands from './commands.ts';
import { create } from './create.ts';
import { dispatch, finishDispatch } from './dispatch.ts';
import * as queries from './queries.ts';

/** W2a's order commands and queries, by room name. Registered in src/features/index.ts. */
export const ORDER_COMMANDS = {
  'orders.create': create,
  'orders.markTicketReady': commands.markTicketReady,
  'orders.undoTicketReady': commands.undoTicketReady,
  'orders.take': commands.take,
  'orders.dispatch': dispatch,
  'orders.finishDispatch': finishDispatch,
  'orders.bring': commands.bring,
  'orders.changeHandover': commands.changeHandover,
  'orders.hold': commands.hold,
  'orders.goCollect': commands.goCollect,
  'orders.release': commands.release,
  'orders.payAtHandover': commands.payAtHandover,
  'orders.setHandoverPayment': commands.setHandoverPayment,
  'orders.remindHold': commands.remindHold,
  'orders.handOver': commands.handOver,
  'orders.cancel': commands.cancel,
  'orders.reject': commands.reject,
  'orders.removeLine': commands.removeLine,
  'orders.giveAwayLine': commands.giveAwayLine,
  'orders.expire': commands.expire,
} satisfies Record<string, AnyCommand>;

export const ORDER_QUERIES = {
  'orders.list': queries.list,
  'orders.get': queries.get,
} satisfies Record<string, AnyQuery>;
