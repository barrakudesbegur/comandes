import type { EventStatus } from './enums.ts';
import type { OrderId } from './ids.ts';
import type { Order } from './order.ts';
import type { DomainProblem } from './problems.ts';
import { err, ok, type Result } from './result.ts';

/**
 * The event lifecycle (domain.md › Event lifecycle): draft, open, closed, and reopening a closed event to fix a
 * mistake. Everyday work and customer orders happen only while it's open.
 */
export const EVENT_COMMANDS = ['open', 'close', 'reopen'] as const;
export type EventCommand = (typeof EVENT_COMMANDS)[number];

const EVENT_TRANSITIONS: Readonly<Record<EventCommand, { readonly from: EventStatus; readonly to: EventStatus }>> = {
  open: { from: 'draft', to: 'open' },
  close: { from: 'open', to: 'closed' },
  reopen: { from: 'closed', to: 'open' },
};

export function nextEventStatus(status: EventStatus, command: EventCommand): Result<EventStatus, DomainProblem> {
  const transition = EVENT_TRANSITIONS[command];
  return status === transition.from ? ok(transition.to) : err({ code: 'eventNotOpen', eventStatus: status });
}

/** What closing does, in order. The member app's «Tancar l'esdeveniment» walks through what remains. */
export const CLOSING_STEPS = [
  'closeLeftoverOrders',
  'expirePayNowOrders',
  'countCashBoxes',
  'sendFinalReport',
  'expireSharedDevices',
  'endInvitations',
] as const;
export type ClosingStep = (typeof CLOSING_STEPS)[number];

export interface ClosePlan {
  /** Placed and ready orders, closed as handed over with `autoClosed` set. */
  readonly autoClose: readonly OrderId[];
  /** Of those, the ones that still owe money: listed as unpaid in the report. */
  readonly autoClosedUnpaid: readonly OrderId[];
  /** Orders paid now still waiting for their payment: they expire and give their stock back. */
  readonly expire: readonly OrderId[];
}

export function planEventClose(
  orders: Iterable<Pick<Order, 'id' | 'status'> & { readonly balanceCents: number }>,
): ClosePlan {
  const autoClose: OrderId[] = [];
  const autoClosedUnpaid: OrderId[] = [];
  const expire: OrderId[] = [];
  for (const order of orders) {
    if (order.status === 'placed' || order.status === 'ready') {
      autoClose.push(order.id);
      if (order.balanceCents > 0) autoClosedUnpaid.push(order.id);
    } else if (order.status === 'awaitingPayment') {
      expire.push(order.id);
    }
  }
  return { autoClose, autoClosedUnpaid, expire };
}

/** Customer push subscriptions are deleted when the customer's orders close, or 24 h after the event closes. */
export const PUSH_SUBSCRIPTION_RETENTION_AFTER_CLOSE_MS = 24 * 60 * 60 * 1000;

/**
 * The event the app stores' reviewers work at (ADR 0009): «Demostració», open while a review may come. It's never
 * counted as open by the release guards, and never listed for customers.
 */
export const DEMO_EVENT_SLUG = 'demostracio';

/** The customer app's pages that belong to no event (`/condicions`): the front page and the app stores link to them. */
export const SITE_PAGE_SLUGS = ['condicions', 'privadesa', 'avis-legal', 'galetes'] as const;
export type SitePageSlug = (typeof SITE_PAGE_SLUGS)[number];

/**
 * Slugs no event may take: the site pages, which `/<slug>` would open instead of the event, and the paths the Worker
 * runs itself, `/v1/*` (the API) and `/assets/*` (the app's files).
 */
export const RESERVED_EVENT_SLUGS: readonly string[] = [...SITE_PAGE_SLUGS, 'v1', 'assets'];

export function isReservedEventSlug(slug: string): boolean {
  return RESERVED_EVENT_SLUGS.includes(slug);
}

/** How long a dated draft without `endsAt` stays listed after it starts: the evening of the event. */
export const UNTIMED_EVENT_LISTED_MS = 12 * 60 * 60 * 1000;

/** What the front page's rule reads of an event. */
export interface ListableEvent {
  readonly slug: string;
  readonly status: EventStatus;
  readonly startsAt?: string | undefined;
  readonly endsAt?: string | undefined;
}

/**
 * Whether the customer app's front page lists an event (`GET /events/upcoming`): open, or a draft with a start date
 * whose end (`endsAt`, else 12 hours after `startsAt`) is still ahead, so its menu shows before it opens. A draft
 * without a date may be a test, so it stays out; so do closed events and the demo event.
 */
export function isUpcoming(event: ListableEvent, now: Date): boolean {
  if (event.slug === DEMO_EVENT_SLUG) return false;
  if (event.status === 'open') return true;
  if (event.status !== 'draft' || event.startsAt === undefined) return false;
  const end =
    event.endsAt === undefined ? Date.parse(event.startsAt) + UNTIMED_EVENT_LISTED_MS : Date.parse(event.endsAt);
  return end > now.getTime();
}
