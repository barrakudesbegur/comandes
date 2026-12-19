import { describe, expect, it } from 'vitest';

import { BoardRows } from '@comandes/contract';

import { demoMenu } from '../src/features/bar/fixtures.ts';
import { fakeMenu } from '../src/features/selling/fake/fake-menu.ts';
import { boardFamilies } from '../src/features/selling/menu/board.ts';
import {
  changeColumns,
  CUSTOM,
  fitGrid,
  gridPlan,
  insertRow,
  measureGrid,
  moveSlot,
  resizeTile,
  resolveGrid,
  slotsOf,
  swapRows,
  toggleTable,
  type Grid,
} from '../src/features/selling/menu/grid.ts';

const picks = (grid: Grid) =>
  slotsOf(BoardRows.parse(grid))
    .flatMap((slot) => slot.key ?? [])
    .sort();
function slot(grid: Grid, id: string) {
  const match = slotsOf(grid).find((cell) => cell.id === id);
  if (match === undefined) throw new Error(`Missing slot ${id}`);
  return match;
}

describe('quick-sell grid', () => {
  it('accepts rectangular spans and holes but rejects disconnected, oversized and misaligned tiles', () => {
    expect(picks([['a', 'a', null], ['a', 'a', 'b'], ['c']])).toEqual(['a', 'b', 'c']);
    for (const rows of [
      [['a', null, 'a']],
      [['a', 'a', 'a']],
      [['a'], ['a'], ['a']],
      [
        ['a', 'a'],
        ['a', null],
      ],
      [
        ['a', null],
        ['a', 'a'],
      ],
      [['a'], ['a', 'b']],
      [['table:a', 'b']],
      [['table:a'], ['table:a']],
    ]) {
      expect(BoardRows.safeParse(rows).success).toBe(false);
    }
  });

  it('moves to an arbitrary hole and swaps occupied slots without closing gaps', () => {
    const grid = [
      ['a', 'b'],
      [null, null, 'c'],
    ];
    const next = moveSlot(grid, slot(grid, 'b'), slot(grid, 'gap:1:1'));
    expect(next).toEqual([
      ['a', null],
      [null, 'b', 'c'],
    ]);
    expect(moveSlot(next, slot(next, 'c'), slot(next, 'a'))).toEqual([
      ['c', null],
      [null, 'b', 'a'],
    ]);
    expect(grid).toEqual([
      ['a', 'b'],
      [null, null, 'c'],
    ]);
  });

  it('grows a tile across occupied cells and protects the joined rows', () => {
    const grid = [['a', 'b'], ['c', 'd'], ['e']];
    const next = resizeTile(grid, slot(grid, 'a'), 2, 2);
    expect(picks(next)).toEqual(picks(grid));
    expect(slot(next, 'a')).toMatchObject({ width: 2, height: 2 });
    expect(changeColumns(next, 1, 3, 7)).toBe(next);
    expect(swapRows(next, 1, 2)).toBe(next);
    expect(moveSlot(next, slot(next, 'a'), slot(next, 'gap:4:1'))).toBe(next);
    expect(picks(resizeTile(next, slot(next, 'a'), 1, 1))).toEqual(picks(grid));
  });

  it('edits just one row, preserving double widths where possible and wrapping overflow', () => {
    const grid = [['a', null, 'b', 'b', 'c'], ['d']];
    expect(changeColumns(grid, 0, 4, 7)).toEqual([['a', 'b', 'b', 'c'], ['d']]);
    expect(changeColumns(grid, 0, 2, 7)).toEqual([['a', null], ['b', 'b'], ['c', null], ['d']]);
    expect(changeColumns(grid, 0, 1, 7)).toEqual([['a'], ['b'], ['c'], ['d']]);
    expect(changeColumns(grid, 1, 3, 7)).toEqual([grid[0], ['d', null, null]]);
    expect(changeColumns(grid, 1, 8, 7)).toBe(grid);
  });

  it('inserts below a chain of overlapping tall tiles', () => {
    const grid = [['a', null], ['a', 'b'], ['c', 'b'], ['d']];
    expect(insertRow(grid, 0, 1)).toEqual([...grid.slice(0, 3), [null], ['d']]);
  });

  it('preserves every pick on narrow screens without modifying the saved rows', () => {
    const grid = [['a', 'a', 'b', 'c'], ['a', 'a', 'd', null], ['e']];
    const fitted = fitGrid(grid, 2);
    expect(picks(fitted)).toEqual(picks(grid));
    expect(fitted.every((line) => line.length <= 2)).toBe(true);
    expect(fitGrid(grid, 4)).toBe(grid);
  });

  it('leaves removed products empty and appends all new products with a custom amount on phones', () => {
    const plan = gridPlan(boardFamilies(fakeMenu()), 370, false, true);
    const first = plan.tiles.keys().next().value;
    if (first === undefined) throw new Error('Missing phone tile');
    const next = resolveGrid(
      plan,
      [
        ['old', null, first],
        [CUSTOM, CUSTOM],
      ],
      true,
    );
    expect(next[0]).toEqual([null, null, first]);
    expect(picks(next)).toEqual([...plan.tiles.keys(), CUSTOM].sort());
    expect(picks(plan.automatic)).toEqual(picks(next));
    expect(resolveGrid(plan, null, true)).toBe(plan.automatic);
  });

  it('packs the tablet, and toggles the mixer table without duplicating or losing picks', () => {
    const plan = gridPlan(boardFamilies(demoMenu(1700000000000)), 720, true, false);
    const table = plan.tables.keys().next().value;
    if (table === undefined) throw new Error('Missing mixer table');
    const grid = plan.automatic;
    expect(grid.flat()).not.toContain(null);
    const split = toggleTable(grid, plan, table);
    expect(picks(split)).toEqual([...plan.tiles.keys()].sort());
    expect(toggleTable(split, plan, table)).toEqual(grid);
    expect(resolveGrid(plan, grid, false)).toEqual(grid);
    expect(measureGrid(grid, plan, 700, true).total).toBeLessThanOrEqual(700);
  });
});
