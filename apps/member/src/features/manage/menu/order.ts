import type { MenuEntry, MenuEntryId } from '@comandes/domain';

interface Item {
  readonly id: string;
}

/** Drop on another item's position. Keep the objects (and the ids referenced by combinations) intact. */
export function moveItem<T extends Item>(items: readonly T[], from: string, to: string): readonly T[] {
  const start = items.findIndex((item) => item.id === from);
  const end = items.findIndex((item) => item.id === to);
  const item = items[start];
  if (item === undefined || end < 0 || start === end) return items;
  const next = [...items];
  next.splice(start, 1);
  next.splice(end, 0, item);
  return next;
}

export interface Position {
  readonly entryId: MenuEntryId;
  readonly sortOrder: number;
}

type Entry = Pick<MenuEntry, 'id' | 'categoryId' | 'sortOrder'>;

/**
 * An integer between neighbours needs just one PATCH (and one approval on a shared device).
 * For consecutive ranks, rotate the occupied positions. Repair ties too, since clients can receive
 * entries in different orders. Never change a second category, even if the drag crossed its boundary.
 */
export function menuPositions(entries: readonly Entry[], from: string, to: string): Position[] {
  const source = entries.find((entry) => entry.id === from);
  if (source === undefined) return [];
  const group = entries
    .filter((entry) => entry.categoryId === source.categoryId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const moved = moveItem(group, from, to);
  if (moved === group) return [];
  const at = moved.indexOf(source);
  const before = moved[at - 1]?.sortOrder;
  const after = moved[at + 1]?.sortOrder;
  const rank =
    before === undefined ? (after ?? 0) - 1 : after === undefined ? before + 1 : Math.floor((before + after) / 2);
  if (
    Number.isSafeInteger(rank) &&
    moved.every((entry, index) => {
      const previous = moved[index - 1];
      return (
        previous === undefined ||
        (previous === source ? rank : previous.sortOrder) < (entry === source ? rank : entry.sortOrder)
      );
    })
  ) {
    return [{ entryId: source.id, sortOrder: rank }];
  }

  let last = Number.NEGATIVE_INFINITY;
  return moved.flatMap((entry, index) => {
    const sortOrder = Math.max(last + 1, group[index]?.sortOrder ?? index);
    last = sortOrder;
    return sortOrder === entry.sortOrder ? [] : [{ entryId: entry.id, sortOrder }];
  });
}
