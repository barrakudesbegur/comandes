import type { z } from 'zod';

import type {
  Collaborator,
  Event,
  EventState,
  Menu,
  MenuSuggestion,
  Order,
  PublicEvent,
  ReadyBoard,
} from '@comandes/contract';
import {
  type CustomerId,
  customerMenuEntry,
  defaultTableLinkTemplate,
  onlineProviderFor,
  UNPAID_ORDER_CEILING,
  withStockAvailability,
} from '@comandes/domain';

import type { Config } from '../env.ts';
import { availableProviders, paycometAvailable, redsysAvailable } from '../features/payments/gateway.ts';
import { stripeBlock } from '../integrations/stripe/payments.ts';
import type { MenuEntryDoc, RoomState } from './state.ts';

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
  /** Typed cards are paused at the event after too many refused ones (ADR 0021): the form isn't offered. */
  cardFormPaused: (room: RoomState, nowMs: number) => boolean;
}

export const orderViews: OrderViews = {
  openOrders: () => [],
  customerOrders: () => [],
  readyBoard: () => ({ ready: [], preparing: [] }),
  payLinkOrder: () => undefined,
  cardFormPaused: () => false,
};

export type MenuSuggestionView = z.output<typeof MenuSuggestion>;
export type CollaboratorView = z.output<typeof Collaborator>;

/**
 * What the member socket's snapshot adds from features: the collaborators, with what they were given, counted from
 * the orders (features/collaborators/view.ts sets it).
 */
export const memberViews: { collaborators: (room: RoomState) => readonly CollaboratorView[] } = {
  collaborators: () => [],
};

/**
 * What the menu adds to its stored entries when it's read. W2b's `features/menu/suggestions.ts` replaces it: the
 * suggested combinations, from tonight's orders (never stored, never sent on their own).
 */
export const menuViews: {
  suggestions: (room: RoomState, entry: MenuEntryDoc) => readonly MenuSuggestionView[];
} = { suggestions: () => [] };

/**
 * A menu entry as it's shown and sent: the stored one with each linked variant and option's availability worked out
 * from its stock item (`soldOut`, and «Queden N» as `remaining`), then its suggestions as they are now, which skip what
 * that sold out.
 */
export function entryView(room: RoomState, entry: MenuEntryDoc): MenuEntryDoc {
  const { suggestions: _stored, ...stored } = entry;
  const shown = withStockAvailability(stored, (id) => room.stockItem(id));
  const suggestions = menuViews.suggestions(room, shown);
  return suggestions.length === 0 ? shown : { ...shown, suggestions: [...suggestions] };
}

function byOrderThenName(
  a: { readonly sortOrder: number; readonly name: string },
  b: { readonly sortOrder: number; readonly name: string },
): number {
  return a.sortOrder === b.sortOrder ? a.name.localeCompare(b.name, 'ca') : a.sortOrder - b.sortOrder;
}

/**
 * The public stream's message for an entry as it is now (ADR 0019): the entry as customers see it (less what's members
 * only), or its removal when they could see it `before` and now can't. Nothing when they never could.
 */
export function publicEntryMessage(
  view: MenuEntryDoc,
  before?: MenuEntryDoc,
):
  | { readonly type: 'menu.entry_updated'; readonly entry: MenuEntryDoc }
  | { readonly type: 'menu.entry_removed'; readonly menuEntryId: MenuEntryDoc['id'] }
  | undefined {
  const shown = customerMenuEntry(view);
  if (shown !== undefined) return { type: 'menu.entry_updated', entry: shown };
  return before !== undefined && customerMenuEntry(before) !== undefined
    ? { type: 'menu.entry_removed', menuEntryId: view.id }
    : undefined;
}

/** `public` for an emit, when there's a message for customers. */
export function publicPart<M>(message: M | undefined): { readonly public?: M } {
  return message === undefined ? {} : { public: message };
}

/**
 * Categories and entries in display order. Customers see only what's theirs (ADR 0019: no members-only entry,
 * variant or option), and only the categories in use.
 */
export function menuView(room: RoomState, audience: 'customer' | 'member'): MenuView {
  const shown = [...room.entries().values()].sort(byOrderThenName).map((entry) => entryView(room, entry));
  const entries = audience === 'member' ? shown : shown.flatMap((entry) => customerMenuEntry(entry) ?? []);
  const used = new Set(entries.map((entry) => entry.categoryId));
  const categories = [...room.categories().values()].filter((category) => used.has(category.id)).sort(byOrderThenName);
  const boards = audience === 'member' ? room.meta('boards') : undefined;
  return {
    categories,
    entries,
    ...(boards === undefined ? {} : { boards }),
    ...(room.lastSeq > 0 ? { seq: room.lastSeq } : {}),
  };
}

export function eventStateView(room: RoomState): EventStateView {
  return { status: room.status, customerOrdering: room.customerOrdering };
}

/** What every view of the event adds from the environment: the Stripe block and the VAPID key. */
function environmentParts(config: Config): Pick<EventView, 'stripe' | 'webPush'> {
  return {
    ...stripeBlock(config),
    ...(config.webPush === undefined ? {} : { webPush: { vapidPublicKey: config.webPush.publicKey } }),
  };
}

/**
 * Who customers pay with on their phone, and who could (ADR 0015, 0017): the manager's choice, else Redsys where it's
 * set up and working, else Stripe.
 */
export function onlinePaymentsView(
  provider: EventView['onlinePayments']['provider'] | undefined,
  config: Config,
): EventView['onlinePayments'] {
  const available = availableProviders(config);
  return { provider: onlineProviderFor(provider, available), available };
}

/** The event as members see it. */
export function eventView(room: RoomState, config: Config): EventView {
  const organization = room.meta('organization');
  const { onlinePaymentProvider, ...event } = room.event;
  return {
    ...event,
    unpaidOrderLimits: { ...UNPAID_ORDER_CEILING },
    tableLinkTemplate: event.tableLinkTemplate ?? defaultTableLinkTemplate(config.publicOrigin),
    onlinePayments: onlinePaymentsView(onlinePaymentProvider, config),
    status: room.status,
    customerOrdering: room.customerOrdering,
    ...(organization === undefined ? {} : { seller: organization }),
    ...environmentParts(config),
    ...(room.lastSeq > 0 ? { seq: room.lastSeq } : {}),
  };
}

/**
 * The event's public info, for customer apps. `paycomet` or `redsys` while its customers pay on that bank's page: the
 * event's provider is that bank and it's set up here. Never both. `stripe` stays whenever Stripe is set up: requests
 * that name no provider still pay with it, and it's the fallback.
 */
export function publicEventView(room: RoomState, config: Config): PublicEventView {
  const {
    onlinePayments,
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
  if (onlinePayments.provider === 'paycomet' && paycometAvailable(config)) {
    return { ...rest, paycomet: { livemode: config.paycomet?.livemode ?? false } };
  }
  if (onlinePayments.provider === 'redsys' && redsysAvailable(config)) {
    return {
      ...rest,
      redsys: {
        livemode: config.redsys?.livemode ?? false,
        bizumRequest: config.redsys?.bizumRequest ?? false,
        savedCards: config.redsys?.savedCards ?? false,
        cardForm: config.redsys?.cardForm === true && !orderViews.cardFormPaused(room, Date.now()),
      },
    };
  }
  return rest;
}
