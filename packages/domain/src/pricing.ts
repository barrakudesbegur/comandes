import { giveAwayIssue } from './collaborators.ts';
import type { GiveAwayReason, OrderChannel } from './enums.ts';
import type {
  CollaboratorId,
  MemberId,
  MenuEntryId,
  OptionGroupId,
  OptionId,
  ProductId,
  StationId,
  VariantId,
} from './ids.ts';
import { resolveIllustration } from './illustration.ts';
import { type LineName, resolveLineName } from './line-name.ts';
import {
  availabilityFor,
  type Illustration,
  isCustomerVisible,
  isOnSale,
  type MenuEntry,
  showsVariants,
} from './menu.ts';
import { type Cents, cents, multiplyCents, sumCents } from './money.ts';
import type { DomainProblem, PriceChangedLine } from './problems.ts';
import { err, ok, type Result } from './result.ts';
import {
  claimedQuantities,
  lineStockClaims,
  reserveStockItems,
  type StockClaim,
  type StockItemChange,
  type StockItemLookup,
  type StockItemQuantity,
} from './stock-items.ts';
import { reserveStock, type StockChange, type StockRequest } from './stock.ts';
import type { VatRate } from './vat.ts';

/**
 * Prices (domain.md › Prices): the server always computes them. Each line keeps a snapshot taken at placing (names,
 * line name, picks, unit price, VAT rate, alcohol flag, station, illustration), so later menu changes never alter an
 * order.
 */

export const MAX_LINES_PER_ORDER = 50;
export const MAX_LINE_QUANTITY = 99;
export const MAX_NOTE_LENGTH = 140;
export const MAX_CUSTOM_AMOUNT_CENTS = 100_000;

export interface GiveAwayInput {
  readonly reason: GiveAwayReason;
  /** Required when the reason is `other`. */
  readonly note?: string;
  /** Required with `collaborator`, and only then (collaborators.ts › giveAwayIssue). */
  readonly collaboratorId?: CollaboratorId;
  /** Only with `member`: whose own drink it is. */
  readonly recipientMemberId?: MemberId;
}

export interface MenuEntryLineInput {
  readonly kind: 'menuEntry';
  readonly menuEntryId: MenuEntryId;
  readonly variantId: VariantId;
  readonly optionIds: readonly OptionId[];
  readonly quantity: number;
  readonly note?: string;
  /** Members only. */
  readonly giveAway?: GiveAwayInput;
  /**
   * The price label the line showed (ADR 0013), `null` for none. Given and different from the entry's label now, the
   * order fails with `priceChanged`. Left out, the label isn't checked.
   */
  readonly expectedPriceLabel?: string | null;
}

/** A charge for any amount a member types in, with what it's for. Members only. */
export interface CustomAmountLineInput {
  readonly kind: 'customAmount';
  readonly description: string;
  readonly amountCents: Cents;
  readonly giveAway?: GiveAwayInput;
}

export type LineInput = MenuEntryLineInput | CustomAmountLineInput;

export interface PickedOption {
  readonly optionId: OptionId;
  readonly optionGroupId: OptionGroupId;
  readonly name: string;
  readonly priceDeltaCents: Cents;
}

/** What a menu-entry line keeps from the menu at placing. */
export interface MenuEntryLineSnapshot {
  readonly kind: 'menuEntry';
  readonly menuEntryId: MenuEntryId;
  readonly productId: ProductId;
  readonly productName: string;
  readonly variantId: VariantId;
  /** Only when the product has several variants; a single variant isn't shown. */
  readonly variantName?: string;
  readonly options: readonly PickedOption[];
  /** What one of it is called, resolved at placing (`resolveLineName`, ADR 0011): «Estrella» / «Estrelles». */
  readonly lineName: LineName;
  /** The picks the line name doesn't say, in the menu's order: «Combinat de rom» + [«Fanta de taronja»]. */
  readonly otherPicks: readonly string[];
  readonly unitPriceCents: Cents;
  /** The entry's price label when it was placed (ADR 0013): «Des de la Quina 3». */
  readonly priceLabel?: string;
  readonly quantity: number;
  readonly totalCents: Cents;
  readonly vatRate: VatRate;
  readonly alcohol: boolean;
  readonly stationId: StationId;
  readonly note?: string;
  readonly illustration?: Illustration;
  /** The stock items it took, for all its units (`stock-items.ts`): given back when it's removed or cancelled. */
  readonly stockItems?: readonly StockItemQuantity[];
}

