import type { z } from 'zod';

import type { Report } from '@comandes/contract';

import {
  COLLABORATOR_KIND_LABELS,
  GIVE_AWAY_LABELS,
  methodLabel,
  REFUND_REASON_LABELS,
  type ReportRows,
} from '../reports/rows.ts';
import type { SheetTab } from './google.ts';

/**
 * The data tabs of an event's sheet, from the report (W2b's `reports.get`, with member names filled in) and the
 * detail rows (`reports.lines`). Pure, so it's tested on its own. docs/ops/sheets-template.md lists the same tabs
 * and columns for whoever makes the template: its charts and formatting read these tabs, and every sync overwrites
 * their columns.
 *
 * Money is in euros, as numbers (12.5 for 12,50 €), so the template's currency format and its sums work. Times are
 * Europe/Madrid, as text (`2026-12-27 21:05`).
 */

export type ReportView = z.output<typeof Report>;

export interface SheetInput {
  readonly eventName: string;
  readonly report: ReportView;
  readonly rows?: ReportRows;
  /** Member names for the detail tabs (give-aways and refunds name who did them). */
  readonly memberNames?: ReadonlyMap<string, string>;
}

export const SHEET_TABS = {
  summary: 'Resum',
  byEntry: 'Per producte',
  units: 'Unitats',
  byMethod: 'Per mètode',
  byMember: 'Per membre',
  byStation: 'Per estació',
  byCashBox: 'Per caixa',
  reasons: 'Motius',
  giveAways: 'Invitacions',
  collaborators: 'Col·laboradors',
  refunds: 'Devolucions',
  vat: 'IVA',
  unpaid: 'Sense cobrar',
} as const;

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** Cents as euros: 1250 → 12.5. */
export function euros(cents: number): number {
  return cents / 100;
}

const timeFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Madrid',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** `2026-12-27T20:05:00Z` → `2026-12-27 21:05` (Europe/Madrid). */
export function localTime(iso: string): string {
  return timeFormat.format(new Date(iso));
}

const STATUS_LABELS = {
  pending: 'Pendent',
  succeeded: 'Fet',
  failed: 'Fallat',
} as const;

function orderLabel(number: number | undefined, orderId: string): string {
  return number === undefined ? orderId : String(number);
}

/** An entry's row name: with the price label it was sold at, if any (ADR 0013): «Cartró normal · Des de la Quina 3». */
function entryName(row: { readonly name: string; readonly priceLabel?: string }): string {
  return row.priceLabel === undefined ? row.name : `${row.name} · ${row.priceLabel}`;
}

