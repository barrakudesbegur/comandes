import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MENU_LAYOUT,
  MAX_TILE_COLUMNS,
  MIN_TILE,
  MIN_TILE_COLUMNS,
  parseMenuLayout,
  TILE_GAP,
  tileColumns,
  tileSize,
} from '../src/features/selling/menu/menu-layout.ts';

describe("Nova's menu layout", () => {
  it('reads back what was stored', () => {
    expect(parseMenuLayout('cards')).toBe('cards');
    expect(parseMenuLayout('drawings')).toBe('drawings');
  });

  it('starts with the cards, and reads anything else as them', () => {
    expect(DEFAULT_MENU_LAYOUT).toBe('cards');
    for (const raw of [undefined, null, '', 'grid', 'Drawings', 2, { layout: 'drawings' }]) {
      expect(parseMenuLayout(raw)).toBe('cards');
    }
  });
});

describe('the drawing tiles', () => {
  it('fit four on a phone, three on the narrowest, six on a tablet’s Nova column', () => {
    // The grid's width is the screen's less 16 pt each side.
    expect(tileColumns(390 - 32)).toBe(4);
    expect(tileColumns(360 - 32)).toBe(4);
    expect(tileColumns(430 - 32)).toBe(4);
    expect(tileColumns(320 - 32)).toBe(3);
    expect(tileColumns(560 - 32)).toBe(6);
  });

  it('stay between 3 and 8 columns, whatever the width', () => {
    expect(tileColumns(0)).toBe(MIN_TILE_COLUMNS);
    expect(tileColumns(-10)).toBe(MIN_TILE_COLUMNS);
    expect(tileColumns(Number.NaN)).toBe(MIN_TILE_COLUMNS);
    expect(tileColumns(100)).toBe(MIN_TILE_COLUMNS);
    expect(tileColumns(4000)).toBe(MAX_TILE_COLUMNS);
  });

  it('are never smaller than the minimum when more than three fit, and always a good tap target', () => {
    for (let width = 200; width <= 1400; width += 7) {
      const columns = tileColumns(width);
      const side = tileSize(width, columns);
      expect(columns === MIN_TILE_COLUMNS || side >= MIN_TILE).toBe(true);
      expect(width < 288 || side >= 44).toBe(true);
      // They fill the row, gaps included, within a point per column.
      expect(columns * side + (columns - 1) * TILE_GAP).toBeLessThanOrEqual(width);
      expect(width - (columns * side + (columns - 1) * TILE_GAP)).toBeLessThan(columns);
    }
  });

  it('share the width out in whole points', () => {
    expect(tileSize(358, 4)).toBe(82);
    expect(tileSize(528, 6)).toBe(79);
    expect(tileSize(100, 0)).toBe(100);
  });
});
