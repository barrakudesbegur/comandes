import { z } from 'zod';

import {
  CustomerId,
  DeviceId,
  Handover,
  HandoverPayment,
  Hold,
  MemberId,
  type MemberPushData,
  MenuEntryId,
  OrderId,
  OrderStatus,
  StationId,
} from '@comandes/contract';
import {
  broughtAfterWaiting,
  CANCELLATION_KINDS,
  countedLineName,
  cents,
  type CustomerId as CustomerIdType,
  type DeviceId as DeviceIdType,
  type EventId,
  type MemberId as MemberIdType,
  type StationId as StationIdType,
  type TableId,
} from '@comandes/domain';

import type { LogEntry } from '../../room/types.ts';
import { readStockAudit } from './stock.ts';
import { customerTexts, type Destination, memberTexts, type PushText } from './texts.ts';

/**
 * Which pushes a log entry makes (domain.md › Notifications), without any I/O so it's tested on its own. The entries
 * are W2a's: order entries carry the whole order for members (`order.upserted`) and for its customer, and stock
 * changes carry `stockAudit` (./stock.ts).
 *
 * Members (APNs and FCM, straight: ADR 0016; `MemberPushData`), every push a visible notice:
 * - `order.placed` → the devices of the stations still preparing it (the bar view), but not the one that placed it.
 *   That leaves out stations that prepare nothing, and an order on the spot that was handed over at once;
 * - `order.ready`, for a delivery → the members assigned to its table, or everyone on the floor when nobody is;
 *   on the spot → the member who placed it, who is waiting at the bar (it's handed over by itself);
 * - `order.ticket_ready` that leaves a delivery still placed (a part ready while the rest is prepared, ADR 0010) → the
 *   same members as `order.ready`, with the delivery to bring, named by its lines' line names (ADR 0011);
 * - `order.handover_changed`, a pickup a member brings instead (ADR 0014) → the same members, but the one who
 *   switched it, while something of it is ready and nobody carries it: «La 23 va a la taula B3». With nothing ready,
 *   the usual ready pushes follow, now for a delivery;
 * - an order on hold (ADR 0018), as it's placed (`order.placed`), held by a member (`order.held`) or still waiting with
 *   nobody going (`order.hold_reminded`) → the members who'd bring it, told what to collect; never its stations. A
 *   pickup with no location tells nobody: its customer comes to the bar. `order.released` → its stations, as a new one;
 * - stock down to 5, or sold out → the event's managers.
 * Each carries a collapse id, `order:<id>` or `stock:<menu entry id>`: on a phone, a later notice about the same
 * order (or dish) replaces the earlier one («Part de la 12 llesta», then «Comanda 12 llesta»).
 * No silent pushes: `order.taken` once sent one so the app would clear its «ready» notice, but iPhone builds can't
 * receive background pushes (`enableBackgroundRemoteNotifications: false`) and the app never acted on it. The app
 * clears a stale notice itself once the order is taken or handed over (docs/plan-expo-cloud.md).
 * Customers (Web Push, the customer app's service worker): ready (the whole order, or a part while the rest is
 * prepared), brought to them instead of collected («Te la portem a la taula B3»), on its way («De camí»), cancelled
 * or rejected, put on hold by a member («Passem a cobrar-te»).
 * Once one of a customer's orders closes, their subscriptions go if no order of theirs is still open.
 */

export type MemberTarget =
  | { readonly kind: 'stations'; readonly stationIds: readonly StationIdType[]; readonly exceptDeviceId?: DeviceIdType }
  | { readonly kind: 'members'; readonly memberIds: readonly MemberIdType[]; readonly exceptMemberId?: MemberIdType }
  | { readonly kind: 'floor'; readonly exceptMemberId?: MemberIdType }
  | { readonly kind: 'managers' };

export interface WebPushPayload {
  readonly title: string;
  readonly body: string;
  readonly url: string;
  readonly tag?: string;
}

export type PushJob =
  | {
      readonly kind: 'member';
      readonly target: MemberTarget;
      readonly data: MemberPushData;
      readonly text: PushText;
      /** A later push with the same id replaces this one on the phone (`apns-collapse-id`, FCM's `tag`). */
      readonly collapseId: string;
    }
  | { readonly kind: 'customer'; readonly customerId: CustomerIdType; readonly payload: WebPushPayload }
  | { readonly kind: 'customerOrderClosed'; readonly customerId: CustomerIdType };

export interface PlanContext {
  readonly eventId: EventId;
  readonly slug: string;
  /** The members assigned to a table. */
  readonly assignedTo: (tableId: TableId) => readonly MemberIdType[];
}

