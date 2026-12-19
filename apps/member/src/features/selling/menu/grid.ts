import type { z } from 'zod';

import type { BoardRows } from '@comandes/contract';

import {
  BOARD_GAP,
  boardColumns,
  placeBoard,
  TABLE_HEADER,
  TABLE_ROW,
  TABLE_PADDING,
  type BoardFamily,
  type BoardTile,
  type BoardRow,
} from './board.ts';

export type Grid = z.output<typeof BoardRows>;
export const CUSTOM = 'custom';
export const MAX_ROWS = 128;
export interface GridPlan {
  readonly automatic: Grid;
  readonly tiles: ReadonlyMap<string, BoardTile>;
  readonly tables: ReadonlyMap<string, readonly BoardTile[]>;
  readonly columns: number;
  readonly limit: number;
}
export interface Slot {
  readonly id: string;
  readonly key: string | null;
  readonly row: number;
  readonly col: number;
  readonly width: number;
  readonly height: number;
}
export const tableKey = (tile: BoardTile): string => `table:${tile.entry.id}`;
const empty = (size: number): Grid[number] => Array.from({ length: size }, () => null);
const isTable = (row: Grid[number]): boolean => row[0]?.startsWith('table:') === true;

/** Pack complete groups on the tablet. Let a short final category (the two cards) use the
 * right edge of a previous row, without breaking up families or changing the menu. */
function tabletRows(rows: readonly BoardRow[], limit: number): Grid {
  const result: Grid = [];
  let group: string | undefined;
  let previous: Grid[number] | undefined;
  let since = 0;
  for (const row of rows) {
    if (row.kind === 'table') {
      const first = row.tiles[0];
      if (first !== undefined) result.push([tableKey(first)]);
      previous = undefined;
      since = result.length;
      continue;
    }
    const picks = row.cells.flatMap((cell) => (cell.kind === 'tile' ? [cell.tile] : []));
    const first = picks[0];
    if (first === undefined) continue;
    const keys = picks.map((tile) => tile.key);
    const category = first.entry.categoryId;
    if (previous !== undefined && group === category && previous.length + keys.length <= limit) {
      previous.push(...keys);
    } else {
      const spare = result
        .slice(since)
        .reverse()
        .find((other) => other.length + keys.length <= limit);
      const target = keys.length <= 2 ? spare : undefined;
      if (target !== undefined) target.push(...keys);
      else result.push(keys);
      previous = target ?? keys;
    }
    group = category;
  }
  return result;
}

export function gridPlan(
  families: readonly BoardFamily[],
  available: number,
  wide: boolean,
  custom: boolean,
): GridPlan {
  const limit = Math.min(16, Math.max(1, Math.floor((available + BOARD_GAP) / (44 + BOARD_GAP))));
  const columns = boardColumns(available, wide);
  // Nine across keeps snacks and all four sandwiches on one line on the bar's tablet.
  const preferred = wide ? Math.min(limit, Math.max(columns, 9)) : columns;
  const rows = placeBoard(families, preferred, { availableWidth: available, tables: wide, custom });
  const tiles = new Map(families.flatMap((family) => family.tiles.map((tile) => [tile.key, tile] as const)));
  const tables = new Map<string, readonly BoardTile[]>();
  for (const row of rows) {
    if (row.kind === 'table' && row.tiles[0] !== undefined) tables.set(tableKey(row.tiles[0]), row.tiles);
  }
  const automatic =
    wide && !custom
      ? tabletRows(rows, preferred)
      : rows.map((row) => {
          if (row.kind === 'table') return row.tiles[0] === undefined ? [] : [tableKey(row.tiles[0])];
          return row.cells.flatMap((cell) =>
            cell.kind === 'custom'
              ? Array.from({ length: cell.span }, () => CUSTOM)
              : [cell.kind === 'tile' ? cell.tile.key : null],
          );
        });
  return { automatic, tiles, tables, columns, limit };
}

/** Resolve ids against today's menu. Removed picks leave holes. New picks always stay reachable,
 * appended in menu order. Neither a narrower screen nor sold-out stock rewrites the saved layout. */
