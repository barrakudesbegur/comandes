/**
 * The queue's masonry (screens.md › Queue): columns where each ticket goes into the shortest column so far, so long
 * tickets leave no gaps. Pure, so it's unit tested (test/bar-masonry.test.ts).
 *
 * A ticket keeps the column it arrived in (2026-11-30 · W8 in docs/plan.md › Decisions): when an older ticket is
 * marked «Llest», the ones under it slide up in their own column instead of the whole queue reshuffling across
 * columns, so the ticket a member is reading never jumps away. New tickets still go to the shortest column, which
 * evens the columns out again. A ticket that comes back (a «Desfer») returns to the column it had.
 */
export interface MasonryItem {
  readonly key: string;
  readonly height: number;
}

export interface MasonryPlacement {
  readonly key: string;
  readonly column: number;
  /** From the top of the list, in px. */
  readonly y: number;
  readonly height: number;
}

export interface MasonryLayout {
  readonly placements: readonly MasonryPlacement[];
  /** Each column's height, gaps included (but not after its last item). */
  readonly columnHeights: readonly number[];
  /** The tallest column: the list's content height. */
  readonly height: number;
  /** Where each key went: pass it back as `previous` next time. */
  readonly columns: ReadonlyMap<string, number>;
}

export interface MasonryOptions {
  readonly columns: number;
  readonly gap: number;
  /** The columns items had last time. Items found here stay in their column (when it still exists). */
  readonly previous?: ReadonlyMap<string, number>;
}

/** The shortest column; on a tie, the leftmost, so a fresh queue fills left to right. */
export function shortestColumn(heights: readonly number[]): number {
  let best = 0;
  for (let index = 1; index < heights.length; index += 1) {
    if ((heights[index] ?? 0) < (heights[best] ?? 0)) best = index;
  }
  return best;
}

/** Places items, in order (oldest first), into columns. */
export function placeMasonry(items: readonly MasonryItem[], options: MasonryOptions): MasonryLayout {
  const count = Math.max(1, Math.floor(options.columns));
  const fill = Array.from({ length: count }, () => 0);
  const used = Array.from({ length: count }, () => false);
  const placements: MasonryPlacement[] = [];
  const columns = new Map<string, number>();
  for (const item of items) {
    const kept = options.previous?.get(item.key);
    const column = kept !== undefined && kept < count ? kept : shortestColumn(fill);
    const y = (fill[column] ?? 0) + (used[column] === true ? options.gap : 0);
    placements.push({ key: item.key, column, y, height: item.height });
    fill[column] = y + item.height;
    used[column] = true;
    columns.set(item.key, column);
  }
  return { placements, columnHeights: fill, height: Math.max(0, ...fill), columns };
}

/**
 * The columns to remember for next time: this layout's, plus recently gone keys (so a «Desfer» puts a ticket back
 * where it was). Keys gone for longer than `keep` placements are forgotten.
 */
export function rememberColumns(
  layout: MasonryLayout,
  previous: ReadonlyMap<string, number> | undefined,
  keep = 40,
): ReadonlyMap<string, number> {
  const next = new Map(layout.columns);
  if (previous === undefined) return next;
  let kept = 0;
  for (const [key, column] of previous) {
    if (next.has(key)) continue;
    if (kept >= keep) break;
    next.set(key, column);
    kept += 1;
  }
  return next;
}

/** How many columns fit, each at least `minWidth` wide, between 1 and `max`. */
export function columnsFor(width: number, minWidth: number, gap: number, max = 5): number {
  if (width <= 0) return 1;
  return Math.max(1, Math.min(max, Math.floor((width + gap) / (minWidth + gap))));
}

/** A column's width, when `columns` share `width` with `gap` between them. */
export function columnWidth(width: number, columns: number, gap: number): number {
  return Math.max(0, (width - gap * (columns - 1)) / columns);
}
