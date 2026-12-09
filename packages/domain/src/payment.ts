import {
  PAGE_PROVIDERS,
  type PageProvider,
  type PaymentMethod,
  type PaymentProvider,
  type PaymentState,
  type PaymentStatus,
  type RefundReason,
  type RefundRoute,
  type RefundStatus,
} from './enums.ts';
import type { LineId, PaymentId, RefundId } from './ids.ts';
import { type Cents, cents, maxCents, minCents, sumCents, ZERO_CENTS } from './money.ts';
import type { Order, OrderLine, Timestamp } from './order.ts';
import type { DomainProblem } from './problems.ts';
import { err, ok, type Result } from './result.ts';
import { type VatBreakdownRow, vatBreakdown } from './vat.ts';

/**
 * Payments are independent of the order's progress: money can come in by any method at any moment from placing to
 * handover, in several parts. Whether the order is paid follows from its payments and refunds.
 */

/** Stripe's minimum charge in EUR, for card payments (online and Tap to Pay). */
export const STRIPE_MINIMUM_CENTS = cents(50);

/**
 * The least a customer pays on their own phone, with any provider (ADR 0015, 0017): Stripe's minimum, which PAYCOMET's
 * and Redsys's pages also take. Below it, offer paying at handover.
 */
export const ONLINE_MINIMUM_CENTS = STRIPE_MINIMUM_CENTS;

/** Whether a provider takes the payment on its own page, through `PaymentRedirect` (PAYCOMET, Redsys). */
export function isPageProvider(provider: PaymentProvider | undefined): provider is PageProvider {
  return PAGE_PROVIDERS.some((candidate) => candidate === provider);
}

/**
 * An event's online provider (ADR 0017): the manager's choice, which stays; without one, Redsys where it's set up
 * (and working), and Stripe otherwise, as before Redsys. `available` is what this environment has set up.
 */
export function onlineProviderFor(
  chosen: PaymentProvider | undefined,
  available: readonly PaymentProvider[],
): PaymentProvider {
  if (chosen !== undefined) return chosen;
  return available.includes('redsys') ? 'redsys' : 'stripe';
}

/** The fields of a payment the money rules read. */
export interface PaymentRecord {
  readonly id: PaymentId;
  readonly method: PaymentMethod;
  readonly amountCents: Cents;
  readonly status: PaymentStatus;
  readonly createdAt: Timestamp;
  /** On the customer's phone: who took it. Absent means Stripe. */
  readonly provider?: PaymentProvider;
}

/** The fields of a refund the money rules read. A refund of lines lists them; a refund of an amount lists none. */
export interface RefundRecord {
  readonly id: RefundId;
  readonly paymentId: PaymentId;
  readonly amountCents: Cents;
  readonly status: RefundStatus;
  readonly lineIds: readonly LineId[];
  /** `overpaid` gives back money paid beyond what was due, so it never lowers what the order owes. */
  readonly reason?: RefundReason;
}

/**
 * A refund of an amount takes that amount off what the order owes (a goodwill refund, a mistake). An `overpaid`
 * refund doesn't: it only returns money paid beyond what was due.
 */
function lowersDue(refund: RefundRecord): boolean {
  return refund.status !== 'failed' && refund.lineIds.length === 0 && refund.reason !== 'overpaid';
}

export interface OrderMoney {
  /** Every active line at its price, give-aways included. */
  readonly itemsCents: Cents;
  readonly giveAwayCents: Cents;
  /**
   * What the order owes: its lines, less removed lines, give-aways and refunds (an `overpaid` refund aside). 0 once
   * cancelled or expired.
   */
  readonly dueCents: Cents;
  /** Succeeded payments minus succeeded refunds. */
  readonly paidCents: Cents;
  /** What is still to pay: due minus paid, never below 0. */
  readonly balanceCents: Cents;
  /** Succeeded refunds. */
  readonly refundedCents: Cents;
  /** Payments in progress (a Tap to Pay being tapped, a PaymentIntent waiting for the customer). */
  readonly pendingCents: Cents;
  readonly paymentState: PaymentState;
  /** Whether any refund exists that hasn't failed. */
  readonly refunded: boolean;
  /** The VAT in what is due, per rate. */
  readonly vat: readonly VatBreakdownRow[];
}

export function paymentStateOf(dueCents: Cents, paidCents: Cents): PaymentState {
  if (dueCents === 0) return 'nothingDue';
  if (paidCents <= 0) return 'unpaid';
  if (paidCents < dueCents) return 'partlyPaid';
  return 'paid';
}

/** The lines refunds have already covered (refunds that haven't failed). */
export function refundedLineIds(refunds: readonly RefundRecord[]): ReadonlySet<LineId> {
  return new Set(refunds.filter((refund) => refund.status !== 'failed').flatMap((refund) => refund.lineIds));
}