const PushOrder = z.object({
  id: OrderId,
  number: z.int().min(1).optional(),
  status: OrderStatus,
  customerId: CustomerId.optional(),
  handover: Handover,
  tickets: z.array(z.object({ stationId: StationId, status: z.enum(['preparing', 'ready']).optional() })).default([]),
  placedBy: z.object({ memberId: MemberId, deviceId: DeviceId }).optional(),
  taken: z.object({ memberId: MemberId, at: z.string().optional() }).optional(),
  cancellation: z.object({ kind: z.enum(CANCELLATION_KINDS), reason: z.string().optional() }).optional(),
  hold: Hold.optional(),
  handoverPayment: HandoverPayment.optional(),
  money: z.object({ balanceCents: z.int().min(0) }).optional(),
  /** Only what a part-ready push names (ADR 0011): custom amounts have no line name, and are never prepared. */
  lines: z
    .array(
      z.object({
        quantity: z.int().min(1),
        lineName: z.object({ one: z.string(), other: z.string() }).optional(),
        readyAt: z.string().optional(),
        handedOver: z.object({ at: z.string() }).optional(),
        taken: z.object({ memberId: MemberId }).optional(),
        removed: z.unknown().optional(),
      }),
    )
    .default([]),
});
type PushOrder = z.output<typeof PushOrder>;

/**
 * What a part that just got ready is called: its lines marked ready by this entry (in the same command, so at its
 * time), as «2 Estrelles, Bikini de pernil». Empty when nothing is named.
 */
function readyPart(order: PushOrder, at: string): string[] {
  return order.lines.flatMap((line) =>
    line.readyAt === at && line.removed === undefined && line.lineName !== undefined
      ? [countedLineName(line.quantity, line.lineName)]
      : [],
  );
}

const MembersOrderMessage = z.object({ type: z.literal('order.upserted'), order: PushOrder });
const CustomerOrderMessage = z.object({ order: PushOrder });
const EntryMessage = z.object({
  entry: z.object({
    id: MenuEntryId,
    name: z.string(),
    availability: z.object({ kind: z.string(), remaining: z.int().optional() }),
  }),
});

function destinationOf(order: PushOrder): Destination {
  if (order.handover.kind === 'onTheSpot') return { kind: 'onTheSpot' };
  if (order.handover.kind !== 'delivery') return { kind: 'pickup' };
  const { destination } = order.handover;
  return destination.kind === 'table'
    ? { kind: 'table', label: destination.tableLabel }
    : { kind: 'place', place: destination.place };
}

/** A brought pickup's destination, for its texts (ADR 0014). Undefined for any other order. */
function broughtTo(order: PushOrder): Extract<Destination, { kind: 'table' | 'place' }> | undefined {
  if (order.handover.kind !== 'delivery' || order.handover.fromPickup === undefined) return undefined;
  const destination = destinationOf(order);
  return destination.kind === 'table' || destination.kind === 'place' ? destination : undefined;
}

/** Who carries a line, if anyone. */
function carrierOf(line: PushOrder['lines'][number]): MemberIdType[] {
  return line.taken === undefined ? [] : [line.taken.memberId];
}

/** Whether something of the order is ready, not handed over, and carried by nobody: to bring. */
function somethingToTake(order: PushOrder): boolean {
  return order.lines.some(
    (line) =>
      line.removed === undefined &&
      line.readyAt !== undefined &&
      line.handedOver === undefined &&
      line.taken === undefined,
  );
}

function deliveryTarget(order: PushOrder, context: PlanContext, exceptMemberId?: MemberIdType): MemberTarget {
  const except = exceptMemberId === undefined ? {} : { exceptMemberId };
  if (order.handover.kind === 'delivery' && order.handover.destination.kind === 'table') {
    const assigned = context.assignedTo(order.handover.destination.tableId);
    if (assigned.length > 0) return { kind: 'members', memberIds: assigned, ...except };
  }
  return { kind: 'floor', ...except };
}

/** Where the customer of an order is: a delivery's destination, or what a pickup said (ADR 0014). */
function customerSpot(order: PushOrder): Extract<Destination, { kind: 'table' | 'place' }> | undefined {
  if (order.handover.kind === 'onTheSpot') return undefined;
  const { destination } = order.handover;
  if (destination === undefined) return undefined;
  return destination.kind === 'table'
    ? { kind: 'table', label: destination.tableLabel }
    : { kind: 'place', place: destination.place };
}

