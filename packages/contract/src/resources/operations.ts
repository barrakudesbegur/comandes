import { z } from 'zod';

import { CASH_BOX_KINDS, MAX_ALLOWANCE } from '@comandes/domain';

import {
  Cents,
  CashBoxId,
  CollaboratorId,
  EventId,
  MemberId,
  MenuEntryId,
  NonNegativeCents,
  OrderId,
  PayToken,
  PaymentId,
  PositiveCents,
  StationId,
  text,
  Timestamp,
  Url,
} from '../primitives.ts';
import { component } from '../registry.ts';
import { CollaboratorKind } from './collaborator.ts';
import { DevicePlatform } from './member.ts';
import { GiveAwayReason } from './order.ts';
import { PaymentMethod, PaymentProvider, RefundReason, VatBreakdownRow } from './payment.ts';

/** Stations, cash boxes, Stripe Terminal, unmatched payments, metrics and the report. */

export const Station = component(
  'Station',
  z.object({
    id: StationId,
    name: z.string(),
    sortOrder: z.int(),
    prepares: z.boolean().meta({
      description:
        'Whether orders are prepared here. `false` for a station whose products are handed out as they are, such as ' +
        '«Cartrons»: its tickets start ready for every kind of handover, so an order with nothing else to prepare is ' +
        'ready at once (handed over at once, on the spot), and it has no queue in the bar view.',
    }),
    cashBoxId: CashBoxId.meta({ description: 'The box for cash taken on this station’s shared devices.' }),
    createdAt: Timestamp,
  }),
  { description: 'A place where orders are prepared, such as the bar. Each menu entry goes to one station.' },
);

export const StationInput = component(
  'StationInput',
  z.object({
    name: text(40),
    sortOrder: z.int().exactOptional(),
    prepares: z
      .boolean()
      .exactOptional()
      .meta({ description: 'Default `true`. A change applies to orders placed from then on.' }),
  }),
  { strategy: 'input' },
);

export const CashCount = component(
  'CashCount',
  z.object({
    countedCents: NonNegativeCents,
    differenceCents: Cents.meta({ description: 'counted − expected: negative when cash is missing.' }),
    note: z.string().exactOptional(),
    countedBy: MemberId,
    approverId: MemberId.exactOptional(),
    at: Timestamp,
  }),
);

export const CashBox = component(
  'CashBox',
  z.object({
    id: CashBoxId,
    kind: z.enum(CASH_BOX_KINDS),
    stationId: StationId.exactOptional(),
    memberId: MemberId.exactOptional(),
    label: z.string().meta({ description: 'The station’s name, or the member’s short name.' }),
    floatCents: NonNegativeCents.exactOptional(),
    paymentsCents: NonNegativeCents.meta({ description: 'Succeeded cash payments into it.' }),
    refundsCents: NonNegativeCents.meta({ description: 'Succeeded cash refunds out of it.' }),
    expectedCents: Cents.meta({ description: 'float + payments − refunds.' }),
    count: CashCount.exactOptional().meta({ description: 'Once a manager counted it.' }),
  }),
  { description: 'A place that holds cash: a station’s box, or the cash a member carries around the tables.' },
);

export const FloatInput = component('FloatInput', z.object({ floatCents: NonNegativeCents }), { strategy: 'input' });

export const CashCountInput = component(
  'CashCountInput',
  z.object({ countedCents: NonNegativeCents, note: text(200).exactOptional() }),
  { strategy: 'input' },
);

export const TerminalInfo = component(
  'TerminalInfo',
  z.object({
    locationId: z.string().exactOptional().meta({ description: 'The event’s Stripe Terminal Location.' }),
    tapToPay: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('enabled') }),
      z.object({
        kind: z.literal('disabled'),
        reason: z.enum(['notApproved', 'unsupportedPlatform', 'appTooOld', 'noLocation', 'switchedOff']),
      }),
    ]),
  }),
  { description: 'Whether Tap to Pay can be used on this platform and build.' },
);

export const ConnectionToken = component('ConnectionToken', z.object({ secret: z.string() }), {
  description: 'For the Stripe Terminal SDK’s token provider.',
});

export const UnmatchedPayment = component(
  'UnmatchedPayment',
  z.object({
    id: PaymentId,
    eventId: EventId,
    amountCents: PositiveCents,
    stripePaymentIntentId: z.string(),
    note: z.string().exactOptional().meta({ description: 'What was typed in Stripe’s Terminal app.' }),
    cardBrand: z.string().exactOptional(),
    last4: z
      .string()
      .regex(/^\d{4}$/u)
      .exactOptional(),
    takenAt: Timestamp,
  }),
  { description: 'A card payment taken in Stripe’s own Terminal app whose note didn’t match an order.' },
);

export const PayLinkIssued = component(
  'PayLinkIssued',
  z.object({ payToken: PayToken, url: Url.meta({ description: 'For the QR.' }), expiresAt: Timestamp }),
  { description: 'A pay QR: shows the customer what the order still owes, and lets them pay it on their phone.' },
);

const entryCount = z.object({ menuEntryId: MenuEntryId, name: z.string(), quantity: z.int().min(0) });

