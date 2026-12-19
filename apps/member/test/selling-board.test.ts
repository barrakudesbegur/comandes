import { describe, expect, it } from 'vitest';

import type { MenuEntry } from '@comandes/domain';

import type { Menu } from '../src/api/types.ts';
import type { CartLine } from '../src/features/selling/cart/cart.ts';
import { fakeMenu } from '../src/features/selling/fake/fake-menu.ts';
import {
  boardColumns,
  boardFamilies,
  boardSize,
  entryTiles,
  MIN_TILE_HEIGHT,
  pickCount,
  placeBoard,
  shortLabels,
  stepChoices,
  tileCount,
  type BoardFamily,
  type BoardTile,
  type TileKind,
} from '../src/features/selling/menu/board.ts';

function entry(menu: Menu, name: string): MenuEntry {
  const found = menu.entries.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`No ${name} in the fake menu`);
  return found;
}

/** Only what placing looks at: the rest of a tile doesn't matter there. */
function fakeTile(key: string, kind: TileKind): BoardTile {
  const tile: Partial<BoardTile> = { key, kind };
  return tile as BoardTile;
}

function tilesOf(name: string): readonly BoardTile[] {
  return entryTiles(entry(fakeMenu(), name), 'drink');
}

function line(tile: BoardTile, quantity: number, optionIds: readonly string[] = []): CartLine {
  return {
    kind: 'menuEntry',
    key: `${tile.key}:${optionIds.join(',')}`,
    menuEntryId: tile.entry.id,
    variantId: tile.variantId,
    optionIds: [...(tile.optionId === undefined ? [] : [tile.optionId]), ...optionIds],
    quantity,
    lineName: { one: tile.name, other: tile.name },
    detail: '',
    unitCents: 200,
    alcohol: false,
  } as unknown as CartLine; // The test builds the cart line by hand; ids are strings at runtime.
}

describe('the board’s short names', () => {
  it('drops what siblings share, when something is left', () => {
    expect(shortLabels(['Fanta Llimona', 'Fanta Taronja', 'Coca-Cola', 'Coca-Cola Zero', 'Nestea'])).toEqual([
      'Llimona',
      'Taronja',
      'Coca-Cola',
      'Zero',
      'Nestea',
    ]);
  });

  it('keeps a name that would start with a joining word, and capitalises what it keeps', () => {
    expect(shortLabels(['Pernil', 'Formatge', 'Pernil i formatge'])).toEqual([
      'Pernil',
      'Formatge',
      'Pernil i formatge',
    ]);
    expect(shortLabels(['Vi blanc', 'Vi negre'])).toEqual(['Blanc', 'Negre']);
    expect(shortLabels(['Fanta taronja', 'Fanta llimona'])).toEqual(['Taronja', 'Llimona']);
  });
});

describe('an entry’s tiles', () => {
  it('one that adds at once', () => {
    const [aigua, ...rest] = tilesOf('Aigua');
    expect(rest).toHaveLength(0);
    expect(aigua?.kind).toBe('add');
    expect(aigua?.label).toBe('Aigua');
  });

  it('a tile per variant, with short names', () => {
    const refresc = tilesOf('Refresc');
    expect(refresc.map((tile) => tile.label)).toEqual([
      'Coca-Cola',
      'Zero',
      'Taronja',
      'Llimona',
      'Nestea',
      'Aquarius',
    ]);
    expect(refresc.every((tile) => tile.kind === 'add')).toBe(true);
    expect(refresc[2]?.name).toBe('Refresc · Fanta taronja');
  });

  it('a variant per tile and a second step for the required group', () => {
    const combinat = tilesOf('Combinat');
    expect(combinat.map((tile) => tile.label)).toEqual(['Gin', 'Rom', 'Vodka', 'Whisky', 'Ratafia']);
    expect(combinat.every((tile) => tile.kind === 'step' && tile.step?.name === 'Amb què?')).toBe(true);
    const first = combinat[0];
    if (first === undefined) throw new Error('No tile');
    const choices = stepChoices(first);
    expect(choices.map((choice) => choice.label)).toEqual(['Coca-Cola', 'Tònica', 'Llimona', 'Red Bull']);
    expect(choices.map((choice) => choice.extra?.replace(/\s/gu, ' '))).toEqual([
      undefined,
      undefined,
      undefined,
      '+1,00 €',
    ]);
  });

  it('an optional group doesn’t make a step: the tap adds without it', () => {
    const [vermut] = tilesOf('Vermut');
    expect(vermut?.kind).toBe('add');
  });

  it('a group asking for several picks opens the sheet', () => {
    const fake = entry(fakeMenu(), 'Aigua');
    const group = {
      id: 'grp_x',
      name: 'Tria’n 2',
      min: 2,
      max: 2,
      options: [
        { id: 'opt_a', name: 'A', priceDeltaCents: 0, soldOut: false },
        { id: 'opt_b', name: 'B', priceDeltaCents: 0, soldOut: false },
      ],
    };
    const tricky = { ...fake, optionGroups: [group] } as unknown as MenuEntry; // A hand-made entry for the rule.
    const tiles = entryTiles(tricky, 'drink');
    expect(tiles).toHaveLength(1);
    expect(tiles[0]?.kind).toBe('sheet');
  });

  it('a tile per option for one variant and one required group', () => {
    const fake = entry(fakeMenu(), 'Aigua');
    const options = ['Ginebra', 'Rom', 'Vodka'].map((name, index) => ({
      id: `opt_${String(index)}`,
      name,
      priceDeltaCents: 0,
      soldOut: index === 2,
    }));
    const xarrup = {
      ...fake,
      name: 'Xarrup',
      optionGroups: [{ id: 'grp_q', name: 'Què?', min: 1, max: 1, options }],
    } as unknown as MenuEntry; // A hand-made entry for the rule.
    const tiles = entryTiles(xarrup, 'mix');
    expect(tiles.map((tile) => [tile.label, tile.kind, tile.state])).toEqual([
      ['Ginebra', 'add', 'onSale'],
      ['Rom', 'add', 'onSale'],
      ['Vodka', 'add', 'soldOut'],
    ]);
    expect(tiles[0]?.optionId).toBe('opt_0');
  });
});

