import { z } from 'zod';

/**
 * Nova's two menu layouts (screens.md › Nova): `cards`, the two columns of cards with the name and the price, and
 * `drawings`, the illustrations alone in small square tiles, four or more to a row. The member picks one with the
 * toggle by the category chips; it's kept on this device and the app never changes it by itself. Pure, so it's unit
 * tested (test/selling-menu-layout.test.ts); menu-layout-store.ts keeps it, MenuGrid.tsx draws it.
 */
export const MenuLayout = z.enum(['cards', 'drawings']);
export type MenuLayout = z.output<typeof MenuLayout>;

/** What a device that never picked one sees: the cards, which say the names. */
export const DEFAULT_MENU_LAYOUT: MenuLayout = 'cards';

/** The stored value, from an old build or a broken write: anything but a known layout reads as the default. */
export function parseMenuLayout(raw: unknown): MenuLayout {
  const parsed = MenuLayout.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_MENU_LAYOUT;
}

/** The space between two tiles. */
export const TILE_GAP = 10;
/** The smallest tile: a clear drawing and a tap target well over 44 pt. */
export const MIN_TILE = 72;
/** Never fewer than this, even on the narrowest phone… */
export const MIN_TILE_COLUMNS = 3;
/** …nor more, even on a wide browser window, so a tile stays a size you can aim at from across the bar. */
export const MAX_TILE_COLUMNS = 8;

/**
 * How many tiles fit in a row `width` points wide (the grid's own width, inside its padding): as many as fit at
 * `MIN_TILE` or more, between 3 and 8. A 390 pt phone gets 4, a 320 pt one 3, Nova's 560 pt column on a tablet 6.
 */
export function tileColumns(width: number): number {
  if (!Number.isFinite(width) || width <= 0) return MIN_TILE_COLUMNS;
  const fit = Math.floor((width + TILE_GAP) / (MIN_TILE + TILE_GAP));
  return Math.min(MAX_TILE_COLUMNS, Math.max(MIN_TILE_COLUMNS, fit));
}

/** Each tile's side for `columns` in a row `width` points wide, whole points. */
export function tileSize(width: number, columns: number): number {
  const count = Math.max(1, Math.floor(columns));
  return Math.max(0, Math.floor((width - TILE_GAP * (count - 1)) / count));
}