/** Give-aways to one collaborator: every collaborator of the event, given something or not. */
export const CollaboratorGiveAways = component(
  'CollaboratorGiveAways',
  z.object({
    collaboratorId: CollaboratorId,
    name: z.string(),
    kind: CollaboratorKind.exactOptional().meta({ description: 'Absent for a collaborator no longer on the list.' }),
    allowance: z.int().min(0).max(MAX_ALLOWANCE).exactOptional(),
    quantity: z.int().min(0).meta({ description: 'Units given away to them.' }),
    valueCents: NonNegativeCents.exactOptional().meta({
      description: 'Those units at the menu price they were ordered at. Money figures: managers and admins only.',
    }),
  }),
);

export const Metrics = component(
  'Metrics',
  z.object({
    at: Timestamp,
    orders: z.object({
      waiting: z.int().min(0).meta({ description: 'Placed, not ready yet.' }),
      ready: z.int().min(0),
      handedOver: z.int().min(0),
      cancelled: z.int().min(0),
      averagePlacedToReadySeconds: z.number().min(0).exactOptional(),
      byChannel: z.object({ customer: z.int().min(0), member: z.int().min(0) }),
    }),
    topEntries: z.array(entryCount).meta({ description: 'Units sold, most first.' }),
    giveAways: z
      .object({
        byReason: z.array(
          z.object({
            reason: GiveAwayReason,
            quantity: z.int().min(0),
            valueCents: NonNegativeCents.exactOptional().meta({ description: 'Money figures only.' }),
          }),
        ),
        byCollaborator: z.array(CollaboratorGiveAways).meta({ description: 'Most given first.' }),
      })
      .exactOptional()
      .meta({ description: 'Give-aways by who they went to, and by collaborator.' }),
    limitedStock: z.array(z.object({ menuEntryId: MenuEntryId, name: z.string(), remaining: z.int().min(0) })),
    income: z
      .object({
        totalCents: Cents,
        byMethod: z.array(
          z.object({
            method: PaymentMethod,
            provider: PaymentProvider.exactOptional().meta({
              description: '`customerPhone` only: one row per provider that took payments.',
            }),
            amountCents: Cents,
          }),
        ),
        refundsCents: NonNegativeCents,
        giveAwayCents: NonNegativeCents,
      })
      .exactOptional()
      .meta({ description: 'Money figures: managers and admins only.' }),
  }),
  { description: 'Live figures for the event.' },
);

export const Report = component(
  'Report',
  z.object({
    eventId: EventId,
    generatedAt: Timestamp,
    final: z.boolean().meta({ description: 'Whether the event is closed and every box counted.' }),
    unitsSold: z.int().min(0),
    salesByEntry: z.array(
      z.object({
        menuEntryId: MenuEntryId,
        name: z.string(),
        priceLabel: z
          .string()
          .exactOptional()
          .meta({
            description:
              'The price label its lines were sold at (ADR 0013): an entry sold at several has a row for each, and one ' +
              'without a label.',
          }),
        quantity: z.int().min(0),
        grossCents: NonNegativeCents,
        giveAwayQuantity: z.int().min(0),
      }),
    ),
    byMethod: z.array(
      z.object({
        method: PaymentMethod,
        provider: PaymentProvider.exactOptional().meta({
          description:
            '`customerPhone` only: one row per provider, to check against Stripe’s dashboard, PAYCOMET’s panel and ' +
            'Redsys’s admin module.',
        }),
        count: z.int().min(0),
        paymentsCents: NonNegativeCents,
        refundsCents: NonNegativeCents,
      }),
    ),
    byMember: z.array(
      z.object({ memberId: MemberId, name: z.string(), orders: z.int().min(0), paymentsCents: NonNegativeCents }),
    ),
    byStation: z.array(
      z.object({
        stationId: StationId,
        name: z.string(),
        orders: z.int().min(0),
        units: z.int().min(0),
        grossCents: NonNegativeCents,
      }),
    ),
    byCashBox: z.array(
      z.object({
        cashBoxId: CashBoxId,
        label: z.string(),
        expectedCents: Cents,
        countedCents: NonNegativeCents.exactOptional(),
        differenceCents: Cents.exactOptional(),
      }),
    ),
    giveAways: z.array(z.object({ reason: GiveAwayReason, quantity: z.int().min(0), valueCents: NonNegativeCents })),
    giveAwaysByCollaborator: z
      .array(CollaboratorGiveAways)
      .exactOptional()
      .meta({ description: 'Every collaborator, with what they were given and its value, most given first.' }),
    refunds: z.array(z.object({ reason: RefundReason, count: z.int().min(0), amountCents: NonNegativeCents })),
    vat: z.array(VatBreakdownRow),
    unpaidAutoClosed: z
      .array(z.object({ orderId: OrderId, number: z.int().min(1).exactOptional(), balanceCents: PositiveCents }))
      .meta({ description: 'Orders the closing handed over that still owed money.' }),
    sheetUrl: Url.exactOptional(),
  }),
  { description: 'The event report: sales, money by method, member, station and box, give-aways, refunds, VAT.' },
);

export const SheetSync = component('SheetSync', z.object({ sheetUrl: Url, syncedAt: Timestamp }));

export const TerminalQuery = z.object({
  platform: DevicePlatform,
  appVersion: text(40).exactOptional(),
});
