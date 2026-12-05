import { z } from 'zod';

import { ORDER_WEBHOOK_EVENT_TYPES } from '@comandes/domain';

import { MenuEntryId, Seq, Timestamp, Version } from '../primitives.ts';
import { component } from '../registry.ts';
import { CustomerOrdering, EventStatus } from '../resources/event.ts';
import { Category, MenuEntry } from '../resources/menu.ts';
import { Order } from '../resources/order.ts';

/**
 * SSE streams. Each message's SSE `id` is the event log's `seq`, and its data is one of these, by `type`. Reconnect
 * with `Last-Event-ID` (EventSource does it by itself) to get what you missed; if that's too old, the stream starts
 * with a `snapshot`. The server sends a comment every 20 s to keep the connection open.
 */

export const EventState = component(
  'EventState',
  z.object({ status: EventStatus, customerOrdering: CustomerOrdering }),
  { description: 'Whether the event is open, and whether customer ordering is paused.' },
);

export const ReadyBoard = component(
  'ReadyBoard',
  z.object({
    ready: z.array(z.int().min(1)).meta({ description: 'Pickup numbers ready to collect, oldest first.' }),
    preparing: z.array(z.int().min(1)).meta({ description: 'Pickup numbers still being prepared, oldest first.' }),
  }),
  { description: 'What the ready board shows. Deliveries are never on it.' },
);

const at = Timestamp;

// The public stream -----------------------------------------------------------------------------------------------

export const PublicStreamEvent = component(
  'PublicStreamEvent',
  z.discriminatedUnion('type', [
    z.object({
      type: z.literal('snapshot'),
      seq: Seq,
      at,
      event: EventState,
      readyBoard: ReadyBoard,
      venueMapVersion: Version.meta({
        description:
          'The venue map’s version now (`Tables.version`). If yours is older, fetch `GET /events/{eventId}/tables` ' +
          'again: you may have missed a `venue_map.updated`.',
      }),
    }),
    z.object({ type: z.literal('event.updated'), seq: Seq, at, event: EventState }),
    z.object({
      type: z.literal('menu.entry_updated'),
      seq: Seq,
      at,
      entry: MenuEntry.meta({ description: 'The entry as it is now. Entries hidden from customers are never sent.' }),
    }),
    z.object({ type: z.literal('menu.entry_removed'), seq: Seq, at, menuEntryId: MenuEntryId }),
    z.object({
      type: z.literal('menu.category_updated'),
      seq: Seq,
      at,
      category: Category.meta({
        description:
          'The category as it is now, whenever its name, order, tone or icon changes: replace yours by id; ignore an ' +
          'id you don’t hold.',
      }),
    }),
    z.object({
      type: z.literal('ready_board.updated'),
      seq: Seq,
      at,
      readyBoard: ReadyBoard,
      change: z
        .object({ kind: z.enum(['preparing', 'ready', 'gone']), number: z.int().min(1) })
        .meta({ description: 'What changed: chime and highlight on `ready`.' }),
    }),
    z.object({
      type: z.literal('venue_map.updated'),
      seq: Seq,
      at,
      version: Version.meta({
        description:
          'The venue map’s new version (`Tables.version`): fetch `GET /events/{eventId}/tables` again if yours is ' +
          'older.',
      }),
    }),
  ]),
  {
    description:
      'The public stream: the event opening or closing, customer ordering paused or resumed, menu changes, the ' +
      'ready board, and the venue map being saved.',
  },
);
export type PublicStreamEvent = z.output<typeof PublicStreamEvent>;

// The customer's stream ------------------------------------------------------------------------------------------

export const CUSTOMER_ORDER_EVENT_TYPES = ['order.created', ...ORDER_WEBHOOK_EVENT_TYPES] as const;

export const CustomerStreamEvent = component(
  'CustomerStreamEvent',
  z.discriminatedUnion('type', [
    z.object({
      type: z.literal('snapshot'),
      seq: Seq,
      at,
      orders: z.array(Order).meta({ description: 'Every order of this customer at the event.' }),
    }),
    z.object({
      type: z.enum(CUSTOMER_ORDER_EVENT_TYPES),
      seq: Seq,
      at,
      order: Order.meta({ description: 'The order as it is now.' }),
    }),
  ]),
  {
    description:
      'A customer’s stream: their orders as they change. `type` says what happened (the webhook names, plus ' +
      '`order.created` for an order waiting for its payment); `order` is always the whole order.',
  },
);
export type CustomerStreamEvent = z.output<typeof CustomerStreamEvent>;