/** Lines that still cost money: not removed, not given away, not refunded. */
export function chargeableLines(order: Pick<Order, 'lines'>, refunds: readonly RefundRecord[]): readonly OrderLine[] {
  const refunded = refundedLineIds(refunds);
  return order.lines.filter(
    (line) => line.removed === undefined && line.giveAway === undefined && !refunded.has(line.id),
  );
}

/** domain.md › What an order owes, and its payment state. */
export function orderMoney(
  order: Pick<Order, 'status' | 'lines'>,
  payments: readonly PaymentRecord[],
  refunds: readonly RefundRecord[],
): OrderMoney {
  const active = order.lines.filter((line) => line.removed === undefined);
  const itemsCents = sumCents(active.map((line) => line.totalCents));
  const giveAwayCents = sumCents(active.filter((line) => line.giveAway !== undefined).map((line) => line.totalCents));
  const chargeable = chargeableLines(order, refunds);
  const linesDue = sumCents(chargeable.map((line) => line.totalCents));
  const amountRefunds = sumCents(refunds.filter(lowersDue).map((refund) => refund.amountCents));
  const closedUnsold = order.status === 'cancelled' || order.status === 'expired';
  const dueCents = closedUnsold ? ZERO_CENTS : maxCents(ZERO_CENTS, cents(linesDue - amountRefunds));
  const succeeded = sumCents(payments.filter((p) => p.status === 'succeeded').map((p) => p.amountCents));
  const refundedCents = sumCents(refunds.filter((r) => r.status === 'succeeded').map((r) => r.amountCents));
  const paidCents = cents(succeeded - refundedCents);
  const pendingCents = sumCents(payments.filter((p) => p.status === 'pending').map((p) => p.amountCents));
  const vat = closedUnsold ? [] : reduceBreakdown(vatBreakdown(chargeable), cents(linesDue - dueCents));
  return {
    itemsCents,
    giveAwayCents,
    dueCents,
    paidCents,
    balanceCents: maxCents(ZERO_CENTS, cents(dueCents - paidCents)),
    refundedCents,
    pendingCents,
    paymentState: paymentStateOf(dueCents, paidCents),
    refunded: refunds.some((refund) => refund.status !== 'failed'),
    vat,
  };
}

/**
 * Takes a discount (refunds of an amount, not of lines) off a VAT breakdown, shared between the rates in proportion
 * to their totals, with the leftover cents going to the largest remainders. Rows always add up to what is due.
 */
function reduceBreakdown(rows: readonly VatBreakdownRow[], discount: Cents): readonly VatBreakdownRow[] {
  if (discount <= 0 || rows.length === 0) return rows;
  const gross = sumCents(rows.map((row) => row.grossCents));
  if (discount >= gross) return [];
  const shares = rows.map((row, index) => {
    const exact = (discount * row.grossCents) / gross;
    return { index, floor: Math.floor(exact), remainder: exact - Math.floor(exact) };
  });
  let left = discount - shares.reduce((total, share) => total + share.floor, 0);
  for (const share of [...shares].sort((a, b) =>
    b.remainder === a.remainder ? a.index - b.index : b.remainder - a.remainder,
  )) {
    if (left <= 0) break;
    share.floor += 1;
    left -= 1;
  }
  return vatBreakdown(
    rows.map((row, index) => ({
      vatRate: row.vatRate,
      totalCents: cents(row.grossCents - (shares[index]?.floor ?? 0)),
    })),
  ).filter((row) => row.grossCents !== 0);
}

export interface NewPayment {
  readonly method: PaymentMethod;
  readonly amountCents: Cents;
  /** Cash only: what the customer handed over. Defaults to the amount. */
  readonly tenderedCents?: Cents;
}

export interface CheckedPayment {
  readonly amountCents: Cents;
  readonly tenderedCents?: Cents;
  readonly changeCents?: Cents;
}

/**
 * Checks a new payment against what the order still owes. Paying more than is due is refused, except for cash
 * tendered above the price, which comes back as change. Card payments need the €0.50 minimum: Stripe's for Tap to
 * Pay, `ONLINE_MINIMUM_CENTS` on the customer's phone.
 */
export function checkNewPayment(balanceCents: Cents, payment: NewPayment): Result<CheckedPayment, DomainProblem> {
  const { amountCents, method } = payment;
  if (amountCents <= 0) {
    return err({ code: 'validation', issues: [{ path: ['amountCents'], message: 'Must be more than 0' }] });
  }
  if (amountCents > balanceCents) return err({ code: 'amountTooHigh', balanceCents });
  if (method === 'customerPhone' && amountCents < ONLINE_MINIMUM_CENTS) {
    return err({ code: 'amountTooLow', minimumCents: ONLINE_MINIMUM_CENTS });
  }
  if (method === 'tapToPay' && amountCents < STRIPE_MINIMUM_CENTS) {
    return err({ code: 'amountTooLow', minimumCents: STRIPE_MINIMUM_CENTS });
  }
  if (method !== 'cash') {
    if (payment.tenderedCents !== undefined) {
      return err({ code: 'validation', issues: [{ path: ['tenderedCents'], message: 'Only for cash' }] });
    }
    return ok({ amountCents });
  }
  const tenderedCents = payment.tenderedCents ?? amountCents;
  if (tenderedCents < amountCents) {
    return err({ code: 'validation', issues: [{ path: ['tenderedCents'], message: 'Less than the amount' }] });
  }
  return ok({ amountCents, tenderedCents, changeCents: cents(tenderedCents - amountCents) });
}

