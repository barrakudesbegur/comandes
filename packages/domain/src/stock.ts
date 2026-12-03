import type { NotificationKind, OrderChannel } from './enums.ts';
import type { MenuEntryId } from './ids.ts';
import { type Availability, isOffSaleToCustomersOnly, LOW_STOCK_THRESHOLD, normalizeAvailability } from './menu.ts';
import type { DomainProblem } from './problems.ts';
import { err, ok, type Result } from './result.ts';
import type { StockItemQuantity } from './stock-items.ts';

/**
 * Stock rules (domain.md › Stock):
 * - a limited entry's `remaining` goes down when an order is created, including while it awaits payment;
 * - it goes back up when the order is cancelled or expires, or a line is removed;
 * - at 0 the entry becomes sold out by itself;
 * - asking for more than `remaining` fails with `soldOut` and says how many are left;
 * - reaching 5 left, and selling out, push a notification to the event's managers;
 * - an entry off sale to customers only (`audience: 'customers'`) is taken from by members as an available one is:
 *   nothing changes, and it stays as it was.
 *
 * The event's Durable Object handles one request at a time, so "check, then reserve" is one step: two orders for
 * the last unit are simply two calls in a row, and the second gets `soldOut`.
 */

export interface StockRequest {
  readonly menuEntryId: MenuEntryId;
  readonly quantity: number;
  /** The stock items the line took, for all its units (`stock-items.ts`): given back with it. */
  readonly stockItems?: readonly StockItemQuantity[];
}

export interface StockChange {
  readonly menuEntryId: MenuEntryId;
  readonly before: Availability;
  readonly after: Availability;
  readonly notifications: readonly NotificationKind[];
}

/** Adds up the quantities per entry, keeping the order each entry first appeared in. */
export function groupStockRequests(requests: Iterable<StockRequest>): readonly StockRequest[] {
  const totals = new Map<MenuEntryId, number>();
  for (const { menuEntryId, quantity } of requests) {
    totals.set(menuEntryId, (totals.get(menuEntryId) ?? 0) + quantity);
  }
  return [...totals].map(([menuEntryId, quantity]) => ({ menuEntryId, quantity }));
}

/**
 * Takes `quantity` units from one entry's availability, for an order from `channel`. Without a channel, an
 * `unavailable` entry is refused whoever it's off sale to.
 */
export function takeStock(
  menuEntryId: MenuEntryId,
  availability: Availability,
  quantity: number,
  channel?: OrderChannel,
): Result<StockChange, DomainProblem> {
  switch (availability.kind) {
    case 'available':
      return ok({ menuEntryId, before: availability, after: availability, notifications: [] });
    case 'unavailable':
      if (channel === 'member' && isOffSaleToCustomersOnly(availability)) {
        return ok({ menuEntryId, before: availability, after: availability, notifications: [] });
      }
      return err({
        code: 'unavailable',
        menuEntryId,
        ...(availability.reason === undefined ? {} : { reason: availability.reason }),
      });
    case 'soldOut':
      return err({ code: 'soldOut', menuEntryId, remaining: 0, requested: quantity });
    case 'limited': {
      const { remaining } = availability;
      if (quantity > remaining) return err({ code: 'soldOut', menuEntryId, remaining, requested: quantity });
      const left = remaining - quantity;
      const after = normalizeAvailability({ kind: 'limited', remaining: left });
      const notifications: NotificationKind[] = [];
      if (left === 0) notifications.push('soldOut');
      else if (remaining > LOW_STOCK_THRESHOLD && left <= LOW_STOCK_THRESHOLD) notifications.push('lowStock');
      return ok({ menuEntryId, before: availability, after, notifications });
    }
  }
}

/**
 * Reserves the stock for a whole order, all or nothing. Quantities of the same entry on several lines are added up
 * first, so two lines of 2 against 3 left fail.
 */
export function reserveStock(
  availabilityOf: (menuEntryId: MenuEntryId) => Availability | undefined,
  requests: Iterable<StockRequest>,
  channel?: OrderChannel,
): Result<readonly StockChange[], DomainProblem> {
  const changes: StockChange[] = [];
  for (const { menuEntryId, quantity } of groupStockRequests(requests)) {
    const availability = availabilityOf(menuEntryId);
    if (availability === undefined) return err({ code: 'unavailable', menuEntryId });
    const change = takeStock(menuEntryId, availability, quantity, channel);
    if (!change.ok) return change;
    changes.push(change.value);
  }
  return ok(changes);
}

/**
 * Gives `quantity` units back. Only counted stock changes: a limited entry goes up, and an entry that sold out
 * because its stock ran out becomes limited again. Available, unavailable and manually sold-out entries stay as they
 * are: nobody counted them, so there is nothing to add to.
 */
export function restoreStock(availability: Availability, quantity: number): Availability {
  if (quantity <= 0) return availability;
  switch (availability.kind) {
    case 'limited':
      return { kind: 'limited', remaining: availability.remaining + quantity };
    case 'soldOut':
      return availability.cause === 'stock' ? { kind: 'limited', remaining: quantity } : availability;
    case 'available':
    case 'unavailable':
      return availability;
  }
}
