/**
 * The event log: every change an event's Durable Object makes appends one entry with the next sequence number
 * (`seq`). The member WebSocket, the SSE streams and the webhook outbox are all fed from it, so a client that saw
 * `seq` N has seen everything up to N. Type names are dot-separated, snake_case segments, like the webhook types.
 */
export const EVENT_LOG_ENTRY_TYPES = [
  // The event
  'event.opened',
  'event.closed',
  'event.reopened',
  'event.updated',
  'customer_ordering.paused',
  'customer_ordering.resumed',
  'managers.updated',
  // Menu, stations, venue
  'menu.board_updated',
  'menu.entry_created',
  'menu.entry_updated',
  'menu.entry_removed',
  // A category the menu holds, changed in the catalog (name, order, tone, icon)
  'menu.category_updated',
  'station.created',
  'station.updated',
  'station.removed',
  'venue_map.updated',
  'assignments.updated',
  // Orders
  'order.created',
  'order.placed',
  'order.ticket_ready',
  'order.ticket_unready',
  'order.ready',
  'order.unready',
  'order.taken',
  'order.handover_changed',
  // Collecting before preparing (ADR 0018): a member put it on hold; it was paid, or a member let it through
  'order.held',
  'order.released',
  // A member goes to collect it; nobody had gone, so the floor was told again (members only)
  'order.hold_claimed',
  'order.hold_reminded',
  // How the customer says they'll pay at handover (cash, with which note; card)
  'order.handover_payment_changed',
  'order.lines_handed_over',
  'order.handed_over',
  'order.cancelled',
  'order.expired',
  'order.line_removed',
  'order.line_given_away',
  'order.payment_updated',
  // Money
  'payment.created',
  'payment.updated',
  'refund.created',
  'refund.updated',
  'cash_box.updated',
  'unmatched_payment.created',
  'unmatched_payment.attached',
  // Customers and devices
  'customer.blocked',
  'customer.unblocked',
  'device.enrolled',
  'device.revoked',
  // Stock items (members only: customers see their effect on the menu entries linked to them)
  'stock_item.created',
  'stock_item.updated',
  // Collaborators (members only): added, changed, removed, or what they were given changed
  'collaborator.created',
  'collaborator.updated',
  'collaborator.removed',
] as const;
export type EventLogEntryType = (typeof EVENT_LOG_ENTRY_TYPES)[number];

/**
 * The webhook event types. api.md lists the first seven, which quina's cloud subscribes to; the rest were added and
 * an endpoint only gets the types it asked for.
 * - `order.updated`: any other change to an order a receiver may show: part of it ready, or ready no more, or handed
 *   over while the rest is still to come (ADR 0010); ready undone; a line removed or given away; a pickup brought to
 *   the customer instead (`order.handover_changed`, ADR 0014); put on hold until it's paid, or released to be prepared
 *   (`order.held`, `order.released`, ADR 0018); how they'll pay at handover.
 * - `order.expired`: an order paid now that wasn't paid within 15 minutes.
 * - `event.updated`: the event opened, closed or reopened, or customer ordering was paused or resumed.
 * - `webhook.test`: the admin's «Send test» button.
 */
