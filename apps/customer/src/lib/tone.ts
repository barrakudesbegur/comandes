import type { CategoryTone } from '@comandes/domain';

import type { Category, MenuEntry } from './api/index.ts';

/** Guesses from a category's name, for menus whose categories have no `tone` yet. */
const NAME_TONES: readonly (readonly [RegExp, CategoryTone])[] = [
  [/cervesa|cerveses|vi\b|vins|clara/iu, 'beer'],
  [/combinat|cubata|xarrup|cocktail|còctel|copa/iu, 'mix'],
  [/menjar|picar|pizza|entrepà|snack/iu, 'food'],
  [/cartr|fitx|quina|bingo/iu, 'card'],
  [/begud|refresc|aigua/iu, 'drink'],
];

/**
 * The colour family of a product card (`--cat-*`): the product's own `tone` (Birra's butter inside «Begudes»), else
 * the category's `tone`, else a guess from its name. Without a tone of its own, within drinks an entry with alcohol
 * takes the butter of beer and wine, as in the mockups (Aigua mint, Cervesa butter).
 */
export function entryTone(entry: Pick<MenuEntry, 'alcohol' | 'tone'>, category: Category | undefined): CategoryTone {
  if (entry.tone !== undefined) return entry.tone;
  const tone = category?.tone ?? NAME_TONES.find(([pattern]) => pattern.test(category?.name ?? ''))?.[1] ?? 'mix';
  return tone === 'drink' && entry.alcohol ? 'beer' : tone;
}

export function categoryTone(category: Category): CategoryTone {
  return category.tone ?? NAME_TONES.find(([pattern]) => pattern.test(category.name))?.[1] ?? 'mix';
}

/** The CSS variable of a tone: `var(--cat-beer)`. */
export function toneVar(tone: CategoryTone): string {
  return `var(--cat-${tone})`;
}