/** «Cobra la 23 a la taula B3»: to who'd bring it, for an order on hold whose customer is somewhere on the floor. */
function collectJobs(
  order: PushOrder,
  context: PlanContext,
  base: { readonly eventId: EventId; readonly orderId: PushOrder['id'] },
  options: { readonly again: boolean; readonly exceptMemberId?: MemberIdType | undefined },
): PushJob[] {
  const spot = customerSpot(order);
  if (spot === undefined || order.handover.kind === 'onTheSpot') return [];
  const { destination } = order.handover;
  const assigned = destination?.kind === 'table' ? context.assignedTo(destination.tableId) : [];
  const except = options.exceptMemberId === undefined ? {} : { exceptMemberId: options.exceptMemberId };
  // Told again, everyone hears: the members of its table didn't go.
  const target: MemberTarget =
    assigned.length > 0 && !options.again
      ? { kind: 'members', memberIds: assigned, ...except }
      : { kind: 'floor', ...except };
  const balanceCents = cents(order.money?.balanceCents ?? 0);
  return [
    {
      kind: 'member',
      target,
      data: { kind: 'order.collect', ...base },
      text: memberTexts.collect(order.number, spot, balanceCents, order.handoverPayment, options.again),
      collapseId: `order:${order.id}`,
    },
  ];
}

function stationJobs(
  order: PushOrder,
  base: { readonly eventId: EventId; readonly orderId: PushOrder['id'] },
): PushJob[] {
  const preparing = order.tickets.filter((ticket) => ticket.status !== 'ready');
  const stationIds = [...new Set(preparing.map((ticket) => ticket.stationId))];
  if (stationIds.length === 0) return [];
  return [
    {
      kind: 'member',
      target: {
        kind: 'stations',
        stationIds,
        ...(order.placedBy === undefined ? {} : { exceptDeviceId: order.placedBy.deviceId }),
      },
      data: { kind: 'order.placed', ...base },
      text: memberTexts.orderPlaced(order.number, destinationOf(order)),
      collapseId: `order:${order.id}`,
    },
  ];
}

function memberJobs(entry: LogEntry, order: PushOrder, context: PlanContext): PushJob[] {
  const base = { eventId: context.eventId, orderId: order.id };
  const collapseId = `order:${order.id}`;
  switch (entry.type) {
    case 'order.placed':
      return order.hold === undefined ? stationJobs(order, base) : collectJobs(order, context, base, { again: false });
    case 'order.held':
      return collectJobs(order, context, base, { again: false, exceptMemberId: order.hold?.memberId });
    case 'order.hold_reminded':
      return collectJobs(order, context, base, { again: true });
    case 'order.released':
      return stationJobs(order, base);
    case 'order.ready':
      if (order.handover.kind === 'onTheSpot') {
        if (order.placedBy === undefined) return [];
        return [
          {
            kind: 'member',
            target: { kind: 'members', memberIds: [order.placedBy.memberId] },
            data: { kind: 'order.ready', ...base },
            text: memberTexts.onTheSpotReady(),
            collapseId,
          },
        ];
      }
      if (order.handover.kind !== 'delivery') return [];
      return [
        {
          kind: 'member',
          target: deliveryTarget(order, context),
          data: { kind: 'order.ready', ...base },
          text: memberTexts.orderReady(order.number, destinationOf(order)),
          collapseId,
        },
      ];
    case 'order.ticket_ready':
      // A part ready while the rest is prepared. When it made the whole order ready, `order.ready` follows instead.
      if (order.status !== 'placed' || order.handover.kind !== 'delivery') return [];
      return [
        {
          kind: 'member',
          target: deliveryTarget(order, context),
          data: { kind: 'order.ready', ...base },
          text: memberTexts.partReady(order.number, destinationOf(order), readyPart(order, entry.at)),
          collapseId,
        },
      ];
    case 'order.handover_changed': {
      if (order.handover.kind === 'onTheSpot') return [];
      // «Canviar destí» (not a pickup brought, which switches it in the same entry): whoever carries it hears where
      // it goes now, and members bring what's waiting there.
      const brought = order.handover.kind === 'delivery' ? order.handover.fromPickup : undefined;
      const moved = brought?.at !== entry.at;
      const jobs: PushJob[] = [];
      const carriers = [
        ...new Set(order.lines.flatMap((line) => (line.handedOver === undefined ? carrierOf(line) : []))),
      ];
      if (moved && carriers.length > 0) {
        const destination = destinationOf(order);
        jobs.push({
          kind: 'member',
          target: { kind: 'members', memberIds: carriers },
          data: { kind: 'order.ready', ...base },
          text: memberTexts.moved(order.number, destination.kind === 'onTheSpot' ? { kind: 'pickup' } : destination),
          collapseId,
        });
      }
      // On hold, nothing of it is brought (ADR 0018).
      if (order.handover.kind !== 'delivery' || order.hold !== undefined || !somethingToTake(order)) return jobs;
      const destination = broughtTo(order);
      if (moved || destination === undefined) {
        jobs.push({
          kind: 'member',
          target: deliveryTarget(order, context),
          data: { kind: 'order.ready', ...base },
          text: memberTexts.orderReady(order.number, destinationOf(order)),
          collapseId,
        });
        return jobs;
      }
      return [
        {
          kind: 'member',
          target: deliveryTarget(order, context, order.handover.fromPickup?.memberId),
          data: { kind: 'order.ready', ...base },
          text: memberTexts.pickupBrought(order.number, destination, broughtAfterWaiting(order)),
          collapseId,
        },
      ];
    }
    default:
      return [];
  }
}

