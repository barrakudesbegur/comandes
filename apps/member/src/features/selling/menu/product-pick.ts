import {
  cents,
  DEFAULT_VAT_RATE,
  MAX_LINE_QUANTITY,
  MAX_NOTE_LENGTH,
  multiplyCents,
  priceMenuEntryLine,
  isSuggestionPicked,
  resolveIllustration,
  resolveLineName,
  wholePick,
  type Cents,
  type Illustration,
  type LineName,
  type MenuEntry,
  type MenuOptionGroup,
  type OptionGroupId,
  type OptionId,
  type Suggestion,
  type SuggestionPick,
  type VariantId,
  type VatRate,
} from '@comandes/domain';

import { menuLineKey, type MenuCartLine } from '../cart/cart.ts';
import { s } from '../strings.ts';
import { pickShortage, shortageMessage } from './stock.ts';

/**
 * The product sheet's state (screens.md › Nova › product sheet): a variant, the options per group with their min and
 * max, a quantity, and a note when the entry takes one. Pure, so the rules are unit tested; ProductSheet.tsx draws it.
 * Prices and checks are the domain's (`priceMenuEntryLine`), the ones the server runs.
 */
export interface ProductPick {
  readonly variantId: VariantId;
  readonly optionIds: readonly OptionId[];
  readonly quantity: number;
  readonly note: string;
}

export function pickFromLine({ variantId, optionIds, quantity, note }: MenuCartLine): ProductPick {
  return { variantId, optionIds, quantity, note: note ?? '' };
}

/** A group with exactly one pick is a radio: picking another replaces it. */
export function isRadio(group: Pick<MenuOptionGroup, 'min' | 'max'>): boolean {
  return group.max === 1;
}

/**
 * Where the sheet starts: the first variant on sale (its stock item not run out), and for each «tria'n 1» group its
 * first option on sale, so the common case is one tap on «Afegir». Groups with several picks or none required start
 * empty.
 */
export function initialPick(entry: MenuEntry): ProductPick {
  const variantId = (entry.variants.find((variant) => variant.soldOut !== true) ?? entry.variants[0])?.id;
  if (variantId === undefined) throw new Error(`Menu entry ${entry.id} has no variant`);
  const optionIds: OptionId[] = [];
  for (const group of entry.optionGroups) {
    if (group.min === 1 && isRadio(group)) {
      const first = group.options.find((option) => !option.soldOut);
      if (first !== undefined) optionIds.push(first.id);
    }
  }
  return { variantId, optionIds, quantity: 1, note: '' };
}

export function pickVariant(pick: ProductPick, variantId: VariantId): ProductPick {
  return { ...pick, variantId };
}

/** Whether a variant can be picked: one whose stock item ran out can't (the sheet plays the warning haptic). */
export function variantOnSale(entry: MenuEntry, variantId: VariantId): boolean {
  return entry.variants.find((variant) => variant.id === variantId)?.soldOut !== true;
}

export type ToggleResult =
  | { readonly kind: 'changed'; readonly pick: ProductPick }
  /** The group already has its maximum: nothing changed (the sheet plays the warning haptic). */
  | { readonly kind: 'atMax'; readonly max: number }
  | { readonly kind: 'soldOut' };

/** Picks or unpicks an option. In a radio group it replaces the pick; elsewhere it refuses to go past the max. */
export function toggleOption(
  entry: MenuEntry,
  pick: ProductPick,
  groupId: OptionGroupId,
  optionId: OptionId,
): ToggleResult {
  const group = entry.optionGroups.find((candidate) => candidate.id === groupId);
  const option = group?.options.find((candidate) => candidate.id === optionId);
  if (group === undefined || option === undefined) return { kind: 'changed', pick };
  const inGroup = new Set(group.options.map((candidate) => candidate.id));
  const picked = pick.optionIds.includes(optionId);
  if (picked) {
    // A required radio stays picked: tapping it again does nothing.
    if (isRadio(group) && group.min >= 1) return { kind: 'changed', pick };
    return { kind: 'changed', pick: { ...pick, optionIds: pick.optionIds.filter((id) => id !== optionId) } };
  }
  if (option.soldOut) return { kind: 'soldOut' };
  if (isRadio(group)) {
    return {
      kind: 'changed',
      pick: { ...pick, optionIds: [...pick.optionIds.filter((id) => !inGroup.has(id)), optionId] },
    };
  }
  const count = pick.optionIds.filter((id) => inGroup.has(id)).length;
  if (group.max !== undefined && count >= group.max) return { kind: 'atMax', max: group.max };
  return { kind: 'changed', pick: { ...pick, optionIds: [...pick.optionIds, optionId] } };
}

