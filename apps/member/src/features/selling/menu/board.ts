import {
  availabilityFor,
  cents,
  formatEur,
  hasPickOnSale,
  isCustomerVisible,
  isOnSale,
  resolveIllustration,
  type Illustration,
  type MenuEntry,
  type MenuEntryId,
  type MenuOption,
  type MenuOptionGroup,
  type MenuVariant,
  type OptionId,
  type VariantId,
} from '@comandes/domain';

import type { CardTone } from '@/theme/category';

import type { CartLine } from '../cart/cart.ts';
import { s } from '../strings.ts';
import { ALL, entryTone, visibleEntries, type MenuData } from './menu-view.ts';

/**
 * «Tauler» (screens.md › Nova; docs/research/2026-12-18-fast-order-entry.md): the whole menu on one screen, a tile
 * per pick worth a tap. Pure, so it's unit tested (test/selling-board.test.ts); MenuBoard.tsx draws it.
 *
 * - An entry with several variants gets a tile per variant (Refresc → Coca-Cola, Fanta Llimona…).
 * - An entry with one variant and a required «tria'n 1» group gets a tile per option (Xarrup → Ginebra, Rom…).
 * - A second required «tria'n 1» group is the tile's second step: the tray (phone) or the table (tablet) asks it
 *   (Combinat: the spirit, then the mixer).
 * - Anything else that must be picked (a «tria'n 2», a third group, too many tiles) is one tile that opens the sheet.
 * - Optional groups are left out: a tap adds without them, and a long press opens the sheet for extras and a note.
 * - What customers never see (ADR 0019) wears the «Només membres» mark: the entry, the tile's variant or the option it
 *   fixes, and in the second step, the choice's own option.
 */

/** A family wider than this is one tile that opens the sheet instead: the board stays a board. */
export const MAX_FAMILY_TILES = 12;
/** A second step with more options than this opens the sheet. */
export const MAX_STEP_OPTIONS = 12;

export type TileKind =
  /** One tap adds it. */
  | 'add'
  /** One tap asks the second step (the tray, or the tablet's table). */
  | 'step'
  /** One tap opens the product sheet. */
  | 'sheet';

export type TileState = 'onSale' | 'soldOut' | 'unavailable';

export interface BoardTile {
  /** Stable across renders: the entry, the variant and the option it fixes. */
  readonly key: string;
  readonly entry: MenuEntry;
  readonly variantId: VariantId;
  /** The option this tile fixes (a Xarrup's flavour, a Combinat's spirit), when it fixes one. */
  readonly optionId?: OptionId;
  readonly kind: TileKind;
  /** What the second step asks («Amb què?»), for `step` tiles. */
  readonly step?: MenuOptionGroup;
  /** On the tile, short: «Llimona» next to «Taronja». */
  readonly label: string;
  /** For screen readers and the sheet: «Fanta Llimona». */
  readonly name: string;
  readonly illustration: Illustration | undefined;
  readonly tone: CardTone;
  readonly state: TileState;
  readonly priceText: string;
  /** «Queden N»: the entry is limited, or this variant's stock item is low. */
  readonly left?: number;
  /** Customers never see it (ADR 0019): the entry, the variant or the option it fixes is members only. */
  readonly membersOnly: boolean;
}

export interface BoardFamily {
  readonly entryId: MenuEntryId;
  readonly categoryId: string;
  readonly tiles: readonly BoardTile[];
}

const CONNECTORS = new Set(['i', 'y', 'de', 'del', 'amb', 'con', 'with', 'and', 'of', '&', '+']);

function capitalise(text: string): string {
  return text.charAt(0).toLocaleUpperCase('ca') + text.slice(1);
}

/**
 * Short names for a family's tiles: what tells each apart from its siblings. A name drops the leading words it shares
 * with another sibling, when something is left and it doesn't start with a joining word: «Fanta Llimona» and «Fanta
 * Taronja» become «Llimona» and «Taronja», «Coca-Cola Zero» next to «Coca-Cola» becomes «Zero», and «Pernil i
 * formatge» next to «Pernil» stays whole.
 */
