import { z } from 'zod';

import {
  CollaboratorId,
  LineId,
  MemberId,
  NonNegativeCents,
  OrderId,
  PaymentId,
  PositiveCents,
  RefundId,
  StationId,
  Timestamp,
  VatRate,
} from '@comandes/contract';
import {
  type Cents,
  type CollaboratorKind,
  GIVE_AWAY_REASONS,
  type GiveAwayReason,
  LINE_KINDS,
  LINE_REMOVAL_REASONS,
  ORDER_CHANNELS,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_PROVIDERS,
  type PaymentMethod,
  type PaymentProvider,
  REFUND_REASONS,
  REFUND_ROUTES,
  REFUND_STATUSES,
  type RefundReason,
} from '@comandes/domain';

/**
 * The event's detail rows, for the per-line CSV (`GET /events/{id}/report.csv`), the sheet's detail tabs and the
 * archive at close. W2b's room query `reports.lines` builds them from the orders (it owns the order data); W3 owns
 * these shapes and turns them into CSV and sheet rows.
 */

export const ReportLine = z.object({
  orderId: OrderId,
  orderNumber: z.int().min(1).exactOptional(),
  channel: z.enum(ORDER_CHANNELS),
  orderStatus: z.enum(ORDER_STATUSES),
  placedAt: Timestamp,
  handedOverAt: Timestamp.exactOptional(),
  autoClosed: z.boolean(),
  lineId: LineId,
  kind: z.enum(LINE_KINDS),
  /** The product's name, or a custom amount's description. */
  name: z.string(),
  variant: z.string().exactOptional(),
  options: z.array(z.string()),
  quantity: z.int().min(1),
  unitPriceCents: z.int(),
  /** The price label it was sold at (ADR 0013). */
  priceLabel: z.string().exactOptional(),
  totalCents: z.int(),
  vatRate: VatRate,
  stationId: StationId.exactOptional(),
  stationName: z.string().exactOptional(),
  giveAway: z
    .object({
      reason: z.enum(GIVE_AWAY_REASONS),
      note: z.string().exactOptional(),
      /** With `collaborator`: who, and their name now (or as it was given, if they're gone). */
      collaboratorId: CollaboratorId.exactOptional(),
      collaboratorName: z.string().exactOptional(),
      recipientMemberId: MemberId.exactOptional(),
      memberId: MemberId,
    })
    .exactOptional(),
  removed: z.object({ reason: z.enum(LINE_REMOVAL_REASONS) }).exactOptional(),
  /** What refunds of lines returned for this line. */
  refundedCents: NonNegativeCents,
  placedByMemberId: MemberId.exactOptional(),
  /** The methods of the order's succeeded payments. */
  paymentMethods: z.array(z.enum(PAYMENT_METHODS)),
  /** Who took its succeeded payments on the customer's phone (ADR 0015). Absent: none, or rows made before. */
  phoneProviders: z.array(z.enum(PAYMENT_PROVIDERS)).exactOptional(),
});
export type ReportLine = z.output<typeof ReportLine>;

export const ReportRefund = z.object({
  refundId: RefundId,
  orderId: OrderId,
  orderNumber: z.int().min(1).exactOptional(),
  paymentId: PaymentId,
  method: z.enum(PAYMENT_METHODS),
  route: z.enum(REFUND_ROUTES),
  amountCents: PositiveCents,
  status: z.enum(REFUND_STATUSES),
  reason: z.enum(REFUND_REASONS),
  note: z.string().exactOptional(),
  memberId: MemberId.exactOptional(),
  approverId: MemberId.exactOptional(),
  createdAt: Timestamp,
});
export type ReportRefund = z.output<typeof ReportRefund>;

export const ReportRows = z.object({ lines: z.array(ReportLine), refunds: z.array(ReportRefund) });
export type ReportRows = z.output<typeof ReportRows>;

// Catalan labels ------------------------------------------------------------------------------------------------

export const METHOD_LABELS: Readonly<Record<PaymentMethod, string>> = {
  customerPhone: 'Mòbil del client',
  tapToPay: 'Tap to Pay',
  externalTerminal: 'Datàfon',
  cash: 'Efectiu',
};

export const PROVIDER_LABELS: Readonly<Record<PaymentProvider, string>> = {
  stripe: 'Stripe',
  paycomet: 'Paycomet',
  redsys: 'Redsys',
};

/**
 * A method's label. Phone payments say their provider once a bank's page took some (`split`): «Mòbil del client ·
 * Stripe», «Mòbil del client · Redsys». While only Stripe did, plain «Mòbil del client», as before.
 */
export function methodLabel(method: PaymentMethod, provider: PaymentProvider | undefined, split: boolean): string {
  if (method !== 'customerPhone' || !split) return METHOD_LABELS[method];
  return `${METHOD_LABELS.customerPhone} · ${PROVIDER_LABELS[provider ?? 'stripe']}`;
}

export const GIVE_AWAY_LABELS: Readonly<Record<GiveAwayReason, string>> = {
  collaborator: 'Col·laborador',
  member: 'Membre',
  customer: 'Client',
  other: 'Altres',
  prize: 'Premi',
  invitation: 'Cortesia',
};

