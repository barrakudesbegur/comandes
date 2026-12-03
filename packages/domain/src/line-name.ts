import type { OptionId, VariantId } from './ids.ts';
import type { IllustrationPick } from './illustration.ts';

/**
 * Line names (ADR 0011, domain.md › Catalog › Line names): what one of a pick is called on orders, in singular and
 * plural, so a line reads in one go: «Estrella» / «2 Estrelles», «Bikini de pernil», «Gintònic». The keys are CLDR's
 * plural categories; Catalan counts of 1 to 99 only use `one` and `other`.
 *
 * `other` equal to `one` means the name has no plural of its own: `countedLineName` then writes «2 × Patates xips».
 */
export interface LineName {
  readonly one: string;
  readonly other: string;
}

/** The parts of a menu entry (or catalog product) the rule looks at. */
export interface NamedEntry {
  /** The product's name: the line name when nothing more specific names it. */
  readonly name: string;
  readonly lineName?: LineName;
  readonly variants: readonly { readonly id: VariantId; readonly name: string; readonly lineName?: LineName }[];
  readonly optionGroups: readonly {
    readonly options: readonly { readonly id: OptionId; readonly name: string; readonly lineName?: LineName }[];
  }[];
  readonly combinations: readonly {
    readonly variantId?: VariantId;
    readonly optionIds: readonly OptionId[];
    readonly lineName?: LineName;
  }[];
}

/** Which level of the menu named a pick, from the most specific. */
export type LineNameLevel = 'combination' | 'option' | 'variant' | 'product';

export interface PickName {
  readonly lineName: LineName;
  /** The picks the name doesn't already say, in the menu's order: «Combinat de rom» + [«Fanta Taronja»]. */
  readonly otherPicks: readonly string[];
  readonly level: LineNameLevel;
}

/**
 * What a pick is called (ADR 0011). The most specific name wins, in the same order as illustrations
 * (`resolveIllustration`), each looked for on its own:
 * 1. a named combination whose variant and options are all among the picks; the one matching the most picks wins,
 *    and on a tie the first in the list;
 * 2. then a picked option with a name, in the option groups' order (and each group's option order);
 * 3. then the variant's name;
 * 4. then the product's line name, or else its name (with no plural of its own).
 *
 * `otherPicks` are the picks the name doesn't say: the variant (when the entry has several and the name isn't the
 * variant's or a combination's with it) and the options not in the naming combination or option.
 */
export function resolveLineName(entry: NamedEntry, pick: IllustrationPick): PickName {
  const picked = new Set(pick.optionIds);
  const variant = entry.variants.find((candidate) => candidate.id === pick.variantId);
  const showsVariant = entry.variants.length > 1 && variant !== undefined;

  const named = namingLevel(entry, pick, picked, variant);
  const otherPicks: string[] = [];
  if (showsVariant && !named.variant) otherPicks.push(variant.name);
  for (const group of entry.optionGroups) {
    for (const option of group.options) {
      if (picked.has(option.id) && !named.covers.has(option.id)) otherPicks.push(option.name);
    }
  }
  return { lineName: named.lineName, otherPicks, level: named.level };
}

interface Naming {
  readonly lineName: LineName;
  readonly level: LineNameLevel;
  /** The options the name already says. */
  readonly covers: ReadonlySet<OptionId>;
  /** Whether the name already says the variant. */
  readonly variant: boolean;
}

function namingLevel(
  entry: NamedEntry,
  pick: IllustrationPick,
  picked: ReadonlySet<OptionId>,
  variant: NamedEntry['variants'][number] | undefined,
): Naming {
  let best: (Naming & { readonly score: number }) | undefined;
  for (const combination of entry.combinations) {
    if (combination.lineName === undefined) continue;
    if (combination.variantId === undefined && combination.optionIds.length === 0) continue;
    if (combination.variantId !== undefined && combination.variantId !== pick.variantId) continue;
    if (!combination.optionIds.every((id) => picked.has(id))) continue;
    const score = combination.optionIds.length + (combination.variantId === undefined ? 0 : 1);
    if (best === undefined || score > best.score) {
      best = {
        lineName: combination.lineName,
        level: 'combination',
        covers: new Set(combination.optionIds),
        variant: combination.variantId !== undefined,
        score,
      };
    }
  }
  if (best !== undefined) return best;
  for (const group of entry.optionGroups) {
    for (const option of group.options) {
      if (picked.has(option.id) && option.lineName !== undefined) {
        return { lineName: option.lineName, level: 'option', covers: new Set([option.id]), variant: false };
      }
    }
  }
  if (variant?.lineName !== undefined) {
    return { lineName: variant.lineName, level: 'variant', covers: new Set(), variant: true };
  }
  return {
    lineName: entry.lineName ?? { one: entry.name, other: entry.name },
    level: 'product',
    covers: new Set(),
    variant: false,
  };
}

/** The parts of an order line (or cart line) the readers look at. Lines placed before ADR 0011 carry no name. */
export type NameableLine =
  | {
      readonly kind: 'menuEntry';
      readonly productName: string;
      readonly variantName?: string;
      readonly options: readonly { readonly name: string }[];
      readonly lineName?: LineName;
      readonly otherPicks?: readonly string[];
    }
  | { readonly kind: 'customAmount'; readonly description: string };

