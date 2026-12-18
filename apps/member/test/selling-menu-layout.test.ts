import { describe, expect, it } from 'vitest';

import { DEFAULT_MENU_LAYOUT, isBoard, parseMenuLayout } from '../src/features/selling/menu/menu-layout.ts';

describe("Nova's menu layout", () => {
  it('reads back what was stored', () => {
    expect(parseMenuLayout('cards')).toBe('cards');
    expect(parseMenuLayout('board')).toBe('board');
    expect(parseMenuLayout('drawings')).toBe('drawings');
  });

  it('starts with the board, and reads anything else as it', () => {
    expect(DEFAULT_MENU_LAYOUT).toBe('board');
    for (const raw of [undefined, null, '', 'grid', 'Drawings', 2, { layout: 'drawings' }]) {
      expect(parseMenuLayout(raw)).toBe('board');
    }
  });

  it('the board, with or without its names', () => {
    expect(isBoard('board')).toBe(true);
    expect(isBoard('drawings')).toBe(true);
    expect(isBoard('cards')).toBe(false);
  });
});