describe('placing the board', () => {
  const family = (id: string, category: string, size: number): BoardFamily => ({
    entryId: id as BoardFamily['entryId'], // Test ids.
    categoryId: category,
    tiles: Array.from({ length: size }, (_, index) => fakeTile(`${id}${String(index)}`, 'add')),
  });

  function shape(rows: ReturnType<typeof placeBoard>): string[] {
    return rows.map((row) =>
      row.kind === 'table'
        ? 'table'
        : row.cells
            .map((cell) => (cell.kind === 'tile' ? cell.tile.key : cell.kind === 'gap' ? '.' : `€${String(cell.span)}`))
            .join(' '),
    );
  }

  it('keeps a family on one row, starts a category on a new one, and wraps a family wider than a row', () => {
    const rows = placeBoard(
      [
        family('a', 'drinks', 1),
        family('r', 'drinks', 7),
        family('c', 'drinks', 1),
        family('b', 'drinks', 2),
        family('f', 'food', 2),
      ],
      5,
    );
    expect(shape(rows)).toEqual(['a0 r0 r1 r2 r3', 'r4 r5 r6 c0 .', 'b0 b1 . . .', 'f0 f1 . . .']);
  });

  it('fits water beside seven soft drinks on a tablet and keeps the following beers together', () => {
    const families = [family('a', 'drinks', 1), family('r', 'drinks', 7), family('b', 'drinks', 2)];
    expect(shape(placeBoard(families, 7, { tables: true, availableWidth: 650 }))).toEqual([
      'a0 r0 r1 r2 r3 r4 r5 r6',
      'b0 b1 . . . . .',
    ]);
    expect(shape(placeBoard(families, 5, { tables: true, availableWidth: 490 }))).toEqual([
      'a0 r0 r1 r2 r3',
      'r4 r5 r6 b0 b1',
    ]);
  });

  it('puts «Import lliure» at the end, two cells wide when there’s room', () => {
    expect(shape(placeBoard([family('a', 'x', 2)], 5, { custom: true }))).toEqual(['a0 a1 . €2']);
    expect(shape(placeBoard([family('a', 'x', 4)], 5, { custom: true }))).toEqual(['a0 a1 a2 a3 €1']);
    expect(shape(placeBoard([family('a', 'x', 5)], 5, { custom: true }))).toEqual(['a0 a1 a2 a3 a4', '. . . €2']);
  });

  it('makes a table of a family with a second step, on wide boards', () => {
    const steps: BoardFamily = {
      ...family('s', 'drinks', 3),
      tiles: family('s', 'drinks', 3).tiles.map((tile) => fakeTile(tile.key, 'step')),
    };
    expect(shape(placeBoard([family('a', 'drinks', 2), steps, family('b', 'drinks', 1)], 9, { tables: true }))).toEqual(
      ['a0 a1 . . . . . . .', 'table', 'b0 . . . . . . . .'],
    );
  });

  it('lays the fake menu out in whole rows of five', () => {
    const rows = placeBoard(boardFamilies(fakeMenu()), 5, { custom: true });
    const widths = rows.map((row) =>
      row.kind === 'row' ? row.cells.reduce((sum, cell) => sum + (cell.kind === 'custom' ? cell.span : 1), 0) : 0,
    );
    expect(widths.every((width) => width === 5)).toBe(true);
  });
});

describe('sizing the board', () => {
  it('fills the height, never under the one-handed minimum', () => {
    const rows = placeBoard(
      [
        {
          entryId: 'e' as BoardFamily['entryId'],
          categoryId: 'x',
          tiles: Array.from({ length: 40 }, (_, index) => fakeTile(String(index), 'add')),
        },
      ],
      5,
    );
    expect(rows).toHaveLength(8);
    expect(boardSize(rows, 506)).toEqual({ tileHeight: 58, scrolls: false });
    expect(boardSize(rows, 400)).toEqual({ tileHeight: MIN_TILE_HEIGHT, scrolls: true });
    expect(boardSize(rows, 2000).tileHeight).toBe(92);
  });

  it('five columns on a phone, more on the bar’s tablet', () => {
    expect(boardColumns(370, false)).toBe(5);
    expect(boardColumns(776, true)).toBe(9);
    expect(boardColumns(300, true)).toBe(5);
  });
});

describe('the badges', () => {
  it('counts a tile’s lines, and a cell’s', () => {
    const [gin] = tilesOf('Combinat');
    if (gin?.step === undefined) throw new Error('No tile');
    const [coca, tonica] = gin.step.options;
    if (coca === undefined || tonica === undefined) throw new Error('No options');
    const lines = [line(gin, 2, [coca.id]), line(gin, 1, [tonica.id])];
    expect(tileCount(gin, lines)).toBe(3);
    expect(pickCount(gin, tonica.id, lines)).toBe(1);
  });
});