export const COLLABORATOR_KIND_LABELS: Readonly<Record<CollaboratorKind, string>> = {
  dj: 'DJ',
  band: 'Grup',
  crew: 'Muntatge',
  townHall: 'Ajuntament',
  other: 'Altres',
};

export const REFUND_REASON_LABELS: Readonly<Record<RefundReason, string>> = {
  idCheckFailed: 'Sense DNI',
  orderCancelled: 'Comanda cancel·lada',
  lineRemoved: 'Línia treta',
  givenAway: 'Invitació',
  overpaid: 'Pagat de més',
  mistake: 'Error',
  complaint: 'Queixa',
  other: 'Altres',
};

const CHANNEL_LABELS = { customer: 'Client', member: 'Membre' } as const;

const STATUS_LABELS = {
  awaitingPayment: 'Esperant el pagament',
  placed: 'Feta',
  ready: 'Llesta',
  handedOver: 'Lliurada',
  cancelled: 'Cancel·lada',
  expired: 'Caducada',
} as const;

const REMOVAL_LABELS = { idCheckFailed: 'Sense DNI', cancelled: 'Cancel·lada', other: 'Altres' } as const;

// CSV ------------------------------------------------------------------------------------------------------------

/**
 * Cents as a decimal number with a comma (`12,50`, `-0,50`): what a spreadsheet in a Catalan or Spanish locale
 * reads as a number. Exact: no floating point.
 */
export function decimalComma(amount: Cents | number): string {
  const negative = amount < 0;
  const absolute = Math.abs(amount);
  const text = `${String(Math.floor(absolute / 100))},${String(absolute % 100).padStart(2, '0')}`;
  return negative ? `-${text}` : text;
}

/**
 * One CSV field: quoted when it holds the separator, a quote or a line break, and with a leading apostrophe when
 * it would start a formula (`=`, `+`, `-`, `@`, tab, CR), so a product name can't run in the treasurer's Excel.
 * Numbers and money (`{ cents }`, written with a decimal comma) are never escaped.
 */
export type CsvValue = string | number | { readonly cents: number };

export function csvField(value: CsvValue): string {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'object') return decimalComma(value.cents);
  const safe = /^[=+\-@\t\r]/u.test(value) ? `'${value}` : value;
  return /[;"\r\n]/u.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export const CSV_COLUMNS = [
  'Comanda',
  'Número',
  'Canal',
  'Estat',
  'Feta',
  'Lliurada',
  'Tancada en tancar',
  'Línia',
  'Tipus',
  'Producte',
  'Variant',
  'Opcions',
  'Quantitat',
  'Preu unitari (€)',
  'Total (€)',
  'IVA (%)',
  'Estació',
  'Invitació',
  'Col·laborador',
  'Nota de la invitació',
  'Treta',
  'Retornat (€)',
  'Cobrat amb',
  // Last, so the columns before it stay where they were (ADR 0013).
  'Etiqueta del preu',
] as const;

/** How a line's order was paid: its methods, a phone payment once per provider when they're told apart. */
function paymentLabels(line: ReportLine, split: boolean): string[] {
  return [...new Set(line.paymentMethods)].flatMap((method) =>
    method === 'customerPhone' && split
      ? (line.phoneProviders ?? ['stripe']).map((provider) => methodLabel(method, provider, true))
      : [METHOD_LABELS[method]],
  );
}

/**
 * The per-line CSV for the treasurer: one row per order line, with its order, how the order was paid and what was
 * refunded. Semicolon-separated, decimal commas, CRLF, with a UTF-8 BOM: what Excel and LibreOffice open correctly by
 * a double click in a Catalan or Spanish locale (docs/plan.md › Decisions log).
 */
export function reportCsv(rows: Pick<ReportRows, 'lines'>): string {
  const lines = [CSV_COLUMNS.map(csvField).join(';')];
  const ordered = [...rows.lines].sort((a, b) =>
    a.placedAt === b.placedAt ? a.lineId.localeCompare(b.lineId) : a.placedAt.localeCompare(b.placedAt),
  );
  const split = rows.lines.some((line) => line.phoneProviders?.some((provider) => provider !== 'stripe') === true);
  for (const line of ordered) {
    const fields: CsvValue[] = [
      line.orderId,
      line.orderNumber ?? '',
      CHANNEL_LABELS[line.channel],
      STATUS_LABELS[line.orderStatus],
      line.placedAt,
      line.handedOverAt ?? '',
      line.autoClosed ? 'Sí' : 'No',
      line.lineId,
      line.kind === 'customAmount' ? 'Import lliure' : 'Producte',
      line.name,
      line.variant ?? '',
      line.options.join(', '),
      line.quantity,
      { cents: line.unitPriceCents },
      { cents: line.totalCents },
      line.vatRate,
      line.stationName ?? '',
      line.giveAway === undefined ? '' : GIVE_AWAY_LABELS[line.giveAway.reason],
      line.giveAway?.collaboratorName ?? '',
      line.giveAway?.note ?? '',
      line.removed === undefined ? '' : REMOVAL_LABELS[line.removed.reason],
      { cents: line.refundedCents },
      paymentLabels(line, split).join(', '),
      line.priceLabel ?? '',
    ];
    lines.push(fields.map(csvField).join(';'));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
