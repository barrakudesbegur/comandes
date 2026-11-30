import {
  cancelOrder,
  createCustomer,
  createOnlinePayment,
  createOrder,
  getEvent,
  getMenu,
  getOrder,
  health,
  listOrders,
  listTables,
  streamCustomerOrders,
  streamEvent,
  updateMenuEntry,
} from './routes/customer-facing.ts';

/**
 * The API contract: every operation, grouped as the typed client exposes them (`client.orders.create(…)`). The API
 * Worker implements it with `implement(contract)` and serves it with oRPC's `OpenAPIHandler` under `/v1`.
 */
export const contract = {
  system: { health },
  events: { get: getEvent },
  menu: { get: getMenu, updateEntry: updateMenuEntry },
  venue: { listTables },
  customers: { create: createCustomer },
  orders: { create: createOrder, list: listOrders, get: getOrder, cancel: cancelOrder },
  payments: { createOnline: createOnlinePayment },
  streams: { event: streamEvent, customerOrders: streamCustomerOrders },
};

export type Contract = typeof contract;