export const WEBHOOK_EVENT_TYPES = [
  'order.placed',
  'order.ready',
  'order.taken',
  'order.handed_over',
  'order.cancelled',
  'order.payment_updated',
  'menu.entry_updated',
  'order.expired',
  'order.updated',
  'event.updated',
  'webhook.test',
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

export const ORDER_WEBHOOK_EVENT_TYPES = [
  'order.placed',
  'order.ready',
  'order.taken',
  'order.handed_over',
  'order.cancelled',
  'order.payment_updated',
  'order.expired',
  'order.updated',
] as const satisfies readonly WebhookEventType[];
export type OrderWebhookEventType = (typeof ORDER_WEBHOOK_EVENT_TYPES)[number];

/** Who each entry goes out to. */
export interface EntryAudience {
  /** The member WebSocket of the event. */
  readonly members: boolean;
  /** The customer's own stream, for entries about their orders. */
  readonly customer: boolean;
  /** The public stream (event state, menu, ready pickup numbers). Order entries reach it as pickup numbers only. */
  readonly public: boolean;
  /** The webhook it becomes, if any. */
  readonly webhook?: WebhookEventType;
}

const MEMBERS_ONLY: EntryAudience = { members: true, customer: false, public: false };
const EVENT_WIDE: EntryAudience = { members: true, customer: false, public: true, webhook: 'event.updated' };

function forOrder(webhook: WebhookEventType, publicToo = false): EntryAudience {
  return { members: true, customer: true, public: publicToo, webhook };
}

export const ENTRY_AUDIENCES: Readonly<Record<EventLogEntryType, EntryAudience>> = {
  'event.opened': EVENT_WIDE,
  'event.closed': EVENT_WIDE,
  'event.reopened': EVENT_WIDE,
  'event.updated': { members: true, customer: false, public: true },
  'customer_ordering.paused': EVENT_WIDE,
  'customer_ordering.resumed': EVENT_WIDE,
  'managers.updated': MEMBERS_ONLY,
  'menu.board_updated': MEMBERS_ONLY,
  'menu.entry_created': { members: true, customer: false, public: true, webhook: 'menu.entry_updated' },
  'menu.entry_updated': { members: true, customer: false, public: true, webhook: 'menu.entry_updated' },
  'menu.entry_removed': { members: true, customer: false, public: true },
  // Public only while customers see an entry in it (the API decides per entry). No webhook: quina reads the stream.
  'menu.category_updated': { members: true, customer: false, public: true },
  'station.created': MEMBERS_ONLY,
  'station.updated': MEMBERS_ONLY,
  'station.removed': MEMBERS_ONLY,
  'venue_map.updated': { members: true, customer: false, public: true },
  'assignments.updated': MEMBERS_ONLY,
  // An order awaiting payment is invisible to members until it's paid.
  'order.created': { members: false, customer: true, public: false },
  'order.placed': forOrder('order.placed', true),
  // A part of the order ready, or ready no more: the customer sees it coming, and a pickup's number shows on the ready
  // board while a part waits there. When it changes the whole order, `order.ready` or `order.unready` says so instead
  // (the API sends no `order.updated` for it then).
  'order.ticket_ready': forOrder('order.updated', true),
  'order.ticket_unready': forOrder('order.updated', true),
  'order.ready': forOrder('order.ready', true),
  'order.unready': forOrder('order.updated', true),
  'order.taken': forOrder('order.taken'),
  // A pickup a member brings becomes a delivery (ADR 0014). Public: its number leaves the ready board.
  'order.handover_changed': forOrder('order.updated', true),
  // Public: a pickup's number leaves the ready board while it's on hold, and comes back once let through.
  'order.held': forOrder('order.updated', true),
  'order.released': forOrder('order.updated', true),
  'order.hold_claimed': MEMBERS_ONLY,
  'order.hold_reminded': MEMBERS_ONLY,
  'order.handover_payment_changed': forOrder('order.updated'),
  // Some lines handed over, with more still to come (ADR 0010). The last part is `order.handed_over`.
  'order.lines_handed_over': forOrder('order.updated', true),
  'order.handed_over': forOrder('order.handed_over', true),
  'order.cancelled': forOrder('order.cancelled', true),
  'order.expired': forOrder('order.expired'),
  'order.line_removed': forOrder('order.updated', true),
  'order.line_given_away': forOrder('order.updated'),
  'order.payment_updated': forOrder('order.payment_updated'),
  'payment.created': MEMBERS_ONLY,
  'payment.updated': MEMBERS_ONLY,
  'refund.created': MEMBERS_ONLY,
  'refund.updated': MEMBERS_ONLY,
  'cash_box.updated': MEMBERS_ONLY,
  'unmatched_payment.created': MEMBERS_ONLY,
  'unmatched_payment.attached': MEMBERS_ONLY,
  'customer.blocked': MEMBERS_ONLY,
  'customer.unblocked': MEMBERS_ONLY,
  'device.enrolled': MEMBERS_ONLY,
  'device.revoked': MEMBERS_ONLY,
  'stock_item.created': MEMBERS_ONLY,
  'stock_item.updated': MEMBERS_ONLY,
  'collaborator.created': MEMBERS_ONLY,
  'collaborator.updated': MEMBERS_ONLY,
  'collaborator.removed': MEMBERS_ONLY,
};

/** Whether a client that last saw `lastSeq` and now got `seq` missed something, and should fetch a fresh snapshot. */
export function hasGap(lastSeq: number, seq: number): boolean {
  return seq > lastSeq + 1;
}