/** A custom amount: no menu entry, no station, no stock, at the event's default VAT rate. */
export interface CustomAmountLineSnapshot {
  readonly kind: 'customAmount';
  readonly description: string;
  readonly unitPriceCents: Cents;
  readonly quantity: 1;
  readonly totalCents: Cents;
  readonly vatRate: VatRate;
  readonly alcohol: false;
}

export type LineSnapshot = MenuEntryLineSnapshot | CustomAmountLineSnapshot;

export interface PricingContext {
  readonly channel: OrderChannel;
  readonly defaultVatRate: VatRate;
  /** Whether the event has this collaborator. Left out, a give-away's collaborator isn't looked up. */
  readonly collaboratorExists?: (id: CollaboratorId) => boolean;
}

function selectionProblem(
  issue: Extract<DomainProblem, { code: 'invalidSelection' }>['issue'],
  lineIndex: number,
  extra: Omit<Extract<DomainProblem, { code: 'invalidSelection' }>, 'code' | 'issue' | 'lineIndex'> = {},
): DomainProblem {
  return { code: 'invalidSelection', issue, lineIndex, ...extra };
}

/**
 * Give-aways are for members, the reason `other` needs a note, and `collaborator` needs one of the event's
 * collaborators (collaborators.ts › giveAwayIssue).
 */
function checkGiveAway(
  giveAway: GiveAwayInput | undefined,
  context: PricingContext & { readonly lineIndex: number },
  extra: { readonly menuEntryId?: MenuEntryId },
): DomainProblem | undefined {
  if (giveAway === undefined) return undefined;
  if (context.channel !== 'member') return selectionProblem('giveAwayNotAllowed', context.lineIndex, extra);
  const issue = giveAwayIssue(giveAway, context.collaboratorExists);
  return issue === undefined ? undefined : selectionProblem(issue, context.lineIndex, extra);
}

/**
 * Checks one menu-entry line against its entry and works out its snapshot. Stock isn't checked here: quantities of
 * the same entry on several lines are added up first (see `priceOrder`).
 */
