import type { MenuEntry, MenuEntryId } from '@comandes/domain';

import type { Menu } from '@/api';
import type { CartLine } from '@/features/selling/cart/cart';
import { handoverBody, type Destination, type HandoverBody } from '@/features/selling/checkout/checkout';

/**
 * «Venda», split (screens.md › Counter sale): what the customer takes from the counter now, and what comes later, with
 * one answer for all of it: a table, another place, or «Recollida amb número». Pure, so it's unit tested
 * (test/bar-sale-split.test.ts).
 *
 * Food starts as «Després» and everything else as «Ara»: the mistakes aren't equal. A beer left as «Després» shows up in
 * the queue, where somebody sees it; a pizza left as «Ara» is paid for, counted as handed over, and never made.
 */
export type When = 'now' | 'later';

/** What the member changed from where each line starts, by cart line key. */
export type WhenChoices = Readonly<Record<string, When>>;

/** Where what comes later goes. */
export type LaterSpot = Destination | { readonly kind: 'pickup' };

export interface SaleSplit {
  readonly choices: WhenChoices;
  readonly spot: LaterSpot | undefined;
}

export const NEW_SPLIT: SaleSplit = { choices: {}, spot: undefined };

type Categories = Menu['categories'];

/** Where a line starts: food later, the rest now. An amount typed in has nothing to prepare. */
export function startsAs(
  line: CartLine,
  entryOf: ((id: MenuEntryId) => MenuEntry | undefined) | undefined,
  categories: Categories,
): When {
  if (line.kind !== 'menuEntry') return 'now';
  const categoryId = entryOf?.(line.menuEntryId)?.categoryId;
  return categories.find((category) => category.id === categoryId)?.tone === 'food' ? 'later' : 'now';
}

export interface SplitLine {
  readonly key: string;
  readonly when: When;
  /** An amount typed in is always now: nobody prepares it. */
  readonly fixed: boolean;
}

/** Each cart line with when it's handed over: what the member said, else where it starts. */
export function splitLines(
  lines: readonly CartLine[],
  choices: WhenChoices,
  entryOf: ((id: MenuEntryId) => MenuEntry | undefined) | undefined,
  categories: Categories,
): readonly SplitLine[] {
  return lines.map((line) => {
    const fixed = line.kind !== 'menuEntry';
    return {
      key: line.key,
      when: fixed ? 'now' : (choices[line.key] ?? startsAs(line, entryOf, categories)),
      fixed,
    };
  });
}

export function hasLater(lines: readonly SplitLine[]): boolean {
  return lines.some((line) => line.when === 'later');
}

/** «Tot ara», «Tot després»: every line that can change. */
export function chooseAll(lines: readonly SplitLine[], when: When): WhenChoices {
  return Object.fromEntries(lines.filter((line) => !line.fixed).map((line) => [line.key, when]));
}

export type SplitSale =
  | { readonly ok: true; readonly handover: HandoverBody; readonly handOverNow: readonly string[] }
  /** Something comes later and nobody has said where. */
  | { readonly ok: false };

/**
 * What the sale sends: on the spot when it's all now (the station's own lines are done as it's placed), else a pickup
 * or a delivery with the lines handed over now marked, so they never reach the queue (ADR 0010).
 */
export function splitSale(lines: readonly SplitLine[], spot: LaterSpot | undefined): SplitSale {
  if (!hasLater(lines)) return { ok: true, handover: { kind: 'onTheSpot' }, handOverNow: [] };
  if (spot === undefined) return { ok: false };
  const handOverNow = lines.filter((line) => line.when === 'now').map((line) => line.key);
  if (spot.kind === 'pickup') return { ok: true, handover: { kind: 'pickup' }, handOverNow };
  const handover = handoverBody({ handover: 'table', destination: spot, customerName: '' });
  return handover === undefined ? { ok: false } : { ok: true, handover, handOverNow };
}
