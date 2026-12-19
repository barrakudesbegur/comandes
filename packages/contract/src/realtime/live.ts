import { z } from 'zod';

import { EVENT_LOG_ENTRY_TYPES } from '@comandes/domain';

import { CollaboratorId, EventId, LineId, MemberId, MenuEntryId, OrderId, Seq, Timestamp } from '../primitives.ts';
import { component } from '../registry.ts';
import { Collaborator } from '../resources/collaborator.ts';
import { Event } from '../resources/event.ts';
import { Identification } from '../resources/member.ts';
import { Category, MenuBoards, Menu, MenuEntry } from '../resources/menu.ts';
import { Order } from '../resources/order.ts';
import { StockItem } from '../resources/stock.ts';

/**
 * The member WebSocket: `GET /events/{eventId}/live?ticket=stk_…&lastEventId=<seq>`. JSON text frames, each a
 * `MemberSocketMessage`:
 * - the first is a `snapshot`, or `resumed` when `lastEventId` let the server catch up from there;
 * - then one delta per change. Members don't see every entry of the event log, so `seq`s aren't contiguous: each
 *   delta's `prevSeq` is the `seq` of the message before it on this socket. If it isn't the last one you got,
 *   reconnect for a fresh snapshot.
 * Keep-alive is plain text: send `ping`, get `pong` (the Durable Object answers it without waking up). Changes go
 * through REST: the socket only carries them out.
 */

export const LiveChange = component(
  'LiveChange',
  z.object({
    type: z.enum(EVENT_LOG_ENTRY_TYPES).meta({ description: 'What happened, e.g. `order.ready`.' }),
    memberId: MemberId.exactOptional().meta({ description: 'Who did it, when a member did.' }),
    identification: Identification.exactOptional(),
    lineIds: z
      .array(LineId)
      .exactOptional()
      .meta({
        description:
          'On order messages: the lines the command touched (ready, ready no more, taken, handed over, removed, ' +
          'given away). Every line, for a new order; none, for a change to its money only.',
      }),
  }),
  { description: 'The event log entry behind a message.' },
);

export const LIVE_RESOURCES = [
  'stations',
  'venueMap',
  'assignments',
  'cashBoxes',
  'unmatchedPayments',
  'managers',
  'devices',
  'customers',
] as const;

const at = Timestamp;
const delta = {
  seq: Seq,
  prevSeq: z.int().min(0).meta({ description: 'The `seq` of the previous message on this socket.' }),
  at,
};

export const MemberSocketMessage = component(
  'MemberSocketMessage',
  z.discriminatedUnion('type', [
    z.object({
      type: z.literal('snapshot'),
      seq: Seq,
      at,
      event: Event,
      menu: Menu,
      orders: z.array(Order).meta({ description: 'The open orders (placed and ready), oldest first.' }),
      stockItems: z.array(StockItem).exactOptional().meta({ description: 'The event’s stock items, by name.' }),
      collaborators: z
        .array(Collaborator)
        .exactOptional()
        .meta({ description: 'The event’s collaborators, by name, with what they were given.' }),
    }),
    z.object({
      type: z.literal('resumed'),
      seq: z.int().min(0).meta({ description: 'The `lastEventId` the client gave: deltas follow from it.' }),
      at,
    }),
    z.object({
      type: z.literal('order.upserted'),
      ...delta,
      order: Order.meta({ description: 'The order as it is now. Drop it from open lists once it’s closed.' }),
      change: LiveChange,
    }),
    z.object({ type: z.literal('menu.board_updated'), ...delta, boards: MenuBoards }),
    z.object({ type: z.literal('menu.entry_updated'), ...delta, entry: MenuEntry }),
    z.object({ type: z.literal('menu.entry_removed'), ...delta, menuEntryId: MenuEntryId }),
    z.object({
      type: z.literal('menu.category_updated'),
      ...delta,
      category: Category.meta({
        description:
          'The category as the menu holds it now (as in `Menu.categories`): its name, order, tone or icon changed. ' +
          'Replace yours by id, and ignore an id you don’t hold.',
      }),
    }),
    z.object({ type: z.literal('event.updated'), ...delta, event: Event }),
    z.object({
      type: z.literal('stock_item.updated'),
      ...delta,
      stockItem: StockItem.meta({ description: 'The stock item as it is now: new, counted by hand, or sold from.' }),
    }),
    z.object({
      type: z.literal('collaborator.updated'),
      ...delta,
      collaborator: Collaborator.meta({
        description: 'The collaborator as it is now: new, changed, or given something (`used` moved).',
      }),
    }),
    z.object({ type: z.literal('collaborator.removed'), ...delta, collaboratorId: CollaboratorId }),
    z.object({
      type: z.literal('changed'),
      ...delta,
      resource: z.enum(LIVE_RESOURCES).meta({ description: 'What to fetch again.' }),
      change: LiveChange,
    }),
  ]),
  {
    description:
      'A message from the member WebSocket. New `type`s may be added within /v1: skip the ones you don’t know, but ' +
      'still follow their `seq` and `prevSeq`.',
  },
);
export type MemberSocketMessage = z.output<typeof MemberSocketMessage>;

/**
 * The `data` of a push to the member app (APNs or FCM, ADR 0016). Open the screen it points to. `order.taken` is no
 * longer sent: the member app still names it, so it stays in the union until the app drops it.
 */
export const MemberPushData = component(
  'MemberPushData',
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.enum(['order.placed', 'order.ready', 'order.collect', 'order.taken']),
      eventId: EventId,
      orderId: OrderId,
    }),
    z.object({ kind: z.enum(['stock.low', 'stock.soldOut']), eventId: EventId, menuEntryId: MenuEntryId }),
    z.object({ kind: z.literal('test') }),
  ]),
  {
    description:
      '`order.placed`: a new order for my station’s bar view. `order.ready`: a ready delivery for my tables (or ' +
      'everyone’s, when nobody has them). `order.collect`: an order on hold to collect before it’s prepared, for the ' +
      'same members (ADR 0018). `order.taken`: no longer sent. `stock.low` and `stock.soldOut`: for the ' +
      'event’s managers. `test`: the test push this device asked for (`POST /me/push-test`): it points nowhere.',
  },
);
export type MemberPushData = z.output<typeof MemberPushData>;

/** The member WebSocket's path under /v1. The Worker upgrades it before oRPC sees the request. */
export const LIVE_SOCKET_PATH = '/events/{eventId}/live';