/**
 * What an order line is called: its snapshot's name, or for a line placed before line names, the product's name with
 * the variant and options as the other picks. A custom amount is called by its description.
 */
export function orderLineName(line: NameableLine): Omit<PickName, 'level'> {
  if (line.kind === 'customAmount') {
    return { lineName: { one: line.description, other: line.description }, otherPicks: [] };
  }
  if (line.lineName !== undefined) return { lineName: line.lineName, otherPicks: line.otherPicks ?? [] };
  return {
    lineName: { one: line.productName, other: line.productName },
    otherPicks: [...(line.variantName === undefined ? [] : [line.variantName]), ...line.options.map((o) => o.name)],
  };
}

/** The name for a count: `one` for 1, `other` for any other count. */
export function lineNameFor(quantity: number, name: LineName): string {
  return quantity === 1 ? name.one : name.other;
}

/**
 * A count and its name, the way a line reads: «Estrella», «2 Estrelles». A name with no plural of its own (`other`
 * equal to `one`) gets a times sign: «2 × Patates xips». One alone shows no number; write «1 Estrella» with
 * `lineNameFor` where a count is wanted (e.g. «Falta 1 Estrella»).
 */
export function countedLineName(quantity: number, name: LineName): string {
  if (quantity === 1) return name.one;
  return name.other === name.one ? `${String(quantity)} × ${name.one}` : `${String(quantity)} ${name.other}`;
}

/** Words that start the part of a name that stays as it is in the plural: «Bikini | de pernil». */
const KEEP_FROM = new Set(['de', 'del', 'dels', 'amb', 'i', 'a', 'al', 'als', 'per', 'sense', 'sobre', 'en']);

/**
 * Stressed endings that take -ns, losing the accent: «Cartró» → «Cartrons», «Entrepà» → «Entrepans». Others just take
 * -s («Cafè» → «Cafès», «Puré» → «Purés»), as do a few -à words («Sofà» → «Sofàs»), which the manager corrects.
 */
const STRESSED_TO_PLAIN: Readonly<Record<string, string>> = { à: 'a', ó: 'o', ò: 'o' };

/** The plural of one Catalan word, by the regular rules; a word already ending in -s, -x or -ç stays as it is. */
function pluralWord(word: string): string {
  const trailing = /[,.;:!?)]+$/u.exec(word)?.[0] ?? '';
  if (trailing !== '') return pluralWord(word.slice(0, word.length - trailing.length)) + trailing;
  const hyphen = word.lastIndexOf('-');
  if (hyphen !== -1) return word.slice(0, hyphen + 1) + pluralWord(word.slice(hyphen + 1));
  const lower = word.toLowerCase();
  const swap = (cut: number, ending: string): string => {
    const stem = word.slice(0, word.length - cut);
    const upper = word.slice(-1) === word.slice(-1).toUpperCase() && word.slice(-1) !== word.slice(-1).toLowerCase();
    return stem + (upper ? ending.toUpperCase() : ending);
  };
  if (/[sxç]$/u.test(lower)) return word;
  if (lower.endsWith('gua')) return swap(3, 'gües');
  if (lower.endsWith('qua')) return swap(3, 'qües');
  if (lower.endsWith('ca')) return swap(2, 'ques');
  if (lower.endsWith('ga')) return swap(2, 'gues');
  if (lower.endsWith('ça')) return swap(2, 'ces');
  if (lower.endsWith('ja')) return swap(2, 'ges');
  if (lower.endsWith('a')) return swap(1, 'es');
  const last = lower.slice(-1);
  if (/(sc|st|xt|sp)$/u.test(lower)) return swap(0, 'os');
  const plain = STRESSED_TO_PLAIN[last];
  if (plain !== undefined) return swap(1, `${plain}ns`);
  return `${word}s`;
}

/**
 * A plural to suggest while a manager types a line name (the editor prefills it; the manager checks it). Regular
 * Catalan rules on the first word and its lowercase adjectives, up to «de», «amb», «i»…: «Bikini de pernil» →
 * «Bikinis de pernil», «Cartró normal» → «Cartrons normals», «Aigua» → «Aigües», «Refresc» → «Refrescos»,
 * «Coca-Cola Zero» → «Coca-Coles Zero». Irregular words and some brands need the manager: «Vi» gives «Vis», not
 * «Vins»; «Red Bull» gives «Reds Bull».
 */
export function suggestPlural(singular: string): string {
  const words = singular.trim().split(/\s+/u);
  const keepAt = words.findIndex((word, index) => {
    const lower = word.toLowerCase();
    return index > 0 && (KEEP_FROM.has(lower) || /^[dl][’']/u.test(lower));
  });
  const end = keepAt === -1 ? words.length : keepAt;
  // The first word, and the lowercase words after it (its adjectives); a capitalised one is part of a brand.
  const plural = (word: string, index: number): boolean => index === 0 || (index < end && word === word.toLowerCase());
  return words.map((word, index) => (plural(word, index) ? pluralWord(word) : word)).join(' ');
}