// Suggestions ------------------------------------------------------------------------------------------------------

/**
 * The «Suggeriments» chips: the server's suggestions (domain.md › Menu entry › Suggestions), best first, less any that
 * stopped being a whole pick on sale since the menu was read (an option sold out over the socket).
 */
export function sheetSuggestions(entry: MenuEntry): readonly Suggestion<Illustration>[] {
  return (entry.suggestions ?? []).filter((suggestion) => wholePick(entry, suggestion) !== undefined);
}

/** Whether what's picked now is this suggestion: its chip shows selected. */
export function isPickedSuggestion(entry: MenuEntry, pick: ProductPick, suggestion: SuggestionPick): boolean {
  return isSuggestionPicked(entry, suggestion, pick);
}

export interface SuggestionApplied {
  readonly pick: ProductPick;
  /** The variant and options it picked that weren't picked before: their chips pop. */
  readonly newlyPicked: ReadonlySet<string>;
}

/**
 * One tap on a suggestion picks all of it at once: its variant (when it names one) and exactly its options. The
 * quantity and the note stay. Picking by hand afterwards works as always.
 */
export function applySuggestion(entry: MenuEntry, pick: ProductPick, suggestion: SuggestionPick): SuggestionApplied {
  const variantId =
    suggestion.variantId !== undefined && entry.variants.some((variant) => variant.id === suggestion.variantId)
      ? suggestion.variantId
      : pick.variantId;
  const next: ProductPick = { ...pick, variantId, optionIds: [...suggestion.optionIds] };
  const before = new Set<string>(pick.optionIds);
  const newlyPicked = new Set<string>(next.optionIds.filter((id) => !before.has(id)));
  if (variantId !== pick.variantId) newlyPicked.add(variantId);
  return { pick: next, newlyPicked };
}

/** A product sheet opening on a menu older than this reads it again: suggestions only change when it's read. */
export const SHEET_MENU_MAX_AGE_MS = 2 * 60_000;

export function sheetMenuIsOld(updatedAtMs: number, nowMs: number): boolean {
  return nowMs - updatedAtMs >= SHEET_MENU_MAX_AGE_MS;
}

export function setQuantity(pick: ProductPick, quantity: number): ProductPick {
  return { ...pick, quantity: Math.min(MAX_LINE_QUANTITY, Math.max(1, Math.round(quantity))) };
}

export function setNote(pick: ProductPick, note: string): ProductPick {
  return { ...pick, note: note.slice(0, MAX_NOTE_LENGTH) };
}

/** The hint after a group's name: «tria'n 1», «fins a 3», «opcional». */
export function groupHint(group: Pick<MenuOptionGroup, 'min' | 'max'>): string {
  const { min, max } = group;
  if (max !== undefined && min === max) return min === 1 ? s.product.pickOne : s.product.pickExactly(min);
  if (min === 0 && max !== undefined) return max === 1 ? s.product.optional : s.product.pickUpTo(max);
  if (min === 0) return s.product.optional;
  if (max !== undefined) return s.product.pickBetween(min, max);
  return s.product.pickAtLeast(min);
}

/** The groups that still need picks, in order. «Afegir» waits for them. */
export function missingGroups(entry: MenuEntry, pick: ProductPick): readonly MenuOptionGroup[] {
  const picked = new Set(pick.optionIds);
  return entry.optionGroups.filter(
    (group) => group.options.filter((option) => picked.has(option.id)).length < group.min,
  );
}

export interface PickPrice {
  readonly unitCents: Cents;
  readonly totalCents: Cents;
}

export type PickCheck =
  | { readonly ok: true; readonly line: MenuCartLine; readonly price: PickPrice }
  | { readonly ok: false; readonly message: string; readonly price: PickPrice | undefined };

function variantPrice(entry: MenuEntry, pick: ProductPick): PickPrice | undefined {
  const variant = entry.variants.find((candidate) => candidate.id === pick.variantId);
  if (variant === undefined) return undefined;
  const picked = new Set(pick.optionIds);
  let unit: number = variant.priceCents;
  for (const group of entry.optionGroups) {
    for (const option of group.options) if (picked.has(option.id)) unit += option.priceDeltaCents;
  }
  const unitCents = cents(unit);
  return { unitCents, totalCents: multiplyCents(unitCents, pick.quantity) };
}

