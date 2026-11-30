import { describe, expect, it } from 'vitest';

import {
  columnsFor,
  columnWidth,
  placeMasonry,
  rememberColumns,
  shortestColumn,
  type MasonryItem,
} from '../src/features/bar/masonry.ts';

const items = (...heights: number[]): MasonryItem[] =>
  heights.map((height, index) => ({ key: `t${String(index + 1)}`, height }));

function columnOf(layout: ReturnType<typeof placeMasonry>, key: string): number | undefined {
  return layout.placements.find((placement) => placement.key === key)?.column;
}

describe('the bar queue’s masonry', () => {
  it('puts each ticket into the shortest column so far, oldest first', () => {
    // t1 is long, so t4 goes under the short t2 rather than under t1.
    const layout = placeMasonry(items(500, 200, 300, 250), { columns: 3, gap: 10 });
    expect(layout.placements.map((placement) => placement.column)).toEqual([0, 1, 2, 1]);
    expect(layout.placements[3]).toEqual({ key: 't4', column: 1, y: 210, height: 250 });
    expect(layout.columnHeights).toEqual([500, 460, 300]);
    expect(layout.height).toBe(500);
  });

  it('fills a fresh queue from the left on ties', () => {
    expect(shortestColumn([0, 0, 0])).toBe(0);
    expect(shortestColumn([10, 5, 5])).toBe(1);
    const layout = placeMasonry(items(100, 100, 100, 100), { columns: 3, gap: 14 });
    expect(layout.placements.map((placement) => placement.column)).toEqual([0, 1, 2, 0]);
  });

  it('leaves no gaps: each column is its tickets plus the gaps between them', () => {
    const heights = [320, 180, 260, 400, 150, 220, 300];
    const layout = placeMasonry(items(...heights), { columns: 3, gap: 14 });
    for (let column = 0; column < 3; column += 1) {
      const placed = layout.placements.filter((placement) => placement.column === column);
      const expected = placed.reduce((sum, placement) => sum + placement.height, 0) + 14 * (placed.length - 1);
      expect(layout.columnHeights[column]).toBe(expected);
      placed.forEach((placement, index) => {
        const previous = placed[index - 1];
        expect(placement.y).toBe(previous === undefined ? 0 : previous.y + previous.height + 14);
      });
    }
  });

  it('keeps a ticket in its column when an older one leaves («Llest»)', () => {
    const first = placeMasonry(items(500, 200, 300, 250, 220), { columns: 3, gap: 10 });
    expect(columnOf(first, 't5')).toBe(2);
    // t1 is ready: without memory t4 and t5 would move to other columns; with it they only slide up.
    const remaining = items(500, 200, 300, 250, 220).filter((item) => item.key !== 't1');
    const second = placeMasonry(remaining, { columns: 3, gap: 10, previous: first.columns });
    expect(columnOf(second, 't4')).toBe(columnOf(first, 't4'));
    expect(columnOf(second, 't5')).toBe(columnOf(first, 't5'));
    const fresh = placeMasonry(remaining, { columns: 3, gap: 10 });
    expect(columnOf(fresh, 't5')).not.toBe(columnOf(first, 't5'));
  });

  it('sends a new ticket to the shortest column, even after removals', () => {
    const first = placeMasonry(items(300, 300, 300), { columns: 3, gap: 10 });
    const withoutMiddle = [...items(300, 300, 300).filter((item) => item.key !== 't2'), { key: 't9', height: 200 }];
    const second = placeMasonry(withoutMiddle, { columns: 3, gap: 10, previous: first.columns });
    expect(columnOf(second, 't9')).toBe(1);
  });

  it('puts a ticket back in the column it had when it comes back («Desfer»)', () => {
    const all = items(300, 200, 250, 260);
    const first = placeMasonry(all, { columns: 3, gap: 10 });
    const remembered = rememberColumns(first, undefined);
    const without = placeMasonry(
      all.filter((item) => item.key !== 't2'),
      { columns: 3, gap: 10, previous: remembered },
    );
    const back = placeMasonry(all, { columns: 3, gap: 10, previous: rememberColumns(without, remembered) });
    expect(columnOf(back, 't2')).toBe(columnOf(first, 't2'));
  });

  it('places everything afresh when the number of columns changes', () => {
    const three = placeMasonry(items(100, 100, 100), { columns: 3, gap: 10 });
    const two = placeMasonry(items(100, 100, 100), { columns: 2, gap: 10, previous: three.columns });
    expect(two.placements.map((placement) => placement.column)).toEqual([0, 1, 0]);
  });

  it('fits as many columns as the width allows', () => {
    // The mockup: 1194 px wide, a 322 px sidebar, 40 px of padding: three columns.
    expect(columnsFor(814, 250, 14, 4)).toBe(3);
    expect(columnsFor(454, 250, 14, 4)).toBe(1);
    expect(columnsFor(2000, 250, 14, 4)).toBe(4);
    expect(columnsFor(0, 250, 14, 4)).toBe(1);
    expect(columnWidth(814, 3, 14)).toBeCloseTo(262, 0);
  });
});