export function resolveGrid(plan: GridPlan, saved: Grid | null, custom: boolean): Grid {
  if (saved === null) return plan.automatic;
  const remaining = new Set(plan.tiles.keys());
  if (custom) remaining.add(CUSTOM);
  const tables = new Set<string>();
  const result: Grid = [];
  for (const row of saved) {
    const key = row[0];
    if (isTable(row) && key !== null && key !== undefined) {
      const tiles = plan.tables.get(key);
      if (tiles !== undefined) {
        tables.add(key);
        for (const tile of tiles) remaining.delete(tile.key);
      }
    }
  }
  const allowed = new Set(remaining);
  for (const row of saved) {
    const head = row[0];
    if (isTable(row)) {
      if (head !== null && head !== undefined && tables.has(head)) result.push([head]);
      continue;
    }
    const resolved = row.map((key) => {
      if (key === null || !allowed.has(key)) return null;
      remaining.delete(key);
      return key;
    });
    result.push(resolved);
  }
  if (remaining.size > 0) {
    const extra = [...remaining];
    for (let i = 0; i < extra.length; i += plan.columns) {
      const line = extra.slice(i, i + plan.columns);
      result.push([...line, ...empty(plan.columns - line.length)]);
    }
  }
  return result;
}

export function slotsOf(grid: Grid): Slot[] {
  const slots: Slot[] = [];
  for (const [row, line] of grid.entries()) {
    for (const [col, key] of line.entries()) {
      if (key !== null && (line[col - 1] === key || grid[row - 1]?.[col] === key)) continue;
      slots.push({
        row,
        col,
        key,
        id: key ?? `gap:${String(row)}:${String(col)}`,
        width: key !== null && line[col + 1] === key ? 2 : 1,
        height: key !== null && grid[row + 1]?.[col] === key ? 2 : 1,
      });
    }
  }
  return slots;
}