/**
 * Two payments can race past what was due (a cash payment while the customer's phone payment was confirming). When a
 * payment succeeds, whatever it paid beyond the due amount is refunded straight away, with the reason `overpaid`.
 */
export function overpaidCents(money: Pick<OrderMoney, 'dueCents' | 'paidCents'>): Cents {
  return maxCents(ZERO_CENTS, cents(money.paidCents - money.dueCents));
}

/** A payment goes back the way it came: a customer's phone payment through its provider (absent means Stripe). */
export function refundRouteFor(method: PaymentMethod, provider?: PaymentProvider): RefundRoute {
  switch (method) {
    case 'customerPhone':
      return provider ?? 'stripe';
    case 'tapToPay':
      return 'stripe';
    case 'cash':
      return 'cashBox';
    case 'externalTerminal':
      return 'externalTerminal';
  }
}

export interface RefundAllocation {
  readonly paymentId: PaymentId;
  readonly method: PaymentMethod;
  readonly route: RefundRoute;
  readonly amountCents: Cents;
}

/** What can still be refunded from each succeeded payment: its amount less the refunds on it that haven't failed. */
export function refundableByPayment(
  payments: readonly PaymentRecord[],
  refunds: readonly RefundRecord[],
): ReadonlyMap<PaymentId, Cents> {
  const refundable = new Map<PaymentId, Cents>();
  for (const payment of payments) {
    if (payment.status !== 'succeeded') continue;
    const already = sumCents(
      refunds.filter((r) => r.paymentId === payment.id && r.status !== 'failed').map((r) => r.amountCents),
    );
    refundable.set(payment.id, maxCents(ZERO_CENTS, cents(payment.amountCents - already)));
  }
  return refundable;
}

/**
 * Splits a refund over the order's payments, each by the method it was paid with: Stripe payments through Stripe,
 * cash from a cash box, external-terminal payments by hand on the terminal. The newest payment goes first, so the
 * last part of a split payment is the first returned.
 */
export function planRefund(
  payments: readonly PaymentRecord[],
  refunds: readonly RefundRecord[],
  amountCents: Cents,
): Result<readonly RefundAllocation[], DomainProblem> {
  if (amountCents <= 0) {
    return err({ code: 'validation', issues: [{ path: ['amountCents'], message: 'Must be more than 0' }] });
  }
  const refundable = refundableByPayment(payments, refunds);
  const total = sumCents(refundable.values());
  if (amountCents > total) return err({ code: 'refundTooHigh', refundableCents: total });
  const newestFirst = payments
    .filter((payment) => (refundable.get(payment.id) ?? 0) > 0)
    .sort((a, b) => (a.createdAt === b.createdAt ? b.id.localeCompare(a.id) : b.createdAt.localeCompare(a.createdAt)));
  const allocations: RefundAllocation[] = [];
  let left = amountCents;
  for (const payment of newestFirst) {
    if (left <= 0) break;
    const take = minCents(left, refundable.get(payment.id) ?? ZERO_CENTS);
    allocations.push({
      paymentId: payment.id,
      method: payment.method,
      route: refundRouteFor(payment.method, payment.provider),
      amountCents: take,
    });
    left = cents(left - take);
  }
  return ok(allocations);
}

/**
 * What refunding some lines returns: their totals. Each must still be chargeable (not removed, given away or already
 * refunded).
 */
export function refundAmountForLines(
  order: Pick<Order, 'lines'>,
  refunds: readonly RefundRecord[],
  lineIds: readonly LineId[],
): Result<Cents, DomainProblem> {
  const chargeable = new Map(chargeableLines(order, refunds).map((line) => [line.id, line]));
  const unique = [...new Set(lineIds)];
  if (unique.length === 0) {
    return err({ code: 'validation', issues: [{ path: ['lineIds'], message: 'At least one line' }] });
  }
  let total = ZERO_CENTS;
  for (const lineId of unique) {
    const line = chargeable.get(lineId);
    if (line === undefined) {
      return err({ code: 'validation', issues: [{ path: ['lineIds'], message: `Line ${lineId} can't be refunded` }] });
    }
    total = cents(total + line.totalCents);
  }
  return ok(total);
}
