import type { z } from 'zod';

import type { Illustration } from '@comandes/contract';
import { type MenuEntryId, type PickCount, suggestCombinations } from '@comandes/domain';

import type { MenuEntryDoc, RoomState } from '../../room/state.ts';
import { type MenuSuggestionView, menuViews } from '../../room/views.ts';
import { type OrderDoc, orders, orderWriteListeners } from '../orders/store.ts';

/**
 * Suggested combinations (domain.md › Menu entry › Suggestions): the room counts tonight's picks per menu entry, in
 * memory, and the domain's `suggestCombinations` ranks them when the menu is read (GET menu, the menu-entry views,
 * the member socket's snapshot, and any entry a change sends anyway).
 *
 * - The counts come from placed orders that weren't cancelled or expired: each line's variant and options, unless
 *   the line was removed. Built from the orders' cache when first needed (when the room wakes, or after a rolled-back
 *   command), then kept in step by every order write. No row is written for them.
 * - A change to the suggestions alone is never logged, streamed or sent as a webhook: clients read the menu again
 *   (the member app when a product sheet opens on a menu older than 2 minutes).
 */

/** One entry's picks, by `variantId|optionIds` (sorted). */
type EntryCounts = Map<string, PickCount>;
type Tally = Map<MenuEntryId, EntryCounts>;

/** Whether an order's lines count: placed (or further on), not cancelled or expired. */
function counts(doc: OrderDoc): boolean {
  return doc.placedAt !== undefined && doc.status !== 'cancelled' && doc.status !== 'expired';
}

/** What one order adds: units per entry and pick, and one order for each. */
function contribution(doc: OrderDoc): Map<MenuEntryId, Map<string, PickCount>> {
  const result = new Map<MenuEntryId, Map<string, PickCount>>();
  if (!counts(doc)) return result;
  for (const line of doc.lines) {
    if (line.kind !== 'menuEntry' || line.removed !== undefined || line.options.length === 0) continue;
    const optionIds = line.options.map((option) => option.optionId);
    const key = `${line.variantId}|${[...optionIds].sort().join(',')}`;
    const picks = result.get(line.menuEntryId) ?? new Map<string, PickCount>();
    const current = picks.get(key);
    picks.set(key, {
      variantId: line.variantId,
      optionIds,
      units: (current?.units ?? 0) + line.quantity,
      orders: 1,
    });
    result.set(line.menuEntryId, picks);
  }
  return result;
}

function apply(tally: Tally, doc: OrderDoc, sign: 1 | -1): void {
  for (const [entryId, picks] of contribution(doc)) {
    const entry: EntryCounts = tally.get(entryId) ?? new Map<string, PickCount>();
    for (const [key, pick] of picks) {
      const current = entry.get(key);
      const units = (current?.units ?? 0) + sign * pick.units;
      const ordersCount = (current?.orders ?? 0) + sign * pick.orders;
      if (units <= 0 || ordersCount <= 0) entry.delete(key);
      else entry.set(key, { ...pick, units, orders: ordersCount });
    }
    if (entry.size === 0) tally.delete(entryId);
    else tally.set(entryId, entry);
  }
}

/** The tally, built from the orders' cache the first time it's needed. */
function tally(room: RoomState): Tally {
  return room.memo('pickCounts', () => {
    const built: Tally = new Map();
    for (const doc of orders(room).values()) apply(built, doc, 1);
    return built;
  });
}

/** Tonight's picks of one entry (for tests and the domain rule). */
export function pickCounts(room: RoomState, entryId: MenuEntryId): readonly PickCount[] {
  return [...(tally(room).get(entryId)?.values() ?? [])];
}

/** The entry's suggestions now. */
export function entrySuggestions(room: RoomState, entry: MenuEntryDoc): MenuSuggestionView[] {
  return suggestCombinations<z.output<typeof Illustration>>(entry, pickCounts(room, entry.id)).map((suggestion) => ({
    ...suggestion,
    optionIds: [...suggestion.optionIds],
  }));
}

// The tally follows every order write, while the cache still holds the order as it was.
orderWriteListeners.push((room, before, after) => {
  const current = tally(room);
  if (before !== undefined) apply(current, before, -1);
  apply(current, after, 1);
});

menuViews.suggestions = entrySuggestions;
