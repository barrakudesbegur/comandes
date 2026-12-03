import {
  type DomainProblem,
  hasPickOnSale,
  isOnSale,
  type MenuEntryId,
  type OptionId,
  showsVariants,
  type VariantId,
} from '@comandes/domain';

import type { MenuEntry } from './api/index.ts';
import type { SheetPicks } from './suggestions.ts';

/**
 * What the menu shows of stock (domain.md › Stock items): an entry's own availability, and each variant's and
 * option's, worked out by the API from the stock items they share. One Nestea can is sold as Refresc · Nestea and as
 * a Combinat's mixer, so selling the last one either way sells out both. Customers never see the stock items, only
 * `soldOut` and `remaining` («Queden N») on the variants and options.
 */

/** Whether the entry can be ordered now: on sale, and with a whole pick on sale (a variant, every group's minimum). */
export function entryOnSale(entry: MenuEntry): boolean {
  return isOnSale(entry.availability) && hasPickOnSale(entry);
}

/** Shown as «Esgotat»: sold out itself, or on sale with nothing whole left to pick. `unavailable` never is. */
export function entrySoldOut(entry: MenuEntry): boolean {
  return entry.availability.kind !== 'unavailable' && !entryOnSale(entry);
}

/** «Queden N» for the card and the sheet: a limited entry's count, or its only variant's once few are left. */
export function entryLeft(entry: MenuEntry): number | undefined {
  const counts = [
    entry.availability.kind === 'limited' ? entry.availability.remaining : undefined,
    entry.variants.length === 1 ? entry.variants[0]?.remaining : undefined,
  ].filter((count): count is number => count !== undefined && count > 0);
  return counts.length === 0 ? undefined : Math.min(...counts);
}

/** A variant, or the options picked with it. */
export interface StockPick {
  readonly variantId: VariantId | undefined;
  readonly optionIds: readonly OptionId[];
}

/** A cart line, as far as stock goes (`CartLine` fits). */
interface StockLine extends StockPick {
  readonly key: string;
  readonly menuEntryId: MenuEntryId;
  readonly quantity: number;
}

/** What one unit of a pick takes from: its stock item (or, unlinked, the variant or option itself) and how much. */
interface Source {
  readonly key: string;
  readonly perUnit: number;
  /** Units of this variant or option left, once few are; 0 when sold out. */
  readonly left: number | undefined;
}

function sources(entry: MenuEntry, pick: StockPick): Source[] {
  const picked = new Set<string>(pick.optionIds);
  const variant = entry.variants.find((candidate) => candidate.id === pick.variantId);
  const options = entry.optionGroups.flatMap((group) => group.options.filter((option) => picked.has(option.id)));
  return [...(variant === undefined ? [] : [{ ...variant, soldOut: variant.soldOut === true }]), ...options].map(
    ({ id, stockLink, soldOut, remaining }) => ({
      key: stockLink?.stockItemId ?? id,
      perUnit: stockLink?.quantity ?? 1,
      left: soldOut ? 0 : remaining,
    }),
  );
}

/**
 * How many more units of a pick its stock allows, less what the cart already takes from the same stock items: with
 * «Queden 3» Nestea and a Refresc · Nestea in the cart, 2 more Combinats with Nestea. The count is known only once few
 * are left, so until then it's `Infinity`. The server has the last word; this only spares a refused order.
 */
export function stockRoom(
  entry: MenuEntry,
  pick: StockPick,
  cart: readonly StockLine[],
  entryOf: (menuEntryId: MenuEntryId) => MenuEntry | undefined,
  exceptKey?: string,
): number {
  const mine = sources(entry, pick);
  if (mine.every((source) => source.left === undefined)) return Number.POSITIVE_INFINITY;
  const used = new Map<string, number>();
  for (const line of cart) {
    const lineEntry = line.key === exceptKey ? undefined : entryOf(line.menuEntryId);
    if (lineEntry === undefined) continue;
    for (const source of sources(lineEntry, line)) {
      used.set(source.key, (used.get(source.key) ?? 0) + source.perUnit * line.quantity);
    }
  }
  let room = Number.POSITIVE_INFINITY;
  for (const key of new Set(mine.map((source) => source.key))) {
    const ofItem = mine.filter((source) => source.key === key);
    // «Queden 2» of something that takes 3 units each means 6 to 8 units: count the most, and let the server refuse.
    const units = Math.min(
      ...ofItem.map((source) =>
        source.left === undefined ? Number.POSITIVE_INFINITY : source.left * source.perUnit + source.perUnit - 1,
      ),
    );
    const perUnit = ofItem.reduce((total, source) => total + source.perUnit, 0);
    room = Math.min(room, Math.floor(Math.max(0, units - (used.get(key) ?? 0)) / perUnit));
  }
  return room;
}

/** «Nestea», «Gin ni Tònica»: names for a sentence that starts «Ja no queda». */
export function nameList(names: readonly string[]): string {
  const last = names.at(-1) ?? '';
  return names.length <= 1 ? last : `${names.slice(0, -1).join(', ')} ni ${last}`;
}

/**
 * The sheet's picks without what sold out since it was picked (the stream says so while the sheet is open), and the
 * names of what went, to say so. A group left short asks for a new pick, and a variant left unpicked asks «Quin?»:
 * the sheet never swaps in another drink by itself.
 */
export function withoutSoldOut(entry: MenuEntry, current: SheetPicks): SheetPicks & { readonly gone: string[] } {
  const gone: string[] = [];
  const variant = entry.variants.find((candidate) => candidate.id === current.variantId);
  if (variant?.soldOut === true) gone.push(variant.name);
  const picks = Object.fromEntries(
    entry.optionGroups.map((group) => [
      group.id,
      (current.picks[group.id] ?? []).filter((id) => {
        const option = group.options.find((candidate) => candidate.id === id);
        if (option?.soldOut === true) gone.push(option.name);
        return option !== undefined && !option.soldOut;
      }),
    ]),
  );
  return { variantId: variant?.soldOut === true ? undefined : current.variantId, picks, gone };
}

/** Why a cart line can't be ordered as it is, in a few words: «Ja no queda Nestea». */
export function lineProblemText(problem: DomainProblem, entry: MenuEntry | undefined): string {
  switch (problem.code) {
    case 'soldOut': {
      const { variantId } = problem;
      const variant = entry?.variants.find((candidate) => candidate.id === variantId);
      return variant === undefined || entry === undefined || !showsVariants(entry)
        ? "S'ha esgotat"
        : `Ja no queda ${variant.name}`;
    }
    case 'optionSoldOut': {
      const { optionId } = problem;
      const option = entry?.optionGroups
        .flatMap((group) => group.options)
        .find((candidate) => candidate.id === optionId);
      return option === undefined ? "Una opció s'ha esgotat" : `Ja no queda ${option.name}`;
    }
    case 'unavailable':
      // With its reason when it has one: «Ara no es ven: Durant la quina».
      return problem.reason === undefined ? 'Ara no es ven' : `Ara no es ven: ${problem.reason}`;
    default:
      return 'Ja no es pot demanar així';
  }
}

/** The name of a menu entry, variant or option, by its id: for messages about any of them. */
export function menuNameOf(entries: Iterable<MenuEntry>, id: string): string | undefined {
  for (const entry of entries) {
    if (entry.id === id) return entry.name;
    const variant = entry.variants.find((candidate) => candidate.id === id);
    if (variant !== undefined) return variant.name;
    for (const group of entry.optionGroups) {
      const option = group.options.find((candidate) => candidate.id === id);
      if (option !== undefined) return option.name;
    }
  }
  return undefined;
}
