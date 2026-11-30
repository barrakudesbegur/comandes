import { z } from 'zod';

import { Availability as AvailabilitySchema } from '@comandes/contract';
import { type Availability, LOW_STOCK_THRESHOLD, type MenuEntryId, type NotificationKind } from '@comandes/domain';

/**
 * Stock notifications (domain.md › Stock): when an entry reaches 5 left, and again when it sells out, the event's
 * managers get a push. W2a marks the `menu.entry_updated` log entry it emits when an order takes or gives back
 * stock with `stockAudit(...)`; the push outbox reads the before and after back from the log after the commit.
 */

export const STOCK_AUDIT_ACTION = 'menu.stock';

export interface StockAudit {
  readonly action: typeof STOCK_AUDIT_ACTION;
  readonly target: { readonly kind: 'menuEntry'; readonly id: MenuEntryId };
  readonly before: { readonly availability: Availability };
  readonly after: { readonly availability: Availability };
}

/** The `audit` of a `menu.entry_updated` entry made by a stock change. */
export function stockAudit(menuEntryId: MenuEntryId, before: Availability, after: Availability): StockAudit {
  return {
    action: STOCK_AUDIT_ACTION,
    target: { kind: 'menuEntry', id: menuEntryId },
    before: { availability: before },
    after: { availability: after },
  };
}

/**
 * The same rule as the domain's `takeStock`: low stock when the remaining count crosses 5 going down, sold out when
 * the stock runs out. A manual «Esgotat» sends nothing: the manager who set it knows.
 */
export function stockNotifications(before: Availability, after: Availability): readonly NotificationKind[] {
  if (after.kind === 'soldOut') {
    return before.kind !== 'soldOut' && after.cause === 'stock' ? ['soldOut'] : [];
  }
  if (after.kind !== 'limited' || after.remaining > LOW_STOCK_THRESHOLD) return [];
  const wasAbove = before.kind === 'available' || (before.kind === 'limited' && before.remaining > LOW_STOCK_THRESHOLD);
  return wasAbove ? ['lowStock'] : [];
}

const StockAuditSchema = z.object({
  action: z.literal(STOCK_AUDIT_ACTION),
  target: z.object({ kind: z.literal('menuEntry'), id: z.string() }),
  before: z.object({ availability: AvailabilitySchema }),
  after: z.object({ availability: AvailabilitySchema }),
});

/** Reads a stock audit back from a log entry, or `undefined` if the entry isn't one. */
export function readStockAudit(
  audit: unknown,
): { readonly menuEntryId: string; readonly notifications: readonly NotificationKind[] } | undefined {
  const parsed = StockAuditSchema.safeParse(audit);
  if (!parsed.success) return undefined;
  return {
    menuEntryId: parsed.data.target.id,
    notifications: stockNotifications(parsed.data.before.availability, parsed.data.after.availability),
  };
}
