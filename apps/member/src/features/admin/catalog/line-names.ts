import { MAX_LINE_NAME_LENGTH } from '@comandes/contract';
import {
  resolveLineName,
  suggestPlural,
  type CombinationId,
  type IllustrationPick,
  type LineName,
  type NamedEntry,
  type OptionGroupId,
  type OptionId,
  type PickName,
  type VariantId,
} from '@comandes/domain';

import type { ProductDraft } from './draft.ts';

/**
 * The product editor's line names (ADR 0011, «Nom a la comanda»), free of React Native so they're tested in Node.
 *
 * Each name has a singular and a plural. The plural follows `suggestPlural(singular)` until the manager types one
 * (Upserve fills its kitchen and receipt names from the item's name the same way, and each stays editable); it's
 * theirs from then on. A plural cleared by hand goes back to following the singular. Empty means none: the pick falls
 * back to the next level, as `resolveLineName` does, and the field's placeholder shows what that reads.
 */
export interface LineNameDraft {
  readonly one: string;
  readonly other: string;
  /** Whether the plural is the manager's own; until then it's `suggestPlural(one)`. */
  readonly otherTouched: boolean;
  /** Whether the editor wrote the plural and the manager hasn't seen it saved yet: marked «Suggerit, revisa-ho». */
  readonly suggested: boolean;
}

/** The product's own: prefilled from the product's name, and following it while the two are the same. */
export interface ProductLineNameDraft extends LineNameDraft {
  readonly followsName: boolean;
}

export const NO_LINE_NAME: LineNameDraft = { one: '', other: '', otherTouched: false, suggested: false };

/** A saved name in the editor: its plural counts as the manager's when it isn't what the rule would suggest. */
export function lineNameDraftOf(name: LineName | undefined): LineNameDraft {
  if (name === undefined) return NO_LINE_NAME;
  return { one: name.one, other: name.other, otherTouched: name.other !== suggestPlural(name.one), suggested: false };
}

/**
 * The product's name in the editor. A product with none is prefilled from its name, with a suggested plural for the
 * manager to check: saving keeps it, so «2 Birres» reads instead of «2 × Birra».
 */
export function productLineNameOf(productName: string, name: LineName | undefined): ProductLineNameDraft {
  if (name === undefined) return { ...withSingular(NO_LINE_NAME, productName), followsName: true };
  return { ...lineNameDraftOf(name), followsName: name.one === productName };
}

/** Typing the singular: the plural follows it while it's still the suggestion. */
export function withSingular<D extends LineNameDraft>(draft: D, one: string): D {
  if (draft.otherTouched) return { ...draft, one };
  const other = one.trim() === '' ? '' : suggestPlural(one);
  return { ...draft, one, other, suggested: other !== '' };
}

/** Typing the plural: it's the manager's from now on, unless they clear it. */
export function withPlural<D extends LineNameDraft>(draft: D, other: string): D {
  return { ...draft, other, otherTouched: other.trim() !== '', suggested: false };
}

/** Renaming the product renames its line name too, while that still follows it. */
export function withProductName(draft: ProductDraft, name: string): ProductDraft {
  if (!draft.lineName.followsName) return { ...draft, name };
  return { ...draft, name, lineName: { ...withSingular(draft.lineName, name), followsName: true } };
}

/** Typing the product's singular: it follows the product's name again only when it's the same. */
export function withProductSingular(draft: ProductDraft, one: string): ProductDraft {
  return { ...draft, lineName: { ...withSingular(draft.lineName, one), followsName: one === draft.name } };
}

export type LineNameProblem = 'needBoth' | 'tooLong';

/** A draft name to save: trimmed, none when both are empty, both needed when either is set, at most 60 each. */
export function readLineName(
  draft: LineNameDraft,
): { readonly lineName: LineName | undefined } | { readonly problem: LineNameProblem } {
  const one = draft.one.trim();
  const other = draft.other.trim();
  if (one === '' && other === '') return { lineName: undefined };
  if (one === '' || other === '') return { problem: 'needBoth' };
  if (one.length > MAX_LINE_NAME_LENGTH || other.length > MAX_LINE_NAME_LENGTH) return { problem: 'tooLong' };
  return { lineName: { one, other } };
}

