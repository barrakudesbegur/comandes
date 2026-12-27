import { z } from 'zod';

/**
 * The parts of the API's responses the load script reads, checked with Zod at the boundary (loose: the contract's
 * full schemas live in packages/contract; these only hold what the script uses, so parsing stays cheap under load).
 */

const Ref = z.looseObject({ entryId: z.string(), variantId: z.string(), priceCents: z.int() });

export const SeedResult = z.looseObject({
  apiClient: z.looseObject({ id: z.string(), publishableKey: z.string(), secretKey: z.string() }),
  events: z.array(
    z.looseObject({
      key: z.string(),
      id: z.string(),
      stationId: z.string(),
      cards: z.looseObject({ normal: Ref, especial: Ref }),
      tables: z.array(z.looseObject({ id: z.string(), label: z.string() })),
    }),
  ),
});
export type SeedResult = z.output<typeof SeedResult>;

export const BearerSession = z.looseObject({ transport: z.literal('bearer'), accessToken: z.string() });
export const Me = z.looseObject({ member: z.looseObject({ id: z.string() }) });
export const SharedDeviceEnrolled = z.looseObject({ session: BearerSession });
export const StreamTicket = z.looseObject({ ticket: z.string() });
export const IssuedCustomer = z.looseObject({ customerId: z.string(), token: z.string() });
export const Station = z.looseObject({ id: z.string() });
export const WebhookEndpoints = z.looseObject({
  items: z.array(
    z.looseObject({ id: z.string(), url: z.string(), eventTypes: z.array(z.string()), enabled: z.boolean() }),
  ),
});

export const MenuEntry = z.looseObject({
  id: z.string(),
  name: z.string(),
  stationId: z.string(),
  customerVisible: z.boolean(),
  alcohol: z.boolean(),
  availability: z.looseObject({ kind: z.string(), remaining: z.int().optional() }),
  variants: z.array(z.looseObject({ id: z.string(), priceCents: z.int() })).min(1),
  optionGroups: z.array(
    z.looseObject({
      min: z.int(),
      options: z.array(z.looseObject({ id: z.string(), priceDeltaCents: z.int(), soldOut: z.boolean() })),
    }),
  ),
});
export type MenuEntry = z.output<typeof MenuEntry>;
export const Menu = z.looseObject({ entries: z.array(MenuEntry) });

export const Order = z.looseObject({
  id: z.string(),
  number: z.int().optional(),
  status: z.enum(['awaitingPayment', 'placed', 'ready', 'handedOver', 'cancelled', 'expired']),
  handover: z.looseObject({ kind: z.enum(['pickup', 'delivery', 'onTheSpot']) }),
  lines: z.array(
    z.looseObject({
      id: z.string(),
      menuEntryId: z.string().optional(),
      handedOver: z.looseObject({ at: z.string() }).optional(),
    }),
  ),
  tickets: z.array(z.looseObject({ stationId: z.string(), status: z.string() })),
  money: z.looseObject({ dueCents: z.int(), paidCents: z.int(), balanceCents: z.int() }),
  seq: z.int(),
  version: z.int(),
});
export type Order = z.output<typeof Order>;

export const OrderCreated = z.looseObject({ order: Order, customer: IssuedCustomer.optional() });
export const Orders = z.looseObject({ orders: z.array(Order) });
export const OrderAndRefunds = z.looseObject({ order: Order });
export const PaymentResult = z.looseObject({ payment: z.looseObject({ id: z.string(), status: z.string() }) });

export const Stats = z.looseObject({
  since: z.string(),
  rowsWritten: z.int(),
  rowsRead: z.int(),
  commands: z.record(z.string(), z.looseObject({ calls: z.int(), rowsWritten: z.int() })),
});
export type Stats = z.output<typeof Stats>;

const StreamOrder = z.looseObject({ id: z.string(), status: Order.shape.status, version: z.int() });

/** A message on any of the three channels: SSE (public, customer) or the member WebSocket. */
export const StreamMessage = z.looseObject({
  type: z.string(),
  seq: z.int(),
  at: z.string(),
  order: StreamOrder.optional(),
  orders: z.array(StreamOrder).optional(),
  change: z.looseObject({ kind: z.string().optional(), number: z.int().optional() }).optional(),
  entry: z.unknown().optional(),
});
export type StreamMessage = z.output<typeof StreamMessage>;