/** Fold only over-wide lines onto narrow devices, never scaling a target below 44 pt. */
export function fitGrid(grid: Grid, limit: number): Grid {
  if (grid.every((line) => line.length <= limit)) return grid;
  const seen = new Set<string>();
  return grid.flatMap((line) => {
    if (line.length <= limit) return [line];
    const unique = line.filter((key) => {
      if (key === null) return true;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const result: Grid = [];
    for (let i = 0; i < unique.length; i += limit) {
      const row = unique.slice(i, i + limit);
      result.push([...row, ...empty(limit - row.length)]);
    }
    return result;
  });
}

export function moveSlot(grid: Grid, from: Slot, to: Slot): Grid {
  if (from.id === to.id || (from.key === null && to.key === null)) return grid;
  if (from.key?.startsWith('table:') === true || to.key?.startsWith('table:') === true) {
    return swapRows(grid, from.row, to.row);
  }
  if (to.key !== null && from.key !== null) {
    return grid.map((row) => row.map((key) => (key === from.key ? to.key : key === to.key ? from.key : key)));
  }
  const tile = from.key === null ? to : from;
  const gap = from.key === null ? from : to;
  const next = grid.map((line) => line.map((key) => (key === tile.key ? null : key)));
  for (let y = gap.row; y < gap.row + tile.height; y++) {
    const line = next[y];
    if (line === undefined || line.length !== next[gap.row]?.length) return grid;
    for (let x = gap.col; x < gap.col + tile.width; x++) {
      if (line[x] !== null) return grid;
      line[x] = tile.key;
    }
  }
  return next;
}

/** Growing into occupied slots moves displaced picks to free spaces, never removing a pick. */
export function resizeTile(grid: Grid, slot: Slot, width: 1 | 2, height: 1 | 2): Grid {
  if (slot.key === null || slot.key.startsWith('table:') || (width === slot.width && height === slot.height)) {
    return grid;
  }
  const line = grid[slot.row];
  if (line === undefined || line.length < width) return grid;
  const next = grid.map((row) => row.map((key) => (key === slot.key ? null : key)));
  const left = Math.min(slot.col, line.length - width);
  const below = next[slot.row + 1];
  if (height === 2 && below !== undefined && (below.length !== line.length || isTable(below))) {
    next.splice(slot.row + 1, 0, empty(line.length));
  }
  const displaced = new Set<string>();
  for (let y = slot.row; y < slot.row + height; y++) {
    if (next[y] === undefined) next.push(empty(line.length));
    const row = next[y];
    if (row?.length !== line.length || isTable(row)) return grid;
    for (let x = left; x < left + width; x++) {
      const prior = row[x];
      if (prior !== null && prior !== undefined) displaced.add(prior);
      row[x] = slot.key;
    }
  }
  for (const key of displaced) {
    for (const row of next) for (const [x, prior] of row.entries()) if (prior === key) row[x] = null;
    const hole = next.find((row) => row.includes(null));
    if (hole === undefined) next.push([key, ...empty(line.length - 1)]);
    else hole[hole.indexOf(null)] = key;
  }
  return next;
}

export function linkedRow(grid: Grid, y: number): boolean {
  return grid[y]?.some((key, x) => key !== null && (grid[y - 1]?.[x] === key || grid[y + 1]?.[x] === key)) === true;
}
export function swapRows(grid: Grid, y: number, to: number): Grid {
  const a = grid[y],
    b = grid[to];
  if (y === to || a === undefined || b === undefined || linkedRow(grid, y) || linkedRow(grid, to)) return grid;
  const next = grid.slice();
  next[y] = b;
  next[to] = a;
  return next;
}
/** Remove empty slots first, then wrap only the overflow onto new rows. */
export function changeColumns(grid: Grid, y: number, count: number, limit: number): Grid {
  const row = grid[y];
  if (row === undefined || isTable(row) || linkedRow(grid, y)) return grid;
  if (count < 1 || count > limit || row.length === count) return grid;
  const next = grid.slice();
  const line = row.slice();
  while (line.length > count && line.includes(null)) line.splice(line.lastIndexOf(null), 1);
  const wrapped: Grid = [];
  while (line.length > count) {
    // Don't split a double-width tile across two rows.
    if (line[count] === line[count - 1]) {
      if (count === 1) line.shift();
      else line.splice(count - 1, 0, null);
    }
    wrapped.push(line.splice(0, count));
  }
  if (line.length > 0) wrapped.push([...line, ...empty(count - line.length)]);
  next.splice(y, 1, ...wrapped);
  return next;
}

function spansBelow(grid: Grid, y: number): boolean {
  return grid[y]?.some((key, x) => key !== null && grid[y + 1]?.[x] === key) === true;
}

export function insertRow(grid: Grid, y: number, columns: number): Grid {
  const next = grid.slice();
  let at = y;
  while (spansBelow(grid, at)) at++;
  next.splice(at + 1, 0, empty(columns));
  return next;
}

export function toggleTable(grid: Grid, plan: GridPlan, id: string): Grid {
  const tiles = plan.tables.get(id);
  if (tiles === undefined) return grid;
  const keys = new Set(tiles.map((tile) => tile.key));
  const table = grid.findIndex((row) => row[0] === id);
  if (table >= 0) {
    const next = grid.slice();
    next.splice(table, 1, ...fitGrid([[...keys]], plan.limit));
    return next;
  }
  let at = grid.findIndex((row) => row.some((key) => key !== null && keys.has(key)));
  if (at < 0) return grid;
  while (spansBelow(grid, at - 1)) at--;
  const next: Grid = [];
  for (const [y, row] of grid.entries()) {
    if (y === at) next.push([id]);
    const line = row.map((key) => (key !== null && keys.has(key) ? null : key));
    if (line.some((key) => key !== null) || row.every((key) => key === null)) next.push(line);
  }
  return next;
}

export function measureGrid(grid: Grid, plan: GridPlan, height: number, wide: boolean) {
  const sizes = grid.map((row) => (row[0] === null || row[0] === undefined ? undefined : plan.tables.get(row[0])));
  const regular = sizes.filter((tiles) => tiles === undefined).length;
  const fixed = sizes.reduce(
    (total, tiles) =>
      tiles === undefined ? total : total + TABLE_HEADER + TABLE_PADDING + tiles.length * (TABLE_ROW + 5),
    0,
  );
  const gaps = Math.max(0, grid.length - 1) * BOARD_GAP;
  const tileHeight = Math.min(92, Math.max(wide ? 48 : 58, Math.floor((height - fixed - gaps) / Math.max(1, regular))));
  let top = 0;
  const offsets = sizes.map((tiles) => {
    const y = top;
    top +=
      (tiles === undefined ? tileHeight : TABLE_HEADER + TABLE_PADDING + tiles.length * (TABLE_ROW + 5)) + BOARD_GAP;
    return y;
  });
  return { offsets, tileHeight, total: Math.max(0, top - BOARD_GAP) };
}
