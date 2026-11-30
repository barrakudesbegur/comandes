import { CATEGORY_TONES, type CategoryTone } from '@comandes/domain';
import type { Colors } from '@comandes/theme';

/**
 * Product cards take their category's colour (design/theme/README.md › Colour): mint for soft drinks and water, butter
 * for beer and wine, lilac for combinats and shots, peach for food, rose for bingo cards and tokens. Sold-out or
 * unavailable cards are `off`.
 */
export type CardTone = CategoryTone | 'off';

const toneColor: Readonly<Record<CardTone, keyof Colors>> = {
  drink: 'catDrink',
  beer: 'catBeer',
  mix: 'catMix',
  food: 'catFood',
  card: 'catCard',
  off: 'catOff',
};

export function cardColor(colors: Colors, tone: CardTone): string {
  return colors[toneColor[tone]];
}

export function isCategoryTone(value: unknown): value is CategoryTone {
  return typeof value === 'string' && (CATEGORY_TONES as readonly string[]).includes(value);
}

/** Words that give a category's tone away, for categories saved before the catalog editor set one. */
const hints: readonly (readonly [CategoryTone, RegExp])[] = [
  ['beer', /cerves|beer|clara|\bvins?\b|wine/iu],
  ['mix', /combinat|cubata|xarrup|chupito|shot|copa|redbull|red-bull/iu],
  ['card', /cartr|fitx|token|quina|bingo/iu],
  ['food', /menjar|food|pizza|xips|patates|crispetes|fruits|entrepà/iu],
  ['drink', /refresc|aigua|water|soft|drink|beguda/iu],
];

/**
 * A category's tone: its own `tone` when the API sends one, else a guess from its icon and name, else a stable pick
 * by position so neighbouring categories still differ.
 */
export function categoryTone(
  category: { readonly tone?: unknown; readonly name: string; readonly icon?: { readonly url: string } },
  index = 0,
): CategoryTone {
  if (isCategoryTone(category.tone)) return category.tone;
  const text = `${category.icon?.url ?? ''} ${category.name}`;
  for (const [tone, pattern] of hints) if (pattern.test(text)) return tone;
  return CATEGORY_TONES[index % CATEGORY_TONES.length] ?? 'drink';
}
