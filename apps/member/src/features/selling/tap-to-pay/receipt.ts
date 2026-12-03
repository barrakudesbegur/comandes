import { cents, countedLineName, formatEur, orderLineName, type Cents } from '@comandes/domain';

import type { Order } from '@/api';

import { madridOffsetMinutes } from '../../orders/model.ts';
import { cartLineDetail, type CartLine } from '../cart/cart.ts';
import { s } from '../strings.ts';
import type { TapCard } from './context.ts';

/**
 * The customer's receipt for a Tap to Pay payment, approved or not (Apple's review guide, 5.10): the association,
 * the date and time, the order's number, what was ordered, the amount, the card when the SDK names it, and how it
 * ended. Plain text, so the member can hand it over confidentially through the share sheet (Messages, WhatsApp,
 * AirDrop, mail) or as a QR code on the screen, with no service of ours to send it. Pure, so it's unit tested.
 */
export type ReceiptResult = 'approved' | 'declined' | 'timedOut' | 'failed';

export interface ReceiptLine {
  /** As the line reads, with its count and the picks its name doesn't say: «2 Gintònics (Doble)», «Aigua». */
  readonly name: string;
  readonly quantity: number;
  readonly totalCents: Cents;
}

export interface Receipt {
  readonly merchant: string;
  readonly at: Date;
  readonly orderNumber?: number | undefined;
  readonly lines: readonly ReceiptLine[];
  /** What this payment was for: the whole order, or a part of it. */
  readonly amountCents: Cents;
  readonly card?: TapCard | undefined;
  readonly result: ReceiptResult;
}

/** The association's name on the customer's receipt. */
export const RECEIPT_MERCHANT = 'Barrakudes de Begur';

/** At most this many lines; a longer order ends with «…». Keeps the QR readable. */
const MAX_LINES = 12;

/** «27/12/2026 21:43», in the event's time zone (Europe/Madrid), worked out by hand like `formatEur`. */
export function receiptDate(at: Date): string {
  const ms = at.getTime();
  const local = new Date(ms + madridOffsetMinutes(ms) * 60_000);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(local.getUTCDate())}/${pad(local.getUTCMonth() + 1)}/${String(local.getUTCFullYear())} ${pad(
    local.getUTCHours(),
  )}:${pad(local.getUTCMinutes())}`;
}

const BRANDS: Readonly<Record<string, string>> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'American Express',
  americanexpress: 'American Express',
  discover: 'Discover',
  jcb: 'JCB',
  dinersclub: 'Diners Club',
  diners: 'Diners Club',
  unionpay: 'UnionPay',
  maestro: 'Maestro',
};

/** The SDK's brand («visa», «americanExpress», «AMEX») as people write it. */
export function cardBrand(brand: string | undefined): string | undefined {
  if (brand === undefined || brand.trim() === '') return undefined;
  const key = brand.toLowerCase().replaceAll(/[^a-z]/gu, '');
  return BRANDS[key] ?? brand.trim();
}

/** The last four digits, only when they are four digits. */
function last4(card: TapCard | undefined): string | undefined {
  const digits = card?.last4?.trim();
  return digits !== undefined && /^\d{4}$/u.test(digits) ? digits : undefined;
}

function withPicks(title: string, picks: readonly string[]): string {
  return picks.length === 0 ? title : `${title} (${picks.join(', ')})`;
}

export function receiptLinesFromOrder(order: Pick<Order, 'lines'>): readonly ReceiptLine[] {
  return order.lines
    .filter((line) => line.removed === undefined)
    .map((line) => {
      const { lineName, otherPicks } = orderLineName(line);
      const label = line.kind === 'menuEntry' ? line.priceLabel : undefined;
      return {
        name: withPicks(countedLineName(line.quantity, lineName), [
          ...otherPicks,
          ...(label === undefined ? [] : [label]),
        ]),
        quantity: line.quantity,
        totalCents: line.totalCents,
      };
    });
}

export function receiptLinesFromSale(lines: readonly CartLine[]): readonly ReceiptLine[] {
  return lines.map((line) =>
    line.kind === 'customAmount'
      ? { name: line.description, quantity: 1, totalCents: line.amountCents }
      : {
          name: withPicks(
            countedLineName(line.quantity, line.lineName),
            cartLineDetail(line) === '' ? [] : [cartLineDetail(line)],
          ),
          quantity: line.quantity,
          totalCents: cents(line.unitCents * line.quantity),
        },
  );
}

export function receiptText(receipt: Receipt): string {
  const shown = receipt.lines.slice(0, MAX_LINES);
  const card = s.receipt.card(cardBrand(receipt.card?.brand), last4(receipt.card));
  return [
    receipt.merchant,
    `${s.receipt.heading} · ${receiptDate(receipt.at)}`,
    ...(receipt.orderNumber === undefined ? [] : [s.receipt.order(receipt.orderNumber)]),
    '',
    ...shown.map((line) => `${line.name}  ${formatEur(line.totalCents)}`),
    ...(receipt.lines.length > shown.length ? ['…'] : []),
    '',
    `${s.receipt.total}: ${formatEur(receipt.amountCents)}`,
    card === '' ? s.receipt.contactless : card,
    s.receipt.result[receipt.result],
  ].join('\n');
}