export function shortLabels(names: readonly string[]): readonly string[] {
  const words = names.map((name) => name.trim().split(/\s+/u));
  return names.map((name, index) => {
    const own = words[index] ?? [];
    let shared = 0;
    for (const [other, theirs] of words.entries()) {
      if (other === index) continue;
      let k = 0;
      while (
        k < own.length &&
        k < theirs.length &&
        own[k]?.toLocaleLowerCase('ca') === theirs[k]?.toLocaleLowerCase('ca')
      ) {
        k += 1;
      }
      if (k > shared) shared = k;
    }
    const rest = own.slice(shared);
    const first = rest[0];
    if (shared === 0 || first === undefined || CONNECTORS.has(first.toLocaleLowerCase('ca'))) return name.trim();
    return capitalise(rest.join(' '));
  });
}

function isRequiredOne(group: MenuOptionGroup): boolean {
  return group.min === 1 && group.max === 1 && group.options.length > 0;
}

function entryState(entry: MenuEntry): TileState {
  const availability = availabilityFor(entry.availability, 'member');
  if (availability.kind === 'unavailable') return 'unavailable';
  if (!isOnSale(availability) || !hasPickOnSale(entry)) return 'soldOut';
  return 'onSale';
}

function limitOf(entry: MenuEntry): number | undefined {
  return entry.availability.kind === 'limited' ? entry.availability.remaining : undefined;
}

/** Members only (ADR 0019): the entry, or the variant or the option a tile fixes. Customers never see it. */
export function hiddenFromCustomers(
  entry: Pick<MenuEntry, 'customerVisible'>,
  variant?: Pick<MenuVariant, 'customerVisible'>,
  option?: Pick<MenuOption, 'customerVisible'>,
): boolean {
  return (
    !entry.customerVisible ||
    (variant !== undefined && !isCustomerVisible(variant)) ||
    (option !== undefined && !isCustomerVisible(option))
  );
}

function minimum(...counts: readonly (number | undefined)[]): number | undefined {
  const known = counts.filter((count) => count !== undefined);
  return known.length === 0 ? undefined : Math.min(...known);
}

/** An entry's tiles, by the rules above. */
export function entryTiles(entry: MenuEntry, tone: CardTone): readonly BoardTile[] {
  const whole = entryState(entry);
  const limit = limitOf(entry);
  const required = entry.optionGroups.filter((group) => group.min >= 1);
  const radios = required.filter(isRequiredOne);
  const complex = radios.length !== required.length;
  const many = entry.variants.length > 1;
  const steps = many ? radios : radios.slice(1);
  const firstGroup = many ? undefined : radios[0];
  const step = steps[0];
  const count = many ? entry.variants.length : (firstGroup?.options.length ?? 1);
  const asSheet =
    complex ||
    steps.length > 1 ||
    count > MAX_FAMILY_TILES ||
    (step !== undefined && step.options.length > MAX_STEP_OPTIONS);
  const first = entry.variants[0];
  if (first === undefined) return [];

  if (asSheet) {
    const price = cents(Math.min(...entry.variants.map((variant) => variant.priceCents)));
    return [
      {
        key: `${entry.id}:sheet`,
        entry,
        variantId: first.id,
        kind: 'sheet',
        label: entry.name,
        name: entry.name,
        illustration: picture(entry, first.id, []),
        tone,
        state: whole,
        priceText: formatEur(price),
        ...(limit === undefined ? {} : { left: limit }),
        membersOnly: hiddenFromCustomers(entry),
      },
    ];
  }

  const kind: TileKind = step === undefined ? 'add' : 'step';
  const stepped = step === undefined ? {} : { step };

  if (many) {
    const labels = shortLabels(entry.variants.map((variant) => variant.name));
    return entry.variants.map((variant, index) => {
      const left = minimum(limit, variant.soldOut === true ? 0 : variant.remaining);
      return {
        key: `${entry.id}:${variant.id}`,
        entry,
        variantId: variant.id,
        kind,
        ...stepped,
        label: labels[index] ?? variant.name,
        name: `${entry.name} · ${variant.name}`,
        illustration: picture(entry, variant.id, []),
        tone,
        state: whole === 'onSale' && (variant.soldOut === true || left === 0) ? 'soldOut' : whole,
        priceText: formatEur(variant.priceCents),
        ...(left === undefined ? {} : { left }),
        membersOnly: hiddenFromCustomers(entry, variant),
      };
    });
  }

  if (firstGroup !== undefined) {
    const labels = shortLabels(firstGroup.options.map((option) => option.name));
    return firstGroup.options.map((option, index) => {
      const left = minimum(limit, first.soldOut === true || option.soldOut ? 0 : option.remaining, first.remaining);
      return {
        key: `${entry.id}:${first.id}:${option.id}`,
        entry,
        variantId: first.id,
        optionId: option.id,
        kind,
        ...stepped,
        label: labels[index] ?? option.name,
        name: `${entry.name} · ${option.name}`,
        illustration: picture(entry, first.id, [option.id]),
        tone,
        state: whole === 'onSale' && (option.soldOut || left === 0) ? 'soldOut' : whole,
        priceText: formatEur(cents(first.priceCents + option.priceDeltaCents)),
        ...(left === undefined ? {} : { left }),
        membersOnly: hiddenFromCustomers(entry, first, option),
      };
    });
  }

  const left = minimum(limit, first.soldOut === true ? 0 : first.remaining);
  return [
    {
      key: `${entry.id}:${first.id}`,
      entry,
      variantId: first.id,
      kind,
      ...stepped,
      label: entry.name,
      name: entry.name,
      illustration: picture(entry, first.id, []),
      tone,
      state: whole === 'onSale' && left === 0 ? 'soldOut' : whole,
      priceText: formatEur(first.priceCents),
      ...(left === undefined ? {} : { left }),
      membersOnly: hiddenFromCustomers(entry, first),
    },
  ];
}