/** The name as previews show it while it's typed: none without a singular; a missing plural reads as the singular. */
export function shownLineName(draft: LineNameDraft): LineName | undefined {
  const one = draft.one.trim();
  if (one === '') return undefined;
  const other = draft.other.trim();
  return { one, other: other === '' ? one : other };
}

/** «1 Estrella · 2 Estrelles», or «1 Coca-Cola · 2 × Coca-Cola» for a name with no plural of its own. */
export function lineNameSample(name: LineName): string {
  const two = name.other === name.one ? `2 × ${name.one}` : `2 ${name.other}`;
  return `1 ${name.one} · ${two}`;
}

/** Whose name it is. */
export type NameTarget =
  | { readonly kind: 'product' }
  | { readonly kind: 'variant'; readonly id: VariantId }
  | { readonly kind: 'option'; readonly id: OptionId }
  | { readonly kind: 'combination'; readonly id: CombinationId };

function named(draft: LineNameDraft, skip: boolean): { readonly lineName?: LineName } {
  const shown = skip ? undefined : shownLineName(draft);
  return shown === undefined ? {} : { lineName: shown };
}

/** The draft as the domain's rule reads it, optionally without one target's own name. */
export function namedEntryOf(draft: ProductDraft, without?: NameTarget): NamedEntry {
  const skips = (kind: NameTarget['kind'], id?: string): boolean =>
    without?.kind === kind && (without.kind === 'product' || without.id === id);
  return {
    name: draft.name.trim(),
    ...named(draft.lineName, skips('product')),
    variants: draft.variants.map((variant) => ({
      id: variant.id,
      name: variant.name.trim(),
      ...named(variant.lineName, skips('variant', variant.id)),
    })),
    optionGroups: draft.groups.map((group) => ({
      options: group.options.map((option) => ({
        id: option.id,
        name: option.name.trim(),
        ...named(option.lineName, skips('option', option.id)),
      })),
    })),
    combinations: draft.combos.map((combo) => ({
      ...(combo.variantId === undefined ? {} : { variantId: combo.variantId }),
      optionIds: combo.optionIds,
      ...named(combo.lineName, skips('combination', combo.id)),
    })),
  };
}

/** What a pick on the draft reads as, by the domain's rule. */
export function previewName(draft: ProductDraft, pick: IllustrationPick): PickName {
  return resolveLineName(namedEntryOf(draft), pick);
}

/**
 * What the target's pick reads as when its own name is empty: the placeholder of its fields. A variant alone; an
 * option with no variant (or the only one); a combination's own picks.
 */
export function fallbackName(draft: ProductDraft, target: NameTarget): PickName {
  const entry = namedEntryOf(draft, target);
  const only = draft.variants.length === 1 ? draft.variants[0]?.id : undefined;
  switch (target.kind) {
    case 'product':
      return resolveLineName(entry, { optionIds: [] });
    case 'variant':
      return resolveLineName(entry, { variantId: target.id, optionIds: [] });
    case 'option':
      return resolveLineName(entry, { ...(only === undefined ? {} : { variantId: only }), optionIds: [target.id] });
    case 'combination': {
      const combo = draft.combos.find((candidate) => candidate.id === target.id);
      const variantId = combo?.variantId ?? only;
      return resolveLineName(entry, {
        ...(variantId === undefined ? {} : { variantId }),
        optionIds: combo?.optionIds ?? [],
      });
    }
  }
}

/** Whether a name is empty, so its pick falls back. */
export function isUnnamed(draft: LineNameDraft): boolean {
  return draft.one.trim() === '' && draft.other.trim() === '';
}

/** The variants that read as just the product: unnamed, on a product with several. */
export function plainVariants(draft: ProductDraft): readonly VariantId[] {
  if (draft.variants.length < 2) return [];
  return draft.variants
    .filter(
      (variant) =>
        isUnnamed(variant.lineName) && fallbackName(draft, { kind: 'variant', id: variant.id }).level === 'product',
    )
    .map((variant) => variant.id);
}