export function priceMenuEntryLine(
  entry: MenuEntry,
  input: MenuEntryLineInput,
  context: PricingContext & { readonly lineIndex: number },
): Result<MenuEntryLineSnapshot, DomainProblem> {
  const { lineIndex } = context;
  const menuEntryId = entry.id;
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1 || input.quantity > MAX_LINE_QUANTITY) {
    return err(selectionProblem('badQuantity', lineIndex, { menuEntryId, min: 1, max: MAX_LINE_QUANTITY }));
  }
  if (context.channel === 'customer' && !entry.customerVisible) return err({ code: 'unavailable', menuEntryId });
  const giveAwayProblem = checkGiveAway(input.giveAway, context, { menuEntryId });
  if (giveAwayProblem !== undefined) return err(giveAwayProblem);
  // Off sale to customers only: a customer's line is refused with its reason, a member's goes on as if available.
  const availability = availabilityFor(entry.availability, context.channel);
  if (availability.kind === 'unavailable') {
    const { reason } = availability;
    return err({ code: 'unavailable', menuEntryId, ...(reason === undefined ? {} : { reason }) });
  }
  if (!isOnSale(availability)) {
    return err({ code: 'soldOut', menuEntryId, remaining: 0, requested: input.quantity });
  }

  // Members-only variants and options (ADR 0019) don't exist for customers: they never read them.
  const shownTo = (item: { readonly customerVisible?: boolean }): boolean =>
    context.channel !== 'customer' || isCustomerVisible(item);
  const variant = entry.variants.find((candidate) => candidate.id === input.variantId);
  if (variant === undefined || !shownTo(variant)) {
    return err(selectionProblem('unknownVariant', lineIndex, { menuEntryId }));
  }
  // A shown entry says so; a stored one's stock items are counted with the whole order (`priceOrder`).
  if (variant.soldOut === true) {
    return err({
      code: 'soldOut',
      menuEntryId,
      variantId: variant.id,
      ...(variant.stockLink === undefined ? {} : { stockItemId: variant.stockLink.stockItemId }),
      remaining: 0,
      requested: input.quantity,
    });
  }

  const known = new Set(
    entry.optionGroups.flatMap((group) => group.options.filter(shownTo).map((option) => option.id)),
  );
  const seen = new Set<OptionId>();
  for (const optionId of input.optionIds) {
    if (!known.has(optionId)) return err(selectionProblem('unknownOption', lineIndex, { menuEntryId }));
    if (seen.has(optionId)) return err(selectionProblem('duplicateOption', lineIndex, { menuEntryId }));
    seen.add(optionId);
  }
  const picked: PickedOption[] = [];
  for (const group of entry.optionGroups) {
    const inGroup = group.options.filter((option) => seen.has(option.id));
    if (inGroup.length < group.min) {
      return err(
        selectionProblem('tooFewOptions', lineIndex, {
          menuEntryId,
          optionGroupId: group.id,
          min: group.min,
          ...(group.max === undefined ? {} : { max: group.max }),
        }),
      );
    }
    if (group.max !== undefined && inGroup.length > group.max) {
      return err(
        selectionProblem('tooManyOptions', lineIndex, {
          menuEntryId,
          optionGroupId: group.id,
          min: group.min,
          max: group.max,
        }),
      );
    }
    for (const option of inGroup) {
      if (option.soldOut) return err({ code: 'optionSoldOut', menuEntryId, optionId: option.id });
      picked.push({
        optionId: option.id,
        optionGroupId: group.id,
        name: option.name,
        priceDeltaCents: option.priceDeltaCents,
      });
    }
  }

  const note = input.note?.trim();
  if (note !== undefined && note !== '') {
    if (!entry.allowNotes) return err(selectionProblem('notesNotAllowed', lineIndex, { menuEntryId }));
    if (note.length > MAX_NOTE_LENGTH) {
      return err(selectionProblem('noteTooLong', lineIndex, { menuEntryId, max: MAX_NOTE_LENGTH }));
    }
  }

  const unitPriceCents = cents(variant.priceCents + sumCents(picked.map((option) => option.priceDeltaCents)));
  if (unitPriceCents < 0) return err(selectionProblem('negativePrice', lineIndex, { menuEntryId }));

  const pick = { variantId: variant.id, optionIds: picked.map((o) => o.optionId) };
  const resolved = resolveIllustration(entry, pick);
  const named = resolveLineName(entry, pick);
  return ok({
    kind: 'menuEntry',
    menuEntryId,
    productId: entry.productId,
    productName: entry.name,
    variantId: variant.id,
    ...(showsVariants(entry) ? { variantName: variant.name } : {}),
    options: picked,
    lineName: named.lineName,
    otherPicks: named.otherPicks,
    unitPriceCents,
    ...(entry.priceLabel === undefined ? {} : { priceLabel: entry.priceLabel }),
    quantity: input.quantity,
    totalCents: multiplyCents(unitPriceCents, input.quantity),
    vatRate: entry.vatRate,
    alcohol: entry.alcohol,
    stationId: entry.stationId,
    ...(note === undefined || note === '' ? {} : { note }),
    ...(resolved.level === 'placeholder' ? {} : { illustration: resolved.illustration }),
  });
}

export function priceCustomAmountLine(
  input: CustomAmountLineInput,
  context: PricingContext & { readonly lineIndex: number },
): Result<CustomAmountLineSnapshot, DomainProblem> {
  if (context.channel !== 'member') return err(selectionProblem('customAmountNotAllowed', context.lineIndex));
  const giveAwayProblem = checkGiveAway(input.giveAway, context, {});
  if (giveAwayProblem !== undefined) return err(giveAwayProblem);
  const description = input.description.trim();
  if (description === '') return err(selectionProblem('descriptionRequired', context.lineIndex));
  if (
    !Number.isSafeInteger(input.amountCents) ||
    input.amountCents <= 0 ||
    input.amountCents > MAX_CUSTOM_AMOUNT_CENTS
  ) {
    return err(selectionProblem('badQuantity', context.lineIndex, { min: 1, max: MAX_CUSTOM_AMOUNT_CENTS }));
  }
  return ok({
    kind: 'customAmount',
    description,
    unitPriceCents: input.amountCents,
    quantity: 1,
    totalCents: input.amountCents,
    vatRate: context.defaultVatRate,
    alcohol: false,
  });
}

export interface PricedOrder {
  readonly lines: readonly LineSnapshot[];
  /** Everything on the order, give-aways included, at its price. */
  readonly itemsCents: Cents;
  /** What the order costs: the items less the give-aways. Compared against `expectedTotalCents`. */
  readonly totalCents: Cents;
  readonly stock: readonly StockChange[];
  /** What the order takes from the stock items, one change per item. */
  readonly stockItems: readonly StockItemChange[];
}