function picture(entry: MenuEntry, variantId: VariantId, optionIds: readonly OptionId[]): Illustration | undefined {
  const resolved = resolveIllustration(entry, { variantId, optionIds });
  return resolved.level === 'placeholder' ? undefined : resolved.illustration;
}

/** The whole menu as the board's families, in the menu's order: category, then each entry's own order. */
export function boardFamilies(menu: MenuData): readonly BoardFamily[] {
  return visibleEntries(menu, ALL, '')
    .map((entry) => ({
      entryId: entry.id,
      categoryId: entry.categoryId,
      tiles: entryTiles(entry, entryTone(entry, menu.categories)),
    }))
    .filter((family) => family.tiles.length > 0);
}

/**
 * The shot, the mixed drink and a glass on its own can all read «Ratafia». Show prices on
 * those families even on a phone, without changing the labels in the step tray or mixer table.
 */
export function familiesWithPrices(families: readonly BoardFamily[]): ReadonlySet<MenuEntryId> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const family of families) {
    for (const tile of family.tiles) {
      if (seen.has(tile.label)) repeated.add(tile.label);
      seen.add(tile.label);
    }
  }
  return new Set(
    families.filter((family) => family.tiles.some((tile) => repeated.has(tile.label))).map((family) => family.entryId),
  );
}

/** The picks a tile's tap adds, before any second step. */
export function tileOptionIds(tile: Pick<BoardTile, 'optionId'>): readonly OptionId[] {
  return tile.optionId === undefined ? [] : [tile.optionId];
}

/** A second step's choices for a tile: each option, with what the drink is called and looks like with it. */
export interface StepChoice {
  readonly option: MenuOption;
  readonly label: string;
  /** The drink with both picks when the catalog draws it (a gintònic), else the choice's own drawing. */
  readonly illustration: Illustration | undefined;
  /** The catalog has a drawing for this pair: the tablet's table shows it, as a landmark. */
  readonly combination: boolean;
  readonly soldOut: boolean;
  /** «+1,00 €» when it costs more. */
  readonly extra?: string;
  /** The option is members only (ADR 0019). The tile already says so for its entry and its own picks. */
  readonly membersOnly: boolean;
}

export function stepChoices(tile: BoardTile): readonly StepChoice[] {
  const { step } = tile;
  if (step === undefined) return [];
  const labels = shortLabels(step.options.map((option) => option.name));
  return step.options.map((option, index) => {
    const resolved = resolveIllustration(tile.entry, {
      variantId: tile.variantId,
      optionIds: [...tileOptionIds(tile), option.id],
    });
    const combination = resolved.level === 'combination';
    return {
      option,
      label: labels[index] ?? option.name,
      illustration: combination ? resolved.illustration : option.illustration,
      combination,
      soldOut: option.soldOut,
      ...(option.priceDeltaCents > 0 ? { extra: `+${formatEur(option.priceDeltaCents)}` } : {}),
      membersOnly: !isCustomerVisible(option),
    };
  });
}

