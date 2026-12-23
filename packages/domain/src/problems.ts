import type { EventStatus, OrderStatus } from './enums.ts';
import type {
  LineId,
  MenuEntryId,
  OptionGroupId,
  OptionId,
  OrderId,
  PaymentId,
  StockItemId,
  TableId,
  VariantId,
} from './ids.ts';
import type { Cents } from './money.ts';

/**
 * The stable problem codes. The API sends each as a problem+json `code`, with a `type` URI built from it
 * (`packages/contract` › problems). New codes may be added within /v1; existing ones never change meaning.
 */
export const PROBLEM_CODES = [
  // Requests
  'validation',
  'unauthorized',
  'forbidden',
  'approvalRequired',
  'notFound',
  'versionConflict',
  'preconditionRequired',
  'idempotencyKeyMissing',
  'idempotencyKeyReused',
  'idempotencyKeyInUse',
  'rateLimited',
  // Events and customers
  'eventNotOpen',
  'orderingPaused',
  'customerBlocked',
  'unpaidLimitReached',
  // Menu and pricing
  'soldOut',
  'optionSoldOut',
  'unavailable',
  'priceChanged',
  'invalidSelection',
  // Orders
  'invalidTransition',
  'cancelNeedsBar',
  'unknownTable',
  // Payments
  'amountTooHigh',
  'amountTooLow',
  'amountChanged',
  'refundTooHigh',
  'paymentFailed',
  'paymentProviderUnavailable',
  'paymentProviderChanged',
  // PINs and approvals
  'pinIncorrect',
  'pinLocked',
  'pinNotSet',
  // Anything else
  'featureDisabled',
  'conflict',
  'internal',
] as const;
export type ProblemCode = (typeof PROBLEM_CODES)[number];

/** Why a picked variant, option or note doesn't fit the menu entry. */
export const SELECTION_ISSUES = [
  'unknownVariant',
  'unknownOption',
  'duplicateOption',
  'tooFewOptions',
  'tooManyOptions',
  'notesNotAllowed',
  'noteTooLong',
  'badQuantity',
  'negativePrice',
  'customAmountNotAllowed',
  'descriptionRequired',
  'giveAwayNotAllowed',
  'giveAwayNoteRequired',
  'giveAwayCollaboratorRequired',
  'giveAwayCollaboratorUnknown',
  'giveAwayRecipientMismatch',
] as const;
export type SelectionIssue = (typeof SELECTION_ISSUES)[number];

/** One thing wrong with a request, as in problem+json `issues[]`. `path` points into the request body. */
export interface ValidationIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

/** A line refused with `priceChanged` because its price label changed (ADR 0013): what it costs and says now. */
export interface PriceChangedLine {
  readonly lineIndex: number;
  readonly menuEntryId: MenuEntryId;
  /** One unit's price now, picks included. */
  readonly unitPriceCents: Cents;
  /** The label now. Absent: it has none now. */
  readonly priceLabel?: string;
}

/** The problems the domain's rules return. Each carries the extra fields its problem+json body has. */
export type DomainProblem =
  | { readonly code: 'validation'; readonly issues: readonly ValidationIssue[] }
  | {
      readonly code: 'soldOut';
      readonly menuEntryId: MenuEntryId;
      /** When the variant's stock item ran out, not the entry's own count. */
      readonly variantId?: VariantId;
      readonly stockItemId?: StockItemId;
      readonly remaining: number;
      readonly requested: number;
    }
  | {
      readonly code: 'optionSoldOut';
      readonly menuEntryId: MenuEntryId;
      readonly optionId: OptionId;
      /** When the option's stock item ran out (not sold out by hand): how many more can be ordered, of how many. */
      readonly stockItemId?: StockItemId;
      readonly remaining?: number;
      readonly requested?: number;
    }
  | { readonly code: 'unavailable'; readonly menuEntryId: MenuEntryId; readonly reason?: string }
  | {
      readonly code: 'priceChanged';
      readonly totalCents: Cents;
      /** The total sent, or `totalCents` when none was (only a price label changed). */
      readonly expectedTotalCents: Cents;
      /** The lines whose price label isn't the one they showed (`expectedPriceLabel`), with today's values. */
      readonly lines?: readonly PriceChangedLine[];
    }
  | {
      readonly code: 'invalidSelection';
      readonly issue: SelectionIssue;
      readonly lineIndex?: number;
      readonly menuEntryId?: MenuEntryId;
      readonly optionGroupId?: OptionGroupId;
      readonly min?: number;
      readonly max?: number;
    }
  | { readonly code: 'eventNotOpen'; readonly eventStatus: EventStatus }
  | { readonly code: 'orderingPaused' }
  | { readonly code: 'customerBlocked' }
  | {
      readonly code: 'unpaidLimitReached';
      readonly maxOpenOrders: number;
      readonly maxTotalCents: Cents;
      readonly openOrders: number;
      readonly openTotalCents: Cents;
    }
  | {
      readonly code: 'invalidTransition';
      readonly orderId?: OrderId;
      readonly orderStatus: OrderStatus;
      readonly command: string;
      readonly lineId?: LineId;
    }
  | { readonly code: 'cancelNeedsBar'; readonly orderId?: OrderId }
  | { readonly code: 'unknownTable'; readonly tableId: TableId }
  | { readonly code: 'forbidden'; readonly action: string }
  | { readonly code: 'approvalRequired'; readonly action: string }
  | { readonly code: 'amountTooHigh'; readonly balanceCents: Cents }
  | { readonly code: 'amountTooLow'; readonly minimumCents: Cents }
  | { readonly code: 'refundTooHigh'; readonly refundableCents: Cents; readonly paymentId?: PaymentId }
  | { readonly code: 'pinIncorrect'; readonly attemptsLeft: number }
  | { readonly code: 'pinLocked' }
  | { readonly code: 'versionConflict'; readonly currentVersion: number };

export type DomainProblemCode = DomainProblem['code'];
