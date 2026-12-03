import type { OptionId, VariantId } from './ids.ts';
import { resolveIllustration } from './illustration.ts';
import type { LineName } from './line-name.ts';

/**
 * Suggested combinations (domain.md › Menu entry › Suggestions): up to 4 whole picks the product sheet offers as
 * one-tap chips, e.g. «Gintònic» for a Combinat. Best first:
 * 1. the picks ordered most tonight (by units), each in at least `SUGGESTION_MIN_ORDERS` orders;
 * 2. then the catalog's combinations that make a whole pick, in their order.
 *
 * Only whole picks are suggested: the variant and every option on sale, every group's min and max met, and at least
 * two choices (a Xarrup's single flavour is already one tap). The label is the matching combination's line name
 * (its singular, «Gintònic»), or the picks' names («Ron + Coca-Cola»). Advisory: orders never refer to a suggestion, only to the variant and options it
 * picks.
 */

export const MAX_SUGGESTIONS = 4;
/** A pick needs this many orders tonight to rank by its count. */
export const SUGGESTION_MIN_ORDERS = 3;

/** What a pick selects. `variantId` only matters for an entry with several variants. */
export interface SuggestionPick {
  readonly variantId?: VariantId;
  readonly optionIds: readonly OptionId[];
}

export interface Suggestion<I> extends SuggestionPick {
  readonly label: string;
  /** What `resolveIllustration` shows for the pick; absent: the placeholder. */
  readonly illustration?: I;
}

/** How often a pick was ordered tonight, from placed orders that weren't cancelled. */
export interface PickCount extends SuggestionPick {
  /** Units ordered. */
  readonly units: number;
  /** Orders it was in. */
  readonly orders: number;
}

/** The parts of a menu entry the rule looks at. Generic, so apps can pass their own illustration type. */
export interface SuggestableEntry<I> {
  readonly illustration?: I;
  readonly variants: readonly {
    readonly id: VariantId;
    readonly name: string;
    /** Sold out (e.g. its stock ran out): no pick of it is suggested. */
    readonly soldOut?: boolean;
    readonly illustration?: I;
  }[];
  readonly optionGroups: readonly {
    readonly name: string;
    readonly min: number;
    readonly max?: number;
    readonly options: readonly {
      readonly id: OptionId;
      readonly name: string;
      readonly soldOut: boolean;
      readonly illustration?: I;
    }[];
  }[];
  readonly combinations: readonly {
    readonly variantId?: VariantId;
    readonly optionIds: readonly OptionId[];
    readonly illustration: I;
    readonly lineName?: LineName;
  }[];
}

type Structure = Pick<SuggestableEntry<unknown>, 'variants' | 'optionGroups'>;

/**
 * A pick as the rule compares it: the variant only when the entry has several, and the options in the groups' order.
 * Undefined if it isn't a whole pick on sale now.
 */
export function wholePick(entry: Structure, pick: SuggestionPick): SuggestionPick | undefined {
  const severalVariants = entry.variants.length > 1;
  const variant = severalVariants
    ? entry.variants.find((candidate) => candidate.id === pick.variantId)
    : entry.variants[0];
  if ((severalVariants && variant === undefined) || variant?.soldOut === true) return undefined;
  const wanted = new Set(pick.optionIds);
  if (wanted.size !== pick.optionIds.length) return undefined;
  const optionIds: OptionId[] = [];
  for (const group of entry.optionGroups) {
    let count = 0;
    for (const option of group.options) {
      if (!wanted.has(option.id)) continue;
      if (option.soldOut) return undefined;
      optionIds.push(option.id);
      count += 1;
    }
    if (count < group.min || (group.max !== undefined && count > group.max)) return undefined;
  }
  if (optionIds.length !== wanted.size) return undefined;
  if (optionIds.length + (severalVariants ? 1 : 0) < 2) return undefined;
  return severalVariants && pick.variantId !== undefined ? { variantId: pick.variantId, optionIds } : { optionIds };
}

/** A key for a pick: equal for the same variant (when it matters) and the same options, in any order. */
export function pickKey(entry: Pick<Structure, 'variants'>, pick: SuggestionPick): string {
  const variant = entry.variants.length > 1 ? (pick.variantId ?? '') : '';
  return `${variant}|${[...pick.optionIds].sort().join(',')}`;
}

/** Whether what's picked now is this suggestion (its chip shows selected). */
export function isSuggestionPicked(
  entry: Pick<Structure, 'variants'>,
  suggestion: SuggestionPick,
  pick: SuggestionPick,
): boolean {
  return pickKey(entry, suggestion) === pickKey(entry, pick);
}

/** «Ron + Coca-Cola»: the variant (when the entry has several) and the options' names, in the groups' order. */
function pickLabel(entry: Structure, pick: SuggestionPick): string {
  const picked = new Set(pick.optionIds);
  const variant =
    entry.variants.length > 1 ? entry.variants.find((candidate) => candidate.id === pick.variantId)?.name : undefined;
  const options = entry.optionGroups.flatMap((group) =>
    group.options.filter((option) => picked.has(option.id)).map((option) => option.name),
  );
  return [...(variant === undefined ? [] : [variant]), ...options].join(' + ');
}

function toSuggestion<I>(entry: SuggestableEntry<I>, pick: SuggestionPick, key: string): Suggestion<I> {
  const named = entry.combinations.find(
    (combination) =>
      combination.lineName !== undefined &&
      combination.lineName.one.trim() !== '' &&
      pickKey(entry, combination) === key,
  );
  const resolved = resolveIllustration(entry, {
    ...(pick.variantId === undefined
      ? entry.variants[0] === undefined
        ? {}
        : { variantId: entry.variants[0].id }
      : { variantId: pick.variantId }),
    optionIds: pick.optionIds,
  });
  return {
    ...pick,
    label: named?.lineName?.one.trim() ?? pickLabel(entry, pick),
    ...(resolved.level === 'placeholder' ? {} : { illustration: resolved.illustration }),
  };
}

/**
 * The entry's suggestions, best first (see the module's comment). `counts` are tonight's picks of this entry; the
 * same pick may appear more than once (they add up), and picks that are no longer whole or on sale are skipped.
 */
export function suggestCombinations<I>(entry: SuggestableEntry<I>, counts: Iterable<PickCount>): Suggestion<I>[] {
  const tallied = new Map<string, { pick: SuggestionPick; units: number; orders: number }>();
  for (const count of counts) {
    const pick = wholePick(entry, count);
    if (pick === undefined) continue;
    const key = pickKey(entry, pick);
    const current = tallied.get(key);
    tallied.set(key, {
      pick,
      units: (current?.units ?? 0) + count.units,
      orders: (current?.orders ?? 0) + count.orders,
    });
  }
  const ranked = [...tallied.entries()]
    .filter(([, tally]) => tally.orders >= SUGGESTION_MIN_ORDERS)
    .sort(([keyA, a], [keyB, b]) => {
      if (a.units !== b.units) return b.units - a.units;
      if (a.orders !== b.orders) return b.orders - a.orders;
      return keyA.localeCompare(keyB);
    });

  const result: Suggestion<I>[] = [];
  const used = new Set<string>();
  const add = (pick: SuggestionPick, key: string): void => {
    if (result.length >= MAX_SUGGESTIONS || used.has(key)) return;
    used.add(key);
    result.push(toSuggestion(entry, pick, key));
  };
  for (const [key, tally] of ranked) add(tally.pick, key);
  for (const combination of entry.combinations) {
    const pick = wholePick(entry, combination);
    if (pick !== undefined) add(pick, pickKey(entry, pick));
  }
  return result;
}