export interface PriceOrderOptions extends PricingContext {
  /**
   * The total the customer app showed. A different total fails with `priceChanged` and the new total, as does a line
   * whose `expectedPriceLabel` isn't its entry's label now.
   */
  readonly expectedTotalCents?: Cents;
  /** The event's stock items. Without it, links to stock items limit nothing. */
  readonly stockItemOf?: StockItemLookup;
}

/**
 * Checks and prices a whole order, then reserves its stock (all or nothing): the entries' own counts, then the stock
 * items its variants and options are linked to. The checks run in this order, so the first problem a person would
 * want to fix comes first: each line's picks, then stock, then the expected total. Each line keeps the stock items it
 * took.
 */
export function priceOrder(
  entryOf: (menuEntryId: MenuEntryId) => MenuEntry | undefined,
  inputs: readonly LineInput[],
  options: PriceOrderOptions,
): Result<PricedOrder, DomainProblem> {
  if (inputs.length === 0 || inputs.length > MAX_LINES_PER_ORDER) {
    return err({ code: 'invalidSelection', issue: 'badQuantity', min: 1, max: MAX_LINES_PER_ORDER });
  }
  const lines: LineSnapshot[] = [];
  const stockRequests: StockRequest[] = [];
  const claimsByLine: (readonly StockClaim[])[] = [];
  const itemOf: StockItemLookup = options.stockItemOf ?? (() => undefined);
  let giveAwayCents = 0;
  for (const [lineIndex, input] of inputs.entries()) {
    const context = { ...options, lineIndex };
    if (input.kind === 'customAmount') {
      const line = priceCustomAmountLine(input, context);
      if (!line.ok) return line;
      lines.push(line.value);
      claimsByLine.push([]);
      if (input.giveAway !== undefined) giveAwayCents += line.value.totalCents;
      continue;
    }
    const entry = entryOf(input.menuEntryId);
    if (entry === undefined) return err({ code: 'unavailable', menuEntryId: input.menuEntryId });
    const line = priceMenuEntryLine(entry, input, context);
    if (!line.ok) return line;
    lines.push(line.value);
    claimsByLine.push(lineStockClaims(entry, input.variantId, input.optionIds, input.quantity));
    stockRequests.push({ menuEntryId: entry.id, quantity: input.quantity });
    if (input.giveAway !== undefined) giveAwayCents += line.value.totalCents;
  }

  const stock = reserveStock((id) => entryOf(id)?.availability, stockRequests, options.channel);
  if (!stock.ok) return stock;
  const stockItems = reserveStockItems(itemOf, claimsByLine.flat());
  if (!stockItems.ok) return stockItems;
  const taken = lines.map((line, index): LineSnapshot => {
    const took = claimedQuantities(itemOf, claimsByLine[index] ?? []);
    return line.kind === 'menuEntry' && took.length > 0 ? { ...line, stockItems: took } : line;
  });

  const itemsCents = sumCents(taken.map((line) => line.totalCents));
  const totalCents = cents(itemsCents - giveAwayCents);
  const relabelled = relabelledLines(inputs, taken);
  const totalChanged = options.expectedTotalCents !== undefined && options.expectedTotalCents !== totalCents;
  if (totalChanged || relabelled.length > 0) {
    return err({
      code: 'priceChanged',
      totalCents,
      expectedTotalCents: options.expectedTotalCents ?? totalCents,
      ...(relabelled.length === 0 ? {} : { lines: relabelled }),
    });
  }
  return ok({ lines: taken, itemsCents, totalCents, stock: stock.value, stockItems: stockItems.value });
}

/**
 * The lines whose price label isn't the one they showed (ADR 0013): for the special card the label can change while the
 * price stays the same, so the total alone can't tell. Only lines that sent `expectedPriceLabel` are checked.
 */
export function relabelledLines(
  inputs: readonly LineInput[],
  lines: readonly LineSnapshot[],
): readonly PriceChangedLine[] {
  const result: PriceChangedLine[] = [];
  for (const [lineIndex, input] of inputs.entries()) {
    const line = lines[lineIndex];
    if (input.kind !== 'menuEntry' || input.expectedPriceLabel === undefined || line?.kind !== 'menuEntry') continue;
    if ((input.expectedPriceLabel ?? undefined) === line.priceLabel) continue;
    result.push({
      lineIndex,
      menuEntryId: line.menuEntryId,
      unitPriceCents: line.unitPriceCents,
      ...(line.priceLabel === undefined ? {} : { priceLabel: line.priceLabel }),
    });
  }
  return result;
}
