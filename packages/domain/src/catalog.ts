import type { CategoryTone } from './enums.ts';
import type {
  CategoryId,
  CombinationId,
  MemberId,
  OptionGroupId,
  OptionId,
  ProductId,
  PurchasePriceId,
  VariantId,
} from './ids.ts';
import type { LineName } from './line-name.ts';
import type { Illustration } from './menu.ts';
import type { Cents } from './money.ts';
import type { Timestamp } from './order.ts';
import type { ValidationIssue } from './problems.ts';
import { err, ok, type Result } from './result.ts';
import type { VatRate } from './vat.ts';

/**
 * The catalog: every product the association sells or has sold, shared by all events, with default prices. The
 * prices charged come from each event's menu entries, copied from these defaults and then edited per event.
 */
export interface CatalogVariant {
  readonly id: VariantId;
  readonly name: string;
  readonly defaultPriceCents: Cents;
  readonly illustration?: Illustration;
  /** What one of it is called on orders, when it names the pick (line-name.ts): «Estrella» / «Estrelles». */
  readonly lineName?: LineName;
  /** `false`: members only, hidden from customers (ADR 0019). Absent: customers see it. Flows to the menus. */
  readonly customerVisible?: boolean;
}

export interface CatalogOption {
  readonly id: OptionId;
  readonly name: string;
  readonly defaultPriceDeltaCents: Cents;
  readonly illustration?: Illustration;
  /** What one of a pick with it is called on orders (line-name.ts): «Combinat de rom» / «Combinats de rom». */
  readonly lineName?: LineName;
  /** `false`: members only, hidden from customers (ADR 0019). Absent: customers see it. Flows to the menus. */
  readonly customerVisible?: boolean;
}

export interface CatalogOptionGroup {
  readonly id: OptionGroupId;
  readonly name: string;
  readonly min: number;
  /** No `max` means no limit. */
  readonly max?: number;
  readonly options: readonly CatalogOption[];
}

export interface CatalogCombination {
  readonly id: CombinationId;
  readonly variantId?: VariantId;
  readonly optionIds: readonly OptionId[];
  readonly illustration: Illustration;
  /**
   * E.g. «Gintònic» / «Gintònics»: what the pick is called on orders (line-name.ts), and its singular is the
   * suggestion's label. Without one, the label is made from the picks' names.
   */
  readonly lineName?: LineName;
}

export interface PurchasePrice {
  readonly id: PurchasePriceId;
  readonly amountCents: Cents;
  readonly from: Timestamp;
  readonly setBy: MemberId;
}

export interface Product {
  readonly id: ProductId;
  readonly name: string;
  readonly description?: string;
  readonly categoryId: CategoryId;
  readonly alcohol: boolean;
  readonly defaultVatRate: VatRate;
  /** `false`: members only (ADR 0019). The default for its new menu entries, which then keep their own. */
  readonly customerVisible: boolean;
  readonly allowNotes: boolean;
  readonly archived: boolean;
  readonly variants: readonly CatalogVariant[];
  readonly optionGroups: readonly CatalogOptionGroup[];
  readonly combinations: readonly CatalogCombination[];
  readonly illustration?: Illustration;
  /** What one of it is called on orders when nothing more specific names the pick; else its name (line-name.ts). */
  readonly lineName?: LineName;
  /**
   * Its card's colour family, when not its category's: Birra keeps beer's butter inside «Begudes». Flows to its menu
   * entries like its name.
   */
  readonly tone?: CategoryTone;
}

/** The current purchase price: the latest entry by `from`. */
export function currentPurchasePrice(history: readonly PurchasePrice[], at?: Timestamp): PurchasePrice | undefined {
  let latest: PurchasePrice | undefined;
  for (const entry of history) {
    if (at !== undefined && entry.from > at) continue;
    if (latest === undefined || entry.from > latest.from) latest = entry;
  }
  return latest;
}

/** What a product must keep true: at least one variant, sensible min/max per group, combinations that point inside. */
export function validateProduct(
  product: Pick<Product, 'variants' | 'optionGroups' | 'combinations'>,
): Result<void, readonly ValidationIssue[]> {
  const issues: ValidationIssue[] = [];
  if (product.variants.length === 0) issues.push({ path: ['variants'], message: 'At least one variant' });
  const optionIds = new Set<OptionId>();
  for (const [index, group] of product.optionGroups.entries()) {
    const path = ['optionGroups', index];
    if (!Number.isSafeInteger(group.min) || group.min < 0) {
      issues.push({ path: [...path, 'min'], message: 'At least 0' });
    }
    if (group.max !== undefined && (!Number.isSafeInteger(group.max) || group.max < 1)) {
      issues.push({ path: [...path, 'max'], message: 'At least 1' });
    }
    if (group.max !== undefined && group.min > group.max) {
      issues.push({ path: [...path, 'min'], message: 'More than max' });
    }
    if (group.min > group.options.length) issues.push({ path: [...path, 'min'], message: 'More than the options' });
    for (const option of group.options) {
      if (optionIds.has(option.id)) issues.push({ path: [...path, 'options'], message: `Option ${option.id} twice` });
      optionIds.add(option.id);
    }
  }
  const variantIds = new Set(product.variants.map((variant) => variant.id));
  for (const [index, combination] of product.combinations.entries()) {
    const path = ['combinations', index];
    if (combination.variantId === undefined && combination.optionIds.length === 0) {
      issues.push({ path, message: 'Needs a variant or options' });
    }
    if (combination.variantId !== undefined && !variantIds.has(combination.variantId)) {
      issues.push({ path: [...path, 'variantId'], message: 'Unknown variant' });
    }
    if (combination.optionIds.some((id) => !optionIds.has(id))) {
      issues.push({ path: [...path, 'optionIds'], message: 'Unknown option' });
    }
  }
  return issues.length === 0 ? ok(undefined) : err(issues);
}
