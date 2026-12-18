import { z } from 'zod';

/**
 * The menu's three layouts (screens.md › Nova): `cards`, two columns of cards with the name and the price, by
 * category; `board`, «Tauler», the whole menu on one screen with a tile per pick (board.ts); and `drawings`, the same
 * board with the names hidden, every tile in the same place. The member picks one with the toggle; it's kept on this
 * device and the app never changes it by itself. Pure, so it's unit tested (test/selling-menu-layout.test.ts);
 * menu-layout-store.ts keeps it.
 */
export const MenuLayout = z.enum(['cards', 'board', 'drawings']);
export type MenuLayout = z.output<typeof MenuLayout>;

/** What a device that never picked one sees: the board, with its names (decided 18 Dec 2026). */
export const DEFAULT_MENU_LAYOUT: MenuLayout = 'board';

/** The stored value, from an old build or a broken write: anything but a known layout reads as the default. */
export function parseMenuLayout(raw: unknown): MenuLayout {
  const parsed = MenuLayout.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_MENU_LAYOUT;
}

/** Whether the layout is the board (with or without its names). */
export function isBoard(layout: MenuLayout): boolean {
  return layout !== 'cards';
}