/** How many of a tile's picks the cart holds: its badge. A sheet tile counts every line of its entry. */
export function tileCount(tile: BoardTile, lines: readonly CartLine[]): number {
  let count = 0;
  for (const line of lines) {
    if (line.kind !== 'menuEntry' || line.menuEntryId !== tile.entry.id) continue;
    if (tile.kind === 'sheet') {
      count += line.quantity;
      continue;
    }
    if (line.variantId !== tile.variantId) continue;
    if (tile.optionId !== undefined && !line.optionIds.includes(tile.optionId)) continue;
    count += line.quantity;
  }
  return count;
}

/** How many of a pick with both steps the cart holds: a cell of the tablet's table. */
export function pickCount(
  tile: Pick<BoardTile, 'entry' | 'variantId' | 'optionId'>,
  optionId: OptionId,
  lines: readonly CartLine[],
): number {
  let count = 0;
  for (const line of lines) {
    if (line.kind !== 'menuEntry' || line.menuEntryId !== tile.entry.id || line.variantId !== tile.variantId) continue;
    if (tile.optionId !== undefined && !line.optionIds.includes(tile.optionId)) continue;
    if (line.optionIds.includes(optionId)) count += line.quantity;
  }
  return count;
}

/** What a screen reader hears on a tile. */
export function tileLabel(tile: BoardTile, count: number): string {
  const parts = [tile.name, tile.priceText];
  if (tile.state === 'soldOut') parts.push(s.menu.soldOut);
  else if (tile.state === 'unavailable') parts.push(s.menu.unavailable);
  else if (tile.left !== undefined) parts.push(s.menu.left(tile.left));
  if (tile.kind === 'step' && tile.step !== undefined) parts.push(s.board.thenStep(tile.step.name));
  if (tile.kind === 'sheet') parts.push(s.board.opensSheet);
  if (tile.entry.alcohol) parts.push(s.menu.adultA11y);
  if (tile.membersOnly) parts.push(s.menu.membersOnlyA11y);
  if (count > 0) parts.push(s.menu.inOrder(count));
  return parts.join(', ');
}

// Placing ----------------------------------------------------------------------------------------------------------

export type BoardCell =
  | { readonly kind: 'tile'; readonly tile: BoardTile }
  | { readonly kind: 'gap' }
  /** «Import lliure», at the end of the last row: two cells wide when there's room. */
  | { readonly kind: 'custom'; readonly span: number };

export type BoardRow =
  | { readonly kind: 'row'; readonly cells: readonly BoardCell[] }
  /** The tablet's table for a family with a second step: its tiles are the rows, the step's options the columns. */
  | { readonly kind: 'table'; readonly tiles: readonly BoardTile[] };

/**
 * Lays the families out in rows (normally `columns` wide, with room for an extra tile on wide rows).
 * Each tile has a place that never moves while the menu doesn't:
 * a category starts a new row; a family that fits in a row but not in what's left of this one starts the next row
 * (one wider than a row just goes on); the gaps left are landmarks. «Import lliure» takes the end of the last row.
 * With `tables`, a family with a second step becomes a table of its own between the rows.
 */