function customerJobs(entry: LogEntry, order: PushOrder, customerId: CustomerIdType, context: PlanContext): PushJob[] {
  const payload = (text: PushText): WebPushPayload => ({
    ...text,
    url: `/${context.slug}/comanda/${order.id}`,
    tag: order.id,
  });
  const jobs: PushJob[] = [];
  switch (entry.type) {
    case 'order.ready':
      jobs.push({
        kind: 'customer',
        customerId,
        payload: payload(customerTexts.ready(order.number, order.handover.kind !== 'delivery')),
      });
      break;
    case 'order.ticket_ready':
      if (order.status === 'placed' && order.handover.kind !== 'onTheSpot') {
        jobs.push({
          kind: 'customer',
          customerId,
          payload: payload(
            customerTexts.partReady(order.number, order.handover.kind === 'pickup', readyPart(order, entry.at)),
          ),
        });
      }
      break;
    case 'order.handover_changed': {
      const destination = broughtTo(order);
      // Only a pickup brought, as it's switched; a move was the customer's own ask.
      const brought = order.handover.kind === 'delivery' && order.handover.fromPickup?.at === entry.at;
      if (destination !== undefined && brought) {
        jobs.push({
          kind: 'customer',
          customerId,
          payload: payload(customerTexts.brought(order.number, destination, broughtAfterWaiting(order))),
        });
      }
      break;
    }
    case 'order.taken':
      // Taken as it was switched to a delivery (ADR 0014): «Te la portem» said it already, and would be replaced.
      if (order.handover.kind === 'delivery' && order.handover.fromPickup?.at === order.taken?.at) break;
      jobs.push({ kind: 'customer', customerId, payload: payload(customerTexts.taken(order.number)) });
      break;
    // Only one a member held: a rule's hold was said as they ordered.
    case 'order.held':
      jobs.push({
        kind: 'customer',
        customerId,
        payload: payload(customerTexts.held(order.number, customerSpot(order) !== undefined)),
      });
      break;
    case 'order.cancelled':
      jobs.push({
        kind: 'customer',
        customerId,
        payload: payload(
          customerTexts.cancelled(
            order.number,
            order.cancellation?.kind ?? 'cancelled',
            order.cancellation?.reason?.trim() === '' ? undefined : order.cancellation?.reason,
          ),
        ),
      });
      break;
    default:
      break;
  }
  if (order.status === 'handedOver' || order.status === 'cancelled' || order.status === 'expired') {
    jobs.push({ kind: 'customerOrderClosed', customerId });
  }
  return jobs;
}

/** The pushes one log entry makes. */
export function planPushes(entry: LogEntry, context: PlanContext): readonly PushJob[] {
  const jobs: PushJob[] = [];
  const members = MembersOrderMessage.safeParse(entry.members);
  if (members.success) jobs.push(...memberJobs(entry, members.data.order, context));

  const customerMessage =
    entry.customer === undefined ? undefined : CustomerOrderMessage.safeParse(entry.customer.message);
  const customerOrder = customerMessage?.success === true ? customerMessage.data.order : members.data?.order;
  const customerId = entry.customer?.customerId ?? customerOrder?.customerId;
  if (customerOrder !== undefined && customerId !== undefined) {
    jobs.push(...customerJobs(entry, customerOrder, customerId, context));
  }

  if (entry.type === 'menu.entry_updated') {
    const stock = readStockAudit(entry.audit);
    const message = EntryMessage.safeParse(entry.members);
    if (stock !== undefined && message.success) {
      const { entry: menuEntry } = message.data;
      for (const notification of stock.notifications) {
        jobs.push({
          kind: 'member',
          target: { kind: 'managers' },
          data: {
            kind: notification === 'lowStock' ? 'stock.low' : 'stock.soldOut',
            eventId: context.eventId,
            menuEntryId: menuEntry.id,
          },
          text:
            notification === 'lowStock'
              ? memberTexts.stockLow(menuEntry.name, menuEntry.availability.remaining)
              : memberTexts.stockSoldOut(menuEntry.name),
          collapseId: `stock:${menuEntry.id}`,
        });
      }
    }
  }
  return jobs;
}
