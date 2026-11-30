import { isSuggestionPicked, type OptionId, type VariantId, wholePick } from '@comandes/domain';

import type { MenuEntry, MenuSuggestion } from './api/index.ts';

/**
 * The product sheet's «Suggeriments» (domain.md › Menu entry › Suggestions): whole picks the menu offers in one tap,
 * best first, e.g. «Gintònic». The server works them out; the sheet drops any that stopped being on sale since the
 * menu was read (an option sold out on the stream).
 */
export function sheetSuggestions(entry: MenuEntry): MenuSuggestion[] {
  return (entry.suggestions ?? []).filter((suggestion) => wholePick(entry, suggestion) !== undefined);
}

/** What the sheet keeps: the variant and the picks per option group. */
export interface SheetPicks {
  readonly variantId: VariantId | undefined;
  readonly picks: Record<string, OptionId[]>;
}

export interface SuggestionApplied extends SheetPicks {
  /** The variant and options it picked that weren't picked before: their chips pop. */
  readonly newlyPicked: ReadonlySet<string>;
}

/** One tap on a suggestion: its variant (when it names one) and exactly its options, each in its group. */
export function applySuggestion(entry: MenuEntry, current: SheetPicks, suggestion: MenuSuggestion): SuggestionApplied {
  const wanted = new Set<string>(suggestion.optionIds);
  const variantId =
    suggestion.variantId !== undefined && entry.variants.some((variant) => variant.id === suggestion.variantId)
      ? suggestion.variantId
      : current.variantId;
  const picks = Object.fromEntries(
    entry.optionGroups.map((group) => [
      group.id,
      group.options.filter((option) => wanted.has(option.id)).map((option) => option.id),
    ]),
  );
  const before = new Set<string>(Object.values(current.picks).flat());
  const newlyPicked = new Set<string>(suggestion.optionIds.filter((id) => !before.has(id)));
  if (variantId !== undefined && variantId !== current.variantId) newlyPicked.add(variantId);
  return { variantId, picks, newlyPicked };
}

/** Whether what's picked now is this suggestion: its chip shows pressed. */
export function suggestionPicked(entry: MenuEntry, current: SheetPicks, suggestion: MenuSuggestion): boolean {
  return isSuggestionPicked(entry, suggestion, {
    ...(current.variantId === undefined ? {} : { variantId: current.variantId }),
    optionIds: Object.values(current.picks).flat(),
  });
}
