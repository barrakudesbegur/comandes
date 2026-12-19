import { describe, expect, it } from 'vitest';

import { exampleId } from '@comandes/contract';
import { DEFAULT_VAT_RATE } from '@comandes/domain';

import { demoMenu } from '../src/features/bar/fixtures.ts';
import { menuPositions, moveItem } from '../src/features/manage/menu/order.ts';
import {
  tileLabel,
  boardFamilies,
  placeBoard,
  stepChoices,
  tileOptionIds,
} from '../src/features/selling/menu/board.ts';
import { checkPick } from '../src/features/selling/menu/product-pick.ts';

describe('moving a product within its category', () => {
  const entry = (n: number, sortOrder: number, category = 1) => ({
    id: exampleId('menuEntry', n),
    categoryId: exampleId('category', category),
    sortOrder,
  });
  const first = entry(1, 0);
  const last = entry(4, 3);
  const other = entry(5, 1, 2);
  it('ignores a stale target, another category or the same family', () => {
    for (const to of [last.id, other.id, first.id]) expect(menuPositions([first, other], first.id, to)).toEqual([]);
  });
  it('uses one write at a free position', () => {
    expect(menuPositions([first, entry(2, 1), last], first.id, entry(2, 1).id)).toEqual([
      { entryId: first.id, sortOrder: 2 },
    ]);
    expect(menuPositions([first, last], last.id, first.id)).toEqual([{ entryId: last.id, sortOrder: -1 }]);
  });
  it('preserves every relative order except the dragged family, including ties and dense ranks', () => {
    for (const ranks of [
      [0, 1, 2, 3],
      [2, 2, 2, 2],
      [0, 2, 2, 5],
      [1, 8, 11, 45],
    ]) {
      const group = ranks.map((rank, index) => entry(index + 1, rank));
      for (const from of group) {
        for (const to of group) {
          if (from === to) continue;
          const patches = menuPositions([other, ...group], from.id, to.id);
          expect(patches.some((patch) => patch.entryId === other.id)).toBe(false);
          const updated = group.map((item) => ({
            ...item,
            sortOrder: patches.find((patch) => patch.entryId === item.id)?.sortOrder ?? item.sortOrder,
          }));
          expect(new Set(updated.map((item) => item.sortOrder)).size).toBe(group.length);
          expect(updated.sort((a, b) => a.sortOrder - b.sortOrder).map((item) => item.id)).toEqual(
            moveItem(group, from.id, to.id).map((item) => item.id),
          );
        }
      }
    }
  });
});

describe('Ratafia on the board', () => {
  const menu = demoMenu(Date.now());
  const families = boardFamilies(menu);
  it('keeps the six bottles and shots aligned with Ratafia last, and the standalone drink separate', () => {
    const rows = placeBoard(families, 5, { availableWidth: 370 });
    expect(placeBoard(families, 5, { tables: true, availableWidth: 290 }).some((row) => row.kind === 'table')).toBe(
      false,
    );
    const spirits = rows.flatMap((row) => (row.kind === 'row' && row.cells.length === 6 ? [row.cells] : []));
    expect(spirits.map((row) => row.at(-1))).toMatchObject([
      { kind: 'tile', tile: { name: 'Combinat · Ratafia', kind: 'step' } },
      { kind: 'tile', tile: { name: 'Xarrup · Ratafia', kind: 'add' } },
    ]);
    for (const layout of [rows, placeBoard(families, 5), placeBoard(families, 9, { tables: true })]) {
      const tiles = layout.flatMap((row) =>
        row.kind === 'table' ? [...row.tiles] : row.cells.flatMap((cell) => (cell.kind === 'tile' ? [cell.tile] : [])),
      );
      expect(tiles.map((tile) => tile.key)).toEqual(families.flatMap((family) => family.tiles.map((tile) => tile.key)));
      expect(tiles.filter((tile) => tile.label === 'Ratafia').map((tile) => tile.name)).toEqual([
        'Ratafia',
        'Combinat · Ratafia',
        'Xarrup · Ratafia',
      ]);
    }
  });
  it('distinguishes all three Ratafia picks by artwork and accessible name without prices', () => {
    const tiles = families.flatMap((family) => family.tiles).filter((tile) => tile.label === 'Ratafia');
    expect(tiles.map((tile) => tile.tone)).toEqual(['beer', 'mix', 'mix']);
    expect(new Set(tiles.map((tile) => tile.illustration?.url).filter(Boolean)).size).toBe(3);
    const labels = tiles.map((tile) => tileLabel(tile, 0));
    expect(new Set(labels).size).toBe(3);
    expect(labels.join(' ')).not.toContain('€');
  });
  it('keeps both option ids when the event models spirits and mixers as two required groups', () => {
    const mix = menu.entries.find((item) => item.name === 'Combinat');
    const shots = menu.entries.find((item) => item.name === 'Xarrup');
    if (mix === undefined || shots === undefined) throw new Error('Missing drinks');
    const entry = {
      ...mix,
      variants: mix.variants.slice(0, 1),
      combinations: [],
      optionGroups: [...shots.optionGroups, ...mix.optionGroups],
    };
    const [family] = boardFamilies({ ...menu, entries: [entry] });
    const tile = family?.tiles.find((item) => item.label === 'Ratafia');
    if (tile?.optionId === undefined) throw new Error('Missing spirit');
    const tonic = stepChoices(tile).find((choice) => choice.label === 'Tònica');
    if (tonic === undefined) throw new Error('Missing mixer');
    const optionIds = [...tileOptionIds(tile), tonic.option.id];
    const result = checkPick(entry, { variantId: tile.variantId, optionIds, note: '', quantity: 1 }, DEFAULT_VAT_RATE);
    expect(result).toMatchObject({ ok: true, line: { unitCents: 500, optionIds } });
  });
  it('makes three separate, correctly priced picks, including the mixer for the Combinat', () => {
    const tiles = families.flatMap((family) => family.tiles).filter((tile) => tile.label === 'Ratafia');
    const lines = tiles.map((tile) => {
      const mixer = stepChoices(tile).find((choice) => choice.label === 'Tònica');
      const optionIds = [...tileOptionIds(tile), ...(mixer === undefined ? [] : [mixer.option.id])];
      const pick = checkPick(
        tile.entry,
        { variantId: tile.variantId, optionIds, note: '', quantity: 1 },
        DEFAULT_VAT_RATE,
      );
      if (!pick.ok) throw new Error(pick.message);
      return pick.line;
    });
    expect(lines.map((line) => line.unitCents)).toEqual([300, 500, 200]);
    expect(new Set(lines.map((line) => line.key)).size).toBe(3);
  });
});