/** The illustration these picks show, by the domain's rule (combination, option, variant, product, placeholder). */
export function pickIllustration(
  entry: MenuEntry,
  pick: Pick<ProductPick, 'variantId' | 'optionIds'>,
): Illustration | undefined {
  const resolved = resolveIllustration(entry, { variantId: pick.variantId, optionIds: pick.optionIds });
  return resolved.level === 'placeholder' ? undefined : resolved.illustration;
}

/** What one of these picks is called on the order (ADR 0011): the domain's rule, the same the API runs at placing. */
export function pickLineName(entry: MenuEntry, pick: Pick<ProductPick, 'variantId' | 'optionIds'>): LineName {
  return resolveLineName(entry, { variantId: pick.variantId, optionIds: pick.optionIds }).lineName;
}

/** «Fanta Taronja · «sense gel»»: the picks the line name doesn't say, in the menu's order, and the note. */
export function pickDetail(entry: MenuEntry, pick: Pick<ProductPick, 'variantId' | 'optionIds' | 'note'>): string {
  const { otherPicks } = resolveLineName(entry, { variantId: pick.variantId, optionIds: pick.optionIds });
  const note = pick.note.trim();
  return [...otherPicks, ...(note === '' ? [] : [`«${note}»`])].join(' · ');
}

/**
 * Checks the picks with the domain's rules and, if they're fine, the cart line they make. A message says what's
 * wrong in a few words («Falta triar: Amb què?»).
 */
export function checkPick(entry: MenuEntry, pick: ProductPick, defaultVatRate: VatRate): PickCheck {
  const price = variantPrice(entry, pick);
  const missing = missingGroups(entry, pick)[0];
  if (missing !== undefined) return { ok: false, message: s.product.missing(missing.name), price };
  // Shared stock: «Ja no queda Nestea», or more than the 3 left.
  const short = pickShortage(entry, pick);
  if (short !== undefined) return { ok: false, message: shortageMessage(short), price };
  const note = pick.note.trim();
  const priced = priceMenuEntryLine(
    entry,
    {
      kind: 'menuEntry',
      menuEntryId: entry.id,
      variantId: pick.variantId,
      optionIds: pick.optionIds,
      quantity: pick.quantity,
      ...(note === '' ? {} : { note }),
    },
    { channel: 'member', defaultVatRate, lineIndex: 0 },
  );
  if (!priced.ok) {
    const problem = priced.error;
    const message =
      problem.code === 'soldOut'
        ? s.menu.soldOut
        : problem.code === 'unavailable'
          ? s.menu.unavailable
          : problem.code === 'optionSoldOut'
            ? s.product.optionSoldOut
            : s.cart.lineChanged;
    return { ok: false, message, price };
  }
  const snapshot = priced.value;
  const illustration = pickIllustration(entry, pick);
  const line: MenuCartLine = {
    kind: 'menuEntry',
    key: menuLineKey({ menuEntryId: entry.id, variantId: pick.variantId, optionIds: pick.optionIds, note }),
    menuEntryId: entry.id,
    variantId: pick.variantId,
    optionIds: [...pick.optionIds],
    quantity: pick.quantity,
    ...(note === '' ? {} : { note }),
    lineName: pickLineName(entry, pick),
    detail: pickDetail(entry, pick),
    unitCents: snapshot.unitPriceCents,
    ...(entry.priceLabel === undefined ? {} : { priceLabel: entry.priceLabel }),
    ...(illustration === undefined ? {} : { illustration }),
    alcohol: entry.alcohol,
  };
  return { ok: true, line, price: { unitCents: snapshot.unitPriceCents, totalCents: snapshot.totalCents } };
}

/** The line one tap on a card adds: one of the first variant, with the sheet's default picks. */
export function quickPick(entry: MenuEntry, defaultVatRate: VatRate): PickCheck {
  return checkPick(entry, initialPick(entry), defaultVatRate);
}

/** The cart line one tap adds, or undefined when the entry can't be added as it is (sold out, nothing preselected). */
export function quickLine(entry: MenuEntry, defaultVatRate: VatRate = DEFAULT_VAT_RATE): MenuCartLine | undefined {
  const checked = quickPick(entry, defaultVatRate);
  return checked.ok ? checked.line : undefined;
}