/** Starts that take «d'» in Catalan: a vowel or an h and a vowel, but not a semivowel i or u before a vowel. */
function elides(word: string): boolean {
  const lower = word.toLowerCase();
  if (/^h?[iuïü][aeiouàèéíòóú]/u.test(lower)) return false;
  return /^h?[aeiouàèéíïòóúü]/u.test(lower);
}

/**
 * «Bikini» and «Pernil» → «Bikini de pernil»; «Entrepà» and «Hamburguesa» → «Entrepà d'hamburguesa». A pick's name
 * goes lowercase only when its first letter is its only capital, so a brand keeps them: «Refresc» and «Coca-Cola» →
 * «Refresc de Coca-Cola».
 */
export function ofPhrase(head: string, part: string): string {
  const name = part.trim();
  const rest = name.slice(1);
  const lowered = /\p{Lu}/u.test(rest) ? name : name.charAt(0).toLowerCase() + rest;
  return `${head.trim()} ${elides(lowered) ? "d'" : 'de '}${lowered}`;
}

/** Which picks a fill names: every variant, or one option group's options. */
export type FillScope = { readonly kind: 'variants' } | { readonly kind: 'group'; readonly id: OptionGroupId };

/**
 * How a fill names each pick: `of`, «<product> de <pick>» (Bikini: «Bikini de pernil»); `own`, the pick's own name
 * (Birra: «Estrella», Refresc: «Coca-Cola»), for lists of brands and kinds that read alone.
 */
export type FillHow = 'of' | 'own';

function filledName(name: LineName): LineNameDraft {
  return { ...name, otherTouched: name.other !== suggestPlural(name.one), suggested: true };
}

/** The product's name a fill starts from: its line name, or else its name. */
function fillHead(draft: ProductDraft): LineName | undefined {
  const shown = shownLineName(draft.lineName);
  if (shown !== undefined) return shown;
  const name = draft.name.trim();
  return name === '' ? undefined : { one: name, other: suggestPlural(name) };
}

/** What a fill would name a pick, or nothing without a product name to start from. */
function fillFor(draft: ProductDraft, how: FillHow): ((part: string) => LineNameDraft) | undefined {
  if (how === 'own') {
    return (part) => {
      const one = part.trim();
      return filledName({ one, other: suggestPlural(one) });
    };
  }
  const head = fillHead(draft);
  if (head === undefined) return undefined;
  return (part) => filledName({ one: ofPhrase(head.one, part), other: ofPhrase(head.other, part) });
}

/** How many picks in the scope a fill would name: the unnamed ones that have a name of their own. */
export function fillableCount(draft: ProductDraft, scope: FillScope, how: FillHow = 'of'): number {
  if (fillFor(draft, how) === undefined) return 0;
  const rows =
    scope.kind === 'variants' ? draft.variants : (draft.groups.find((group) => group.id === scope.id)?.options ?? []);
  return rows.filter((row) => isUnnamed(row.lineName) && row.name.trim() !== '').length;
}

/**
 * One tap to name a whole list: every unnamed pick in the scope gets «<product> de <pick>» (Pernil, Formatge… →
 * «Bikini de pernil», «Bikini de formatge»…, in plural from the product's own), or its own name with a suggested
 * plural («Estrella» / «Estrelles»). Names already set stay.
 */
export function filledFromProduct(draft: ProductDraft, scope: FillScope, how: FillHow = 'of'): ProductDraft {
  const fillName = fillFor(draft, how);
  if (fillName === undefined) return draft;
  const fill = <R extends { readonly name: string; readonly lineName: LineNameDraft }>(row: R): R =>
    isUnnamed(row.lineName) && row.name.trim() !== '' ? { ...row, lineName: fillName(row.name) } : row;
  if (scope.kind === 'variants') return { ...draft, variants: draft.variants.map(fill) };
  return {
    ...draft,
    groups: draft.groups.map((group) =>
      group.id === scope.id ? { ...group, options: group.options.map(fill) } : group,
    ),
  };
}
