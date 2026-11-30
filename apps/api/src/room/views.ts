import type { z } from 'zod';

import type { Event, EventState, Menu, Order, PublicEvent, ReadyBoard } from '@comandes/contract';
import { type CustomerId, defaultTableLinkTemplate } from '@comandes/domain';

import type { Config } from '../env.ts';
import type { RoomState } from './state.ts';

/**
 * What the room shows: the menu, the event, and the snapshots streams start with. Built from the room's memory.
 *
 * The order views are W2's: `orderViews` starts empty, and W2's handlers module replaces its functions (one
 * assignment each, in `src/features/`), so the streams' snapshots and the member socket include orders without
 * changing the framework.
 */

export type MenuView = z.output<typeof Menu>;
export type EventView = z.output<typeof Event>;
export type PublicEventView = z.output<typeof PublicEvent>;
export type EventStateView = z.output<typeof EventState>;
export type ReadyBoardView = z.output<typeof ReadyBoard>;
export type OrderView = z.output<typeof Order>;

export interface OrderViews {
  /** The open orders (placed and ready), oldest first: the member socket's snapshot. */
  openOrders: (room: RoomState) => readonly OrderView[];
  /** One customer's orders, newest first: their stream's snapshot. */
  customerOrders: (room: RoomState, customerId: CustomerId) => readonly OrderView[];
  /** The pickup numbers ready and still being prepared: the public stream's snapshot. */
  readyBoard: (room: RoomState) => ReadyBoardView;
  /** The order a pay token reaches while it's valid, as customers see it: a pay token's stream. */
  payLinkOrder: (room: RoomState, tokenHash: string, nowMs: number) => OrderView | undefined;
}

export const orderViews: OrderViews = {
  openOrders: () => [],
  customerOrders: () => [],
  readyBoard: () => ({ ready: [], preparing: [] }),
  payLinkOrder: () => undefined,
};

function byOrderThenName(
  a: { readonly sortOrder: number; readonly name: string },
  b: { readonly sortOrder: number; readonly name: string },
): number {
  return a.sortOrder === b.sortOrder ? a.name.localeCompare(b.name, 'ca') : a.sortOrder - b.sortOrder;
}

/** Categories and entries in display order. Customers see only what's visible to them, and only used categories. */
export function menuView(room: RoomState, audience: 'customer' | 'member'): MenuView {
  const entries = [...room.entries().values()]
    .filter((entry) => audience === 'member' || entry.customerVisible)
    .sort(byOrderThenName);
  const used = new Set(entries.map((entry) => entry.categoryId));
  const categories = [...room.categories().values()].filter((category) => used.has(category.id)).sort(byOrderThenName);
  return { categories, entries, ...(room.lastSeq > 0 ? { seq: room.lastSeq } : {}) };
}

export function eventStateView(room: RoomState): EventStateView {
  return { status: room.status, customerOrdering: room.customerOrdering };
}

/** What every view of the event adds from the environment: Stripe's publishable key and the VAPID key. */
function environmentParts(config: Config): Pick<EventView, 'stripe' | 'webPush'> {
  return {
    ...(config.stripe === undefined
      ? {}
      : {
          stripe: {
            publishableKey: config.stripe.publishableKey,
            livemode: config.stripe.livemode,
            captureMethod: 'automatic_async' as const,
          },
        }),
    ...(config.webPush === undefined ? {} : { webPush: { vapidPublicKey: config.webPush.publicKey } }),
  };
}

/** The event as members see it. */
export function eventView(room: RoomState, config: Config): EventView {
  const organization = room.meta('organization');
  return {
    ...room.event,
    tableLinkTemplate: room.event.tableLinkTemplate ?? defaultTableLinkTemplate(config.publicOrigin),
    status: room.status,
    customerOrdering: room.customerOrdering,
    ...(organization === undefined ? {} : { seller: organization }),
    ...environmentParts(config),
    ...(room.lastSeq > 0 ? { seq: room.lastSeq } : {}),
  };
}

/** The event's public info, for customer apps. */
export function publicEventView(room: RoomState, config: Config): PublicEventView {
  const {
    venueAddress: _venueAddress,
    tableLinkTemplate: _tableLinkTemplate,
    customerRateLimits: _customerRateLimits,
    managerIds: _managerIds,
    sheetUrl: _sheetUrl,
    copiedFromEventId: _copiedFromEventId,
    openedAt: _openedAt,
    closedAt: _closedAt,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    ...rest
  } = eventView(room, config);
  return rest;
}
