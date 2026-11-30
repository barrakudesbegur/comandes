import { type MenuEntryId, restoreStock, type StockChange, type StockRequest } from '@comandes/domain';

import { stockAudit } from '../../integrations/push/stock.ts';
import type { CommandContext } from '../../room/framework.ts';
import type { MenuEntryDoc } from '../../room/state.ts';
import { entryView } from '../../room/views.ts';
import { giveBackStockItems } from '../stock/items.ts';

/**
 * Stock (domain.md › Stock) as orders move it: an order takes it when it's created (`priceOrder` reserves it), and
 * gives it back when it's cancelled or expires, or a line is removed (`restoreStock`). Only limited entries change:
 * each one changed is a row, and a `menu.entry_updated` entry for members, the public stream and webhooks.
 *
 * The entry's audit is W3's stock marker (`integrations/push/stock.ts` › `stockAudit`): the push to managers at 5 left
 * and when sold out is worked out from its before and after, once the command commits.
 */

function setAvailability(
  ctx: CommandContext<unknown>,
  menuEntryId: MenuEntryId,
  availability: MenuEntryDoc['availability'],
): void {
  const entry = ctx.room.entry(menuEntryId);
  if (entry === undefined) return;
  if (JSON.stringify(entry.availability) === JSON.stringify(availability)) return;
  const updated: MenuEntryDoc = { ...entry, availability, updatedAt: ctx.now };
  ctx.room.putEntry(updated);
  const view = entryView(ctx.room, updated);
  ctx.emit({
    type: 'menu.entry_updated',
    members: { type: 'menu.entry_updated', entry: view },
    ...(updated.customerVisible ? { public: { type: 'menu.entry_updated', entry: view } } : {}),
    webhook: { type: 'menu.entry_updated', data: { entry: view } },
    audit: stockAudit(menuEntryId, entry.availability, availability),
  });
}

/** Writes what `priceOrder` reserved. */
export function takeStock(ctx: CommandContext<unknown>, changes: readonly StockChange[]): void {
  for (const change of changes) setAvailability(ctx, change.menuEntryId, change.after);
}

/** Gives units back (a cancelled or expired order, a removed line): the entries' counts and the stock items taken. */
export function giveBackStock(ctx: CommandContext<unknown>, items: readonly StockRequest[]): void {
  const totals = new Map<MenuEntryId, number>();
  for (const item of items) totals.set(item.menuEntryId, (totals.get(item.menuEntryId) ?? 0) + item.quantity);
  for (const [menuEntryId, quantity] of totals) {
    const entry = ctx.room.entry(menuEntryId);
    if (entry !== undefined) setAvailability(ctx, menuEntryId, restoreStock(entry.availability, quantity));
  }
  giveBackStockItems(
    ctx,
    items.flatMap((item) => item.stockItems ?? []),
  );
}