export function buildSheetTabs(input: SheetInput): readonly SheetTab[] {
  const { report } = input;
  const names = input.memberNames ?? new Map<string, string>();
  const nameOf = (id: string | undefined): string => (id === undefined ? '' : (names.get(id) ?? id));

  const sales = sum(report.salesByEntry.map((row) => row.grossCents));
  const paid = sum(report.byMethod.map((row) => row.paymentsCents));
  const refunded = sum(report.byMethod.map((row) => row.refundsCents));
  const givenAway = sum(report.giveAways.map((row) => row.valueCents));
  const cashDifference = sum(report.byCashBox.map((row) => row.differenceCents ?? 0));
  const unpaid = sum(report.unpaidAutoClosed.map((row) => row.balanceCents));

  const summary: SheetTab = {
    title: SHEET_TABS.summary,
    header: ['Concepte', 'Valor'],
    rows: [
      ['Esdeveniment', input.eventName],
      ['Actualitzat', localTime(report.generatedAt)],
      ['Definitiu', report.final ? 'Sí' : 'No'],
      ['Unitats venudes', report.unitsSold],
      ['Vendes (€)', euros(sales)],
      ['Cobrat (€)', euros(paid)],
      ['Retornat (€)', euros(refunded)],
      ['Net (€)', euros(paid - refunded)],
      ['Invitacions (€)', euros(givenAway)],
      ['Diferència de caixa (€)', euros(cashDifference)],
      ['Pendent de cobrar (€)', euros(unpaid)],
    ],
  };

  const byEntry: SheetTab = {
    title: SHEET_TABS.byEntry,
    header: ['Producte', 'Unitats', 'Import (€)', 'Unitats invitades'],
    rows: report.salesByEntry.map((row) => [entryName(row), row.quantity, euros(row.grossCents), row.giveAwayQuantity]),
  };

  const units: SheetTab = {
    title: SHEET_TABS.units,
    header: ['Producte', 'Venudes', 'Invitades', 'Total'],
    rows: report.salesByEntry.map((row) => [
      entryName(row),
      row.quantity,
      row.giveAwayQuantity,
      row.quantity + row.giveAwayQuantity,
    ]),
  };

  // Phone payments by provider once a bank's page (PAYCOMET, Redsys) took some (ADR 0015, 0017).
  const splitPhones = report.byMethod.some((row) => row.provider !== undefined && row.provider !== 'stripe');
  const byMethod: SheetTab = {
    title: SHEET_TABS.byMethod,
    header: ['Mètode', 'Cobraments', 'Cobrat (€)', 'Retornat (€)', 'Net (€)'],
    rows: report.byMethod.map((row) => [
      methodLabel(row.method, row.provider, splitPhones),
      row.count,
      euros(row.paymentsCents),
      euros(row.refundsCents),
      euros(row.paymentsCents - row.refundsCents),
    ]),
  };

  const byMember: SheetTab = {
    title: SHEET_TABS.byMember,
    header: ['Membre', 'Comandes', 'Cobrat (€)'],
    rows: report.byMember.map((row) => [row.name, row.orders, euros(row.paymentsCents)]),
  };

  const byStation: SheetTab = {
    title: SHEET_TABS.byStation,
    header: ['Estació', 'Comandes', 'Unitats', 'Import (€)'],
    rows: report.byStation.map((row) => [row.name, row.orders, row.units, euros(row.grossCents)]),
  };

  const byCashBox: SheetTab = {
    title: SHEET_TABS.byCashBox,
    header: ['Caixa', 'Esperat (€)', 'Comptat (€)', 'Diferència (€)'],
    rows: report.byCashBox.map((row) => [
      row.label,
      euros(row.expectedCents),
      row.countedCents === undefined ? '' : euros(row.countedCents),
      row.differenceCents === undefined ? '' : euros(row.differenceCents),
    ]),
  };

  const reasons: SheetTab = {
    title: SHEET_TABS.reasons,
    header: ['Tipus', 'Motiu', 'Quantitat', 'Import (€)'],
    rows: [
      ...report.giveAways.map((row) => [
        'Invitació',
        GIVE_AWAY_LABELS[row.reason],
        row.quantity,
        euros(row.valueCents),
      ]),
      ...report.refunds.map((row) => [
        'Devolució',
        REFUND_REASON_LABELS[row.reason],
        row.count,
        euros(row.amountCents),
      ]),
    ],
  };

  const giveAways: SheetTab = {
    title: SHEET_TABS.giveAways,
    // «A qui» goes last, so the template's charts on the earlier columns keep reading the same ones.
    header: ['Comanda', 'Producte', 'Unitats', 'Valor (€)', 'Motiu', 'Nota', 'Membre', 'Hora', 'A qui'],
    rows: (input.rows?.lines ?? [])
      .filter((line) => line.giveAway !== undefined && line.removed === undefined)
      .map((line) => [
        orderLabel(line.orderNumber, line.orderId),
        line.variant === undefined ? line.name : `${line.name} · ${line.variant}`,
        line.quantity,
        euros(line.totalCents),
        line.giveAway === undefined ? '' : GIVE_AWAY_LABELS[line.giveAway.reason],
        line.giveAway?.note ?? '',
        nameOf(line.giveAway?.memberId),
        localTime(line.placedAt),
        line.giveAway?.collaboratorName ?? nameOf(line.giveAway?.recipientMemberId),
      ]),
  };

  const collaborators: SheetTab = {
    title: SHEET_TABS.collaborators,
    header: ['Col·laborador', 'Tipus', 'Unitats', 'Valor (€)', 'Previstes', 'Queden'],
    rows: (report.giveAwaysByCollaborator ?? []).map((row) => [
      row.name,
      row.kind === undefined ? '' : COLLABORATOR_KIND_LABELS[row.kind],
      row.quantity,
      euros(row.valueCents ?? 0),
      row.allowance ?? '',
      row.allowance === undefined ? '' : row.allowance - row.quantity,
    ]),
  };

  const bankRoute = (route: string): 'paycomet' | 'redsys' | undefined =>
    route === 'paycomet' || route === 'redsys' ? route : undefined;
  const splitRefunds =
    splitPhones || (input.rows?.refunds ?? []).some((refund) => bankRoute(refund.route) !== undefined);
  const refunds: SheetTab = {
    title: SHEET_TABS.refunds,
    header: ['Comanda', 'Mètode', 'Import (€)', 'Estat', 'Motiu', 'Nota', 'Membre', 'Aprovat per', 'Hora'],
    rows: (input.rows?.refunds ?? []).map((refund) => [
      orderLabel(refund.orderNumber, refund.orderId),
      methodLabel(refund.method, bankRoute(refund.route) ?? 'stripe', splitRefunds),
      euros(refund.amountCents),
      STATUS_LABELS[refund.status],
      REFUND_REASON_LABELS[refund.reason],
      refund.note ?? '',
      nameOf(refund.memberId),
      nameOf(refund.approverId),
      localTime(refund.createdAt),
    ]),
  };

  const vat: SheetTab = {
    title: SHEET_TABS.vat,
    header: ['IVA (%)', 'Brut (€)', 'Base (€)', 'IVA (€)'],
    rows: report.vat.map((row) => [row.vatRate, euros(row.grossCents), euros(row.baseCents), euros(row.vatCents)]),
  };

  const unpaidTab: SheetTab = {
    title: SHEET_TABS.unpaid,
    header: ['Comanda', 'Pendent (€)'],
    rows: report.unpaidAutoClosed.map((row) => [orderLabel(row.number, row.orderId), euros(row.balanceCents)]),
  };

  return [
    summary,
    byEntry,
    units,
    byMethod,
    byMember,
    byStation,
    byCashBox,
    reasons,
    giveAways,
    collaborators,
    refunds,
    vat,
    unpaidTab,
  ];
}
