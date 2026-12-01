import { showsVariants, type MenuEntry, type MenuEntryId, type OptionId, type VariantId } from '@comandes/domain';

import type { ApiProblem } from '@/api';
import { t } from '@/strings';

import { s } from '../strings.ts';

/**
 * Shared stock as selling shows it (domain.md › Stock items): a variant or option linked to a stock item that ran out
 * is «Esgotat», and with 5 or fewer left it says «Queden N». The menu the API sends already has them (`soldOut`,
 * `remaining`); these rules read them. Pure, so they're unit tested (test/selling-stock.test.ts).
 */

/** What runs short in a pick: the variant or option and how many more of it can be ordered. */
export interface Shortage {
  readonly name: string;
  readonly remaining: number;
}

/** The variant's name as a customer says it: «Nestea» for Refresc · Nestea, the entry's own name with one variant. */
function variantName(entry: Pick<MenuEntry, 'name' | 'variants'>, variantId: VariantId | undefined): string {
  const variant = variantId === undefined ? undefined : entry.variants.find((candidate) => candidate.id === variantId);
  return variant !== undefined && showsVariants(entry) ? variant.name : entry.name;
}

/**
 * The first part of a pick that can't cover `quantity` more: its variant, then its options in the groups' order.
 * Undefined when it all fits (or the menu doesn't say how many are left).
 */
export function pickShortage(
  entry: MenuEntry,
  pick: { readonly variantId: VariantId; readonly optionIds: readonly OptionId[]; readonly quantity: number },
): Shortage | undefined {
  const variant = entry.variants.find((candidate) => candidate.id === pick.variantId);
  if (variant !== undefined) {
    const left = variant.soldOut === true ? 0 : variant.remaining;
    if (left !== undefined && pick.quantity > left) return { name: variantName(entry, variant.id), remaining: left };
  }
  const picked = new Set(pick.optionIds);
  for (const group of entry.optionGroups) {
    for (const option of group.options) {
      if (!picked.has(option.id)) continue;
      const left = option.soldOut ? 0 : option.remaining;
      if (left !== undefined && pick.quantity > left) return { name: option.name, remaining: left };
    }
  }
  return undefined;
}

/** «Ja no queda Nestea», «Només en queden 2: Nestea». */
export function shortageMessage(shortage: Shortage): string {
  return shortage.remaining === 0
    ? s.stock.noneLeft(shortage.name)
    : s.stock.onlyLeft(shortage.name, shortage.remaining);
}

/**
 * The toast for an order the API refused as sold out, naming what ran out from the menu as it is now: «Ja no queda
 * Nestea» (a variant's or an option's stock item), «Només en queden 2: Cervesa» (a limited entry). Undefined for any
 * other problem.
 */
export function soldOutMessage(
  problem: ApiProblem | undefined,
  entryOf: (id: MenuEntryId) => MenuEntry | undefined,
): string | undefined {
  if (problem === undefined) return undefined;
  if (problem.code === 'soldOut') {
    const entry = entryOf(problem.menuEntryId);
    if (entry === undefined) return t.errors.soldOut(problem.remaining);
    return shortageMessage({ name: variantName(entry, problem.variantId), remaining: problem.remaining });
  }
  if (problem.code === 'optionSoldOut') {
    const option = entryOf(problem.menuEntryId)
      ?.optionGroups.flatMap((group) => group.options)
      .find((candidate) => candidate.id === problem.optionId);
    const name = option?.name;
    if (name === undefined) return s.menu.soldOut;
    return shortageMessage({ name, remaining: problem.remaining ?? 0 });
  }
  return undefined;
}