export function placeBoard(
  families: readonly BoardFamily[],
  columns: number,
  options: { readonly tables?: boolean; readonly custom?: boolean; readonly availableWidth?: number } = {},
): readonly BoardRow[] {
  const width = Math.max(1, Math.floor(columns));
  const rows: BoardRow[] = [];
  let row: BoardCell[] = [];
  let category: string | undefined;
  const close = (): void => {
    if (row.length === 0) return;
    while (row.length < width) row.push({ kind: 'gap' });
    rows.push({ kind: 'row', cells: row });
    row = [];
  };
  for (const family of families) {
    if (category !== undefined && family.categoryId !== category) close();
    category = family.categoryId;
    const tiles = family.tiles;
    // On a narrow tablet the cart can leave too little room for seven 44 pt mixer buttons.
    // In that case use the same second step as the phone.
    const available = options.availableWidth;
    const mixers = tiles[0]?.step?.options.length ?? 0;
    const tableFits = available === undefined || available >= TABLE_SIDE + TABLE_PADDING + mixers * (44 + 5);
    if (options.tables === true && tableFits && tiles.length > 0 && tiles.every((tile) => tile.kind === 'step')) {
      close();
      rows.push({ kind: 'table', tiles });
      continue;
    }
    // A wide family after one drink (water, then the soft drinks) would leave the first
    // drink on its own. On a tablet fit them together if each still gets 64 pt for its label.
    if (
      options.tables === true &&
      available !== undefined &&
      row.length === 1 &&
      tiles.length >= width &&
      available >= (tiles.length + 1) * 64 + tiles.length * BOARD_GAP
    ) {
      for (const tile of tiles) row.push({ kind: 'tile', tile });
      close();
      continue;
    }
    // The sixth spirit (Ratafia) used to spill into the next family. Keep the two sets of
    // bottles and shots aligned, in catalog order, without shrinking every other target.
    if (
      available !== undefined &&
      available >= 6 * 44 + BOARD_GAP * 5 &&
      width === 5 &&
      tiles.length === 6 &&
      tiles.every((tile) => tile.optionId !== undefined || tile.kind === 'step')
    ) {
      close();
      rows.push({ kind: 'row', cells: tiles.map((tile) => ({ kind: 'tile', tile })) });
      continue;
    }
    if (tiles.length <= width && row.length + tiles.length > width) close();
    for (const tile of tiles) {
      row.push({ kind: 'tile', tile });
      if (row.length === width) close();
    }
  }
  if (options.custom === true) {
    const free = width - row.length;
    if (row.length === 0 || free === 0) {
      close();
      row = Array.from({ length: Math.max(0, width - Math.min(2, width)) }, () => ({ kind: 'gap' }) as const);
      row.push({ kind: 'custom', span: Math.min(2, width) });
      rows.push({ kind: 'row', cells: row });
      row = [];
    } else {
      while (row.length < width - Math.min(2, free)) row.push({ kind: 'gap' });
      row.push({ kind: 'custom', span: Math.min(2, free) });
      rows.push({ kind: 'row', cells: row });
      row = [];
    }
  }
  close();
  return rows;
}

// Sizing -----------------------------------------------------------------------------------------------------------

export const BOARD_GAP = 6;
/** One-handed taps while walking: about 9.6 mm on a phone (research › Target size). Smaller, the board scrolls. */
export const MIN_TILE_HEIGHT = 58;
export const MAX_TILE_HEIGHT = 92;
/** A table's header (the step's drawings and names) and each of its rows. */
export const TABLE_SIDE = 104;
export const TABLE_HEADER = 60;
export const TABLE_ROW = 50;
/** The table's own padding, top and bottom together. */
const TABLE_PADDING = 20;

/** The phone's columns: five tiles of about 69 pt on a 390 pt phone, whatever the width up to Nova's 560 pt column. */
export const PHONE_COLUMNS = 5;
/** On a wider board (the bar's tablet), as many columns of this width as fit, between 5 and 10. */
const WIDE_TILE = 80;

export function boardColumns(width: number, wide: boolean): number {
  if (!Number.isFinite(width) || width <= 0) return PHONE_COLUMNS;
  // A phone inside the bar dialog loses the margins of both the dialog and panel.
  const fit = Math.max(1, Math.floor((width + BOARD_GAP) / (44 + BOARD_GAP)));
  if (!wide || fit < PHONE_COLUMNS) return Math.min(fit, PHONE_COLUMNS);
  return Math.min(10, Math.max(PHONE_COLUMNS, Math.floor((width + BOARD_GAP) / (WIDE_TILE + BOARD_GAP))));
}

export interface BoardSize {
  readonly tileHeight: number;
  /** It doesn't fit at the smallest tile: it scrolls, with the same places. */
  readonly scrolls: boolean;
}

/** The tiles' height that fills `height` points, between the smallest a thumb hits and a comfortable most. */
export function boardSize(rows: readonly BoardRow[], height: number): BoardSize {
  const tileRows = rows.filter((row) => row.kind === 'row').length;
  const tables = rows.filter((row) => row.kind === 'table');
  const fixed =
    tables.reduce((sum, table) => sum + TABLE_HEADER + TABLE_PADDING + table.tiles.length * (TABLE_ROW + 5), 0) +
    BOARD_GAP * Math.max(0, rows.length - 1);
  if (tileRows === 0) return { tileHeight: MIN_TILE_HEIGHT, scrolls: fixed > height };
  const fit = Math.floor((height - fixed) / tileRows);
  if (fit < MIN_TILE_HEIGHT) return { tileHeight: MIN_TILE_HEIGHT, scrolls: true };
  return { tileHeight: Math.min(MAX_TILE_HEIGHT, fit), scrolls: false };
}
