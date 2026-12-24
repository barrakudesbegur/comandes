import { z } from 'zod';

import {
  CANCELLATION_KINDS,
  isCents,
  CANCELLED_BY,
  EVENT_LOG_ENTRY_TYPES,
  GIVE_AWAY_REASONS,
  HANDOVER_PAYMENT_METHODS,
  IDENTIFICATIONS,
  LINE_REMOVAL_REASONS,
  MAX_CUSTOM_AMOUNT_CENTS,
  MAX_LINE_QUANTITY,
  MAX_LINES_PER_ORDER,
  MAX_NOTE_LENGTH,
  MAX_PRICE_LABEL_LENGTH,
  ORDER_CHANNELS,
  ORDER_STATUSES,
  PAYMENT_CHOICES,
  TICKET_STATUSES,
} from '@comandes/domain';

import {
  ApiClientId,
  Cents,
  CollaboratorId,
  CustomerId,
  CustomerToken,
  DeviceId,
  EventId,
  EXAMPLE_TIME,
  exampleId,
  LineId,
  MemberId,
  MenuEntryId,
  NonNegativeCents,
  OptionGroupId,
  OptionId,
  OrderId,
  PositiveCents,
  ProductId,
  Seq,
  StationId,
  TableId,
  text,
  Timestamp,
  VariantId,
  VatRate,
  Version,
} from '../primitives.ts';
import { component } from '../registry.ts';
import { CustomerProof } from './customer.ts';
import { Illustration, LineName, PriceLabel } from './menu.ts';
import {
  OnlinePayment,
  OrderMoney,
  Payment,
  PaymentProvider,
  PaymentRedirect,
  PaymentState,
  Refund,
  ReturnUrl,
  SaveCard,
} from './payment.ts';

export const OrderStatus = component('OrderStatus', z.enum(ORDER_STATUSES), {
  description:
    '`awaitingPayment` (paid now, not paid yet: no number, invisible to members) → `placed` → `ready` → ' +
    '`handedOver`; or `cancelled`, or `expired` (not paid within 15 minutes).',
});

export const OrderChannel = component('OrderChannel', z.enum(ORDER_CHANNELS));
export const PaymentChoice = component('PaymentChoice', z.enum(PAYMENT_CHOICES), {
  description:
    '`payNow` on the customer’s phone before it’s prepared, or `atHandover`: cash or card, when they get it or before ' +
    'it’s prepared (`hold`).',
});

export const HandoverPaymentMethod = component('HandoverPaymentMethod', z.enum(HANDOVER_PAYMENT_METHODS));

export const HandoverPayment = component(
  'HandoverPayment',
  z.discriminatedUnion('method', [
    z.object({
      method: z.literal('cash'),
      cashCents: PositiveCents.exactOptional().meta({
        description: 'What they’ll pay with: a note, or the exact amount (`quickTenders` in @comandes/domain).',
      }),
    }),
    z.object({ method: z.literal('card') }),
  ]),
  {
    description:
      'How the customer says they’ll pay at handover, so the member brings change or the card terminal. A hint, always ' +
      'optional: they can pay any way in the end.',
    examples: [{ method: 'card' }, { method: 'cash' }, { method: 'cash', cashCents: 2000 }],
  },
);

export const Hold = component(
  'Hold',
  z.object({
    at: Timestamp,
    memberId: MemberId.exactOptional().meta({
      description: 'The member who put it on hold. Absent when the event’s rule did, as it was placed (`payFirst`).',
    }),
    collector: z.object({ memberId: MemberId, at: Timestamp }).exactOptional().meta({
      description: 'The member going to collect («Hi vaig»), and since when. It counts for 5 minutes.',
    }),
    remindedAt: Timestamp.exactOptional().meta({ description: 'When the floor was told again: nobody had gone.' }),
  }),
  {
    description:
      'The order waits for its money before anyone prepares it (ADR 0018). It stays `placed`, with its number and its ' +
      'stock, and never expires by itself. It ends once it’s paid, or when a member lets it through.',
  },
);

// Handover --------------------------------------------------------------------------------------------------------

export const DeliveryDestination = component(
  'DeliveryDestination',
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('table'),
      tableId: TableId,
      tableLabel: z.string().meta({ description: 'The table’s label when the order was placed.' }),
    }),
    z.object({
      kind: z.literal('place'),
      place: z.string().meta({ description: 'Where the customer said they are.' }),
    }),
  ]),
);

export const FromPickup = component('FromPickup', z.object({ memberId: MemberId, at: Timestamp }), {
  description: 'The member who brought a pickup to the customer instead (`POST …/bring`, ADR 0014), and when.',
});

export const Handover = component(
  'Handover',
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('pickup'),
      destination: DeliveryDestination.exactOptional().meta({
        description:
          'Where the customer will be, when they said: if they don’t come, a member brings it there (ADR 0014).',
      }),
    }),
    z.object({
      kind: z.literal('delivery'),
      destination: DeliveryDestination,
      fromPickup: FromPickup.exactOptional().meta({
        description: 'Set when it was a pickup a member brought instead. Compare `at` with `readyAt`.',
      }),
    }),
    z.object({ kind: z.literal('onTheSpot') }),
  ]),
  {
    description:
      'How the customer gets the order: `pickup` at the bar once ready (with where they’ll be, if they said), ' +
      '`delivery` by a member to a table or a place (`fromPickup` when a member brought a pickup instead), or ' +
      '`onTheSpot` (members only: handed over to the member who took it, e.g. a sale at the bar counter; at once, or ' +
      'by itself once other stations have prepared it). An on-the-spot order has no number and is never on the ready ' +
      'board, and neither is a delivery.',
  },
);

/** Where to bring an order, as a request gives it: a table (its label is kept as it is now), or a place. */
export const DestinationInput = component(
  'DestinationInput',
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('table'),
      tableId: TableId.meta({ description: 'From a table QR, or picked from `GET /events/{eventId}/tables`.' }),
    }),
    z.object({ kind: z.literal('place'), place: text(80) }),
  ]),
  { strategy: 'input' },
);

export const HandoverInput = component(
  'HandoverInput',
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('pickup'),
      destination: DestinationInput.exactOptional().meta({
        description:
          'Optional: where the customer will be. If they don’t come for it, a member brings it there (ADR 0014).',
      }),
    }),
    z.object({ kind: z.literal('delivery'), destination: DestinationInput }),
    z.object({ kind: z.literal('onTheSpot') }),
  ]),
  {
    strategy: 'input',
    examples: [
      { kind: 'delivery', destination: { kind: 'table', tableId: 'k7m2q' } },
      { kind: 'pickup', destination: { kind: 'table', tableId: 'k7m2q' } },
      { kind: 'pickup' },
    ],
  },
);

// Lines -----------------------------------------------------------------------------------------------------------

export const GiveAwayReason = component('GiveAwayReason', z.enum(GIVE_AWAY_REASONS), {
  description:
    'Who it went to («A qui?»): `collaborator` (one of the event’s collaborators, such as the DJ), `member` (a ' +
    'member’s own drink), `customer` (a compensation: a mistake, a wait) or `other` (with a note). `prize` and ' +
    '`invitation` («Cortesia») are the earlier reasons, still accepted. New reasons may be added within /v1.',
});

export const GiveAwayInput = component(
  'GiveAwayInput',
  z
    .object({
      reason: GiveAwayReason,
      note: text(200).exactOptional(),
      collaboratorId: CollaboratorId.exactOptional().meta({
        description: 'With `collaborator`, and only then: one of the event’s collaborators.',
      }),
      recipientMemberId: MemberId.exactOptional().meta({ description: 'Only with `member`: whose own drink it is.' }),
    })
    .refine((value) => value.reason !== 'other' || value.note !== undefined, {
      error: 'A note is needed when the reason is other',
      path: ['note'],
    })
    .refine((value) => (value.reason === 'collaborator') === (value.collaboratorId !== undefined), {
      error: 'A collaborator goes with the reason collaborator, and only with it',
      path: ['collaboratorId'],
    })
    .refine((value) => value.recipientMemberId === undefined || value.reason === 'member', {
      error: 'A recipient member goes only with the reason member',
      path: ['recipientMemberId'],
    }),
  {
    strategy: 'input',
    description:
      'Hand the line over for free, with who it went to. Members only. `other` needs a note; `collaborator` needs ' +
      'one of the event’s collaborators: an unknown one is `invalidSelection` (`giveAwayCollaboratorUnknown`) when ' +
      'placing an order, and `validation` when giving a line away.',
    examples: [{ reason: 'collaborator', collaboratorId: exampleId('collaborator') }, { reason: 'customer' }],
  },
);

export const GiveAway = component(
  'GiveAway',
  z.object({
    reason: GiveAwayReason,
    note: z.string().exactOptional(),
    collaboratorId: CollaboratorId.exactOptional(),
    collaboratorName: z
      .string()
      .exactOptional()
      .meta({ description: 'The collaborator’s name when it was given, kept if they’re renamed or removed.' }),
    recipientMemberId: MemberId.exactOptional().meta({ description: 'With `member`: whose own drink it was.' }),
    memberId: MemberId.meta({ description: 'Who gave it away.' }),
    at: Timestamp,
  }),
  { description: 'The line is handed over for free. It isn’t a payment, so cash and card totals stay right.' },
);

export const LineRemoval = component(
  'LineRemoval',
  z.object({
    reason: z.enum(LINE_REMOVAL_REASONS),
    note: z.string().exactOptional(),
    memberId: MemberId,
    at: Timestamp,
  }),
  { description: 'The line was removed: it counts for nothing and gave its stock back.' },
);

export const PickedOption = component(
  'PickedOption',
  z.object({ optionId: OptionId, optionGroupId: OptionGroupId, name: z.string(), priceDeltaCents: Cents }),
);

export const LineHandover = component(
  'LineHandover',
  z.object({
    memberId: MemberId.exactOptional().meta({ description: 'Who handed it over, when known.' }),
    deviceId: DeviceId.exactOptional().meta({ description: 'On which device.' }),
    at: Timestamp,
  }),
  {
    description:
      'The line is in the customer’s hands. An order can be handed over in parts: a member hands over exactly what ' +
      'they carry. Lines of an order handed over whole before parts existed don’t have it: a `handedOver` order’s ' +
      'lines are all handed over.',
  },
);

export const Taken = component('Taken', z.object({ memberId: MemberId, at: Timestamp }), {
  description:
    '“I’m taking these”: a member is bringing these ready lines of a delivery (the customer’s “on its way”), since ' +
    '`at`.',
});

const lineMarks = {
  id: LineId,
  giveAway: GiveAway.exactOptional(),
  removed: LineRemoval.exactOptional(),
  readyAt: Timestamp.exactOptional().meta({
    description: 'When its station marked it ready. A custom amount is always ready: nobody prepares it.',
  }),
  handedOver: LineHandover.exactOptional(),
  taken: Taken.exactOptional().meta({
    description:
      'The member bringing it («De camí»), on a ready line only: what left the bar, not what got ready after. A line ' +
      'handed over keeps it, as who brought it.',
  }),
};

export const MenuEntryLine = component(
  'MenuEntryLine',
  z.object({
    ...lineMarks,
    kind: z.literal('menuEntry'),
    menuEntryId: MenuEntryId,
    productId: ProductId,
    productName: z.string(),
    variantId: VariantId,
    variantName: z.string().exactOptional().meta({ description: 'Only when the product has several variants.' }),
    options: z.array(PickedOption),
    lineName: LineName.meta({
      description:
        'What one of it is called, kept from placing (ADR 0011): show «Estrella», «2 Estrelles» (`countedLineName` ' +
        'in @comandes/domain). Lines placed before line names get the product’s name.',
    }),
    otherPicks: z.array(z.string()).meta({
      description: 'The variant and options the line name doesn’t say, in the menu’s order: «Fanta de taronja».',
    }),
    unitPriceCents: NonNegativeCents,
    priceLabel: PriceLabel.exactOptional().meta({
      description: 'The entry’s price label when it was placed (ADR 0013): show it under the line name, as is.',
    }),
    quantity: z.int().min(1).max(MAX_LINE_QUANTITY),
    totalCents: NonNegativeCents,
    vatRate: VatRate,
    alcohol: z.boolean(),
    stationId: StationId,
    note: z.string().exactOptional(),
    illustration: Illustration.exactOptional().meta({ description: 'The illustration it showed when ordered.' }),
  }),
  { description: 'A menu entry, as it was when the order was placed. Later menu changes never alter it.' },
);

export const CustomAmountLine = component(
  'CustomAmountLine',
  z.object({
    ...lineMarks,
    kind: z.literal('customAmount'),
    description: z.string(),
    unitPriceCents: PositiveCents,
    quantity: z.literal(1),
    totalCents: PositiveCents,
    vatRate: VatRate,
    alcohol: z.literal(false),
  }),
  { description: 'A charge for an amount a member typed in. No station, no stock.' },
);

export const OrderLine = component('OrderLine', z.discriminatedUnion('kind', [MenuEntryLine, CustomAmountLine]));

export const OrderLineInput = component(
  'OrderLineInput',
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('menuEntry'),
      menuEntryId: MenuEntryId,
      variantId: VariantId.meta({ description: 'Required even when the product has a single variant.' }),
      optionIds: z.array(OptionId).max(30).meta({ description: 'The options picked, in any order. `[]` for none.' }),
      quantity: z.int().min(1).max(MAX_LINE_QUANTITY),
      note: text(MAX_NOTE_LENGTH).exactOptional().meta({ description: 'Only for entries with `allowNotes`.' }),
      expectedPriceLabel: text(MAX_PRICE_LABEL_LENGTH)
        .nullable()
        .exactOptional()
        .meta({
          description:
            'The price label the line showed (ADR 0013), `null` for none. If the entry’s label is different now, the ' +
            'order is refused with `priceChanged`, whose `lines` carry the label now. Left out: not checked.',
        }),
      giveAway: GiveAwayInput.exactOptional(),
      handOverNow: z
        .boolean()
        .exactOptional()
        .meta({
          description:
            'Members only: handed over as the order is placed, such as a beer from the tray of a member walking between ' +
            'the tables. It never shows in a station’s queue; the rest of the order is prepared and handed over later.',
        }),
    }),
    z.object({
      kind: z.literal('customAmount'),
      description: text(80),
      amountCents: z
        .int()
        .min(1)
        .max(MAX_CUSTOM_AMOUNT_CENTS)
        .refine((value) => isCents(value)),
      giveAway: GiveAwayInput.exactOptional(),
      handOverNow: z
        .boolean()
        .exactOptional()
        .meta({
          description:
            'Members only: handed over as the order is placed, such as a beer from the tray of a member walking between ' +
            'the tables. It never shows in a station’s queue; the rest of the order is prepared and handed over later.',
        }),
    }),
  ]),
  {
    strategy: 'input',
    description: 'A line to order. Custom amounts, give-aways and `handOverNow` are for members only.',
    examples: [
      {
        kind: 'menuEntry',
        menuEntryId: exampleId('menuEntry'),
        variantId: exampleId('variant'),
        optionIds: [],
        quantity: 2,
      },
    ],
  },
);

// Tickets, progress -------------------------------------------------------------------------------------------------

export const StationTicket = component(
  'StationTicket',
  z.object({
    stationId: StationId,
    status: z.enum(TICKET_STATUSES).meta({ description: '`ready` once every line it holds is ready.' }),
    readyAt: Timestamp.exactOptional(),
    lineIds: z
      .array(LineId)
      .meta({ description: 'The lines this station prepares that aren’t handed over yet, ready or not.' }),
  }),
  {
    description:
      'The order’s lines for one station still to hand over. A part handed over leaves it, and a ticket with nothing ' +
      'left goes. The order is ready when all its tickets are. Each line says whether it’s ready (`readyAt`).',
  },
);

export const LinesInput = component(
  'LinesInput',
  z.object({
    lineIds: z
      .array(LineId)
      .min(1)
      .max(MAX_LINES_PER_ORDER)
      .exactOptional()
      .meta({ description: 'Only these lines. Left out: all of them.' }),
  }),
  { strategy: 'input', description: 'Which of the order’s lines a command is about.' },
);

export const Cancellation = component(
  'Cancellation',
  z.object({
    kind: z.enum(CANCELLATION_KINDS).meta({
      description:
        '`cancelled`: by the customer or a member. `rejected`: by the bar, with a reason. `allLinesRemoved`: every ' +
        'line was removed (a failed ID check on an order of drinks, say), so nothing was left to hand over.',
    }),
    by: z.enum(CANCELLED_BY),
    reason: z.string().exactOptional().meta({ description: 'Shown to the customer.' }),
    memberId: MemberId.exactOptional(),
  }),
);

export const OrderHistoryEntry = component(
  'OrderHistoryEntry',
  z.object({
    seq: Seq,
    type: z.enum(EVENT_LOG_ENTRY_TYPES),
    at: Timestamp,
    memberId: MemberId.exactOptional(),
    identification: z.enum(IDENTIFICATIONS).exactOptional(),
    approverId: MemberId.exactOptional(),
  }),
);

export const Order = component(
  'Order',
  z.object({
    id: OrderId,
    eventId: EventId,
    number: z.int().min(1).exactOptional().meta({
      description: 'The number to call out (1–99, then reused). Absent while awaiting payment, and on the spot.',
    }),
    status: OrderStatus,
    channel: OrderChannel,
    apiClientId: ApiClientId.exactOptional(),
    customerId: CustomerId.exactOptional(),
    customerName: z.string().exactOptional().meta({ description: 'The name to call out.' }),
    placedBy: z.object({ memberId: MemberId, deviceId: DeviceId }).exactOptional(),
    handover: Handover,
    paymentChoice: PaymentChoice.exactOptional().meta({ description: 'Customer orders only.' }),
    handoverPayment: HandoverPayment.exactOptional(),
    hold: Hold.exactOptional().meta({
      description:
        'Only on a `placed` order that still owes and has something to prepare. Tell the customer it’s waiting for its ' +
        'payment, not that it’s being prepared: a member comes to collect (delivery), or they pay at the bar (pickup). ' +
        'Offer paying on the phone too: it starts at once.',
    }),
    releasedAt: Timestamp.exactOptional().meta({ description: 'When its last hold ended and its stations got it.' }),
    lines: z.array(OrderLine).min(1),
    tickets: z.array(StationTicket),
    taken: Taken.exactOptional().meta({
      description:
        'The latest line `taken` among the lines still to hand over; absent when nobody carries any. Each line has its ' +
        'own: read those.',
    }),
    cancellation: Cancellation.exactOptional(),
    paymentState: PaymentState,
    refunded: z.boolean().meta({ description: 'Whether any money went back (or is going back).' }),
    money: OrderMoney,
    payments: z.array(Payment),
    refunds: z.array(Refund),
    history: z
      .array(OrderHistoryEntry)
      .exactOptional()
      .meta({ description: 'Members only: what happened to it, in order.' }),
    createdAt: Timestamp,
    placedAt: Timestamp.exactOptional(),
    readyAt: Timestamp.exactOptional().meta({ description: 'When everything still to hand over became ready.' }),
    handedOverAt: Timestamp.exactOptional().meta({
      description: 'When its last part was handed over. Each line has its own `handedOver`.',
    }),
    closedAt: Timestamp.exactOptional(),
    expiresAt: Timestamp.exactOptional().meta({ description: 'While awaiting payment: when it expires.' }),
    autoClosed: z.boolean().meta({ description: 'Closed as handed over by the event’s closing.' }),
    updatedAt: Timestamp,
    seq: Seq.meta({ description: 'The event log entry of its last change.' }),
    version: Version,
  }),
  {
    description:
      'One customer’s request for products at an event. Payment progress (`paymentState`) is separate from the ' +
      'order’s progress (`status`). It can be handed over in parts: each line says when it’s ready (`readyAt`) and ' +
      'handed over (`handedOver`), and the order stays `placed` or `ready`, keeping its number, until every line is.',
  },
);

export const OrderCreateInput = component(
  'OrderCreateInput',
  z.object({
    lines: z.array(OrderLineInput).min(1).max(MAX_LINES_PER_ORDER),
    handover: HandoverInput,
    paymentChoice: PaymentChoice.exactOptional().meta({
      description: 'Required for customer orders; members leave it out.',
    }),
    handoverPayment: HandoverPayment.exactOptional().meta({
      description: 'With `atHandover` only, and optional. It can be said later too (`PUT …/handover-payment`).',
    }),
    customerName: text(40).exactOptional(),
    expectedTotalCents: NonNegativeCents.exactOptional().meta({
      description:
        'The total the app showed (after give-aways). Required for customer orders: if the price changed, the order ' +
        'is refused with `priceChanged` and the new total. Send each line’s `expectedPriceLabel` too, so a label ' +
        'that changed at the same price is caught.',
    }),
    atStationId: StationId.exactOptional().meta({
      description:
        'On the spot, from a member working at a station’s bar view on their own phone or tablet: that station’s ' +
        'lines are done as the order is placed, as on its shared device. A shared device always uses its own station.',
    }),
    paymentProvider: PaymentProvider.exactOptional().meta({
      description:
        'With `payNow`: who takes the payment. Default `stripe` (`payment` in the response). `paycomet` while the ' +
        'event has `paycomet`, `redsys` while it has `redsys` (`redirect` in the response); if it’s switched off ' +
        'meanwhile, or the bank’s page can’t start it, the order is refused with `paymentProviderChanged`: pay with ' +
        'Stripe instead.',
    }),
    returnUrl: ReturnUrl.exactOptional().meta({
      description:
        'With `paymentProvider` `paycomet` or `redsys`: where the customer comes back to (`PaymentRedirect`).',
    }),
    saveCard: SaveCard.exactOptional(),
  }),
  {
    strategy: 'input',
    examples: [
      {
        lines: [
          {
            kind: 'menuEntry',
            menuEntryId: exampleId('menuEntry'),
            variantId: exampleId('variant'),
            optionIds: [],
            quantity: 2,
          },
        ],
        handover: { kind: 'delivery', destination: { kind: 'table', tableId: 'k7m2q' } },
        paymentChoice: 'payNow',
        customerName: 'Laia',
        expectedTotalCents: 600,
      },
    ],
  },
);

export const IssuedCustomer = component(
  'IssuedCustomer',
  z.object({ customerId: CustomerId, token: CustomerToken, customerProof: CustomerProof }),
  {
    description:
      'A new customer. Keep the token on the phone: it’s the only way back to these orders. Send `customerId` and ' +
      '`customerProof`, never the token, to your own server.',
  },
);

export const OrderCreated = component(
  'OrderCreated',
  z.object({
    order: Order,
    customer: IssuedCustomer.exactOptional().meta({ description: 'When this order created the customer.' }),
    payment: OnlinePayment.exactOptional().meta({ description: 'With `payNow` on Stripe: confirm it with Stripe.js.' }),
    redirect: PaymentRedirect.exactOptional().meta({
      description: 'With `payNow` on a bank’s page (PAYCOMET or Redsys): send the customer to `redirect.url`.',
    }),
  }),
);

export const OrderReason = component('OrderReason', z.object({ reason: text(200).exactOptional() }), {
  strategy: 'input',
});

export const RejectInput = component('RejectInput', z.object({ reason: text(200) }), {
  strategy: 'input',
  description: 'The reason is shown to the customer.',
});

export const RemoveLineInput = component(
  'RemoveLineInput',
  z.object({ reason: z.enum(LINE_REMOVAL_REASONS), note: text(200).exactOptional() }),
  {
    strategy: 'input',
    description:
      'With `idCheckFailed` (alcohol lines only) no approval is needed, and what was paid for the line goes back ' +
      'automatically, by the method it was paid with.',
  },
);

export const TakeInput = component('TakeInput', z.object({ orderIds: z.array(OrderId).min(1).max(50) }), {
  strategy: 'input',
  description: '“M’ho emporto”: ready deliveries this member is bringing.',
});

export const BringInput = component(
  'BringInput',
  z
    .object({
      tableId: TableId.exactOptional().meta({ description: 'Where to bring it, when the pickup didn’t say.' }),
      place: text(80).exactOptional().meta({ description: 'Or a place, in words. Not with `tableId`.' }),
      take: z.boolean().exactOptional().meta({
        description: 'Also take what’s ready, as `POST …/orders/take` does: «Portar-la» in one tap.',
      }),
    })
    .refine((body) => body.tableId === undefined || body.place === undefined, {
      path: ['place'],
      error: 'A table or a place, not both.',
    }),
  {
    strategy: 'input',
    description:
      'A table or a place replaces the pickup’s own location; left out, the pickup’s own is used, and a pickup with ' +
      'none is refused with `validation` on `destination`.',
    examples: [{ take: true }, { tableId: 'k7m2q', take: true }, { place: 'Al costat de l’escenari' }],
  },
);

export const PayAtHandoverInput = component(
  'PayAtHandoverInput',
  z.object({ handoverPayment: HandoverPayment.exactOptional() }),
  { strategy: 'input', examples: [{}, { handoverPayment: { method: 'card' } }] },
);

export const HandoverPaymentInput = component(
  'HandoverPaymentInput',
  z.object({
    handoverPayment: HandoverPayment.nullable().meta({ description: '`null` takes it back.' }),
  }),
  { strategy: 'input', examples: [{ handoverPayment: { method: 'cash', cashCents: 2000 } }] },
);

export const ChangeHandoverInput = component(
  'ChangeHandoverInput',
  z.object({
    handover: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('pickup'), destination: DestinationInput.exactOptional() }),
      z.object({ kind: z.literal('delivery'), destination: DestinationInput }),
    ]),
  }),
  {
    strategy: 'input',
    examples: [{ handover: { kind: 'delivery', destination: { kind: 'table', tableId: 'k7m2q' } } }],
  },
);

export const OrderLineSummary = component(
  'OrderLineSummary',
  z.object({
    id: LineId,
    name: z.string().meta({ description: 'The product, or the custom amount’s description.' }),
    variantName: z.string().exactOptional(),
    optionNames: z.array(z.string()),
    lineName: LineName.meta({
      description: 'What one of it is called (ADR 0011); a custom amount’s is its description, in both.',
    }),
    otherPicks: z.array(z.string()).meta({ description: 'The picks the line name doesn’t say.' }),
    priceLabel: PriceLabel.exactOptional().meta({ description: 'Its price label when it was placed (ADR 0013).' }),
    quantity: z.int().min(1),
    totalCents: NonNegativeCents,
    giveAway: z.boolean(),
    illustration: Illustration.exactOptional(),
  }),
  { description: 'A line as a customer sees it on a pay page: what it is, how many, and what it costs.' },
);

export const PayLink = component(
  'PayLink',
  z.object({
    eventId: EventId,
    orderId: OrderId,
    number: z.int().min(1).exactOptional(),
    status: OrderStatus,
    balanceCents: NonNegativeCents.meta({ description: 'What is left to pay. 0 once paid.' }),
    currency: z.literal('eur'),
    lines: z.array(OrderLineSummary).meta({ description: 'The lines still on the order.' }),
    expiresAt: Timestamp,
    confirming: z.boolean().exactOptional().meta({
      description:
        '`true`: a card is being charged for it already (`Payment.confirming`). Wait, and offer no way to pay.',
    }),
  }),
  { description: 'What a member’s pay QR shows on the customer’s phone.' },
);

/** What webhooks and the public stream carry about an order: never the customer token, never personal data. */
export const OrderSummary = component(
  'OrderSummary',
  z.object({
    id: OrderId,
    number: z.int().min(1).exactOptional(),
    status: OrderStatus,
    channel: OrderChannel,
    customerId: CustomerId.exactOptional().meta({
      description: 'Which customer placed it, so a receiver can notify the right phone.',
    }),
    apiClientId: ApiClientId.exactOptional(),
    handover: Handover,
    paymentState: PaymentState,
    held: z.literal(true).exactOptional().meta({
      description: 'On hold: nobody prepares it until it’s paid, or a member lets it through (`Order.hold`).',
    }),
    refunded: z.boolean(),
    totalCents: NonNegativeCents.meta({ description: 'What it costs (`money.dueCents`).' }),
    balanceCents: NonNegativeCents,
    takenAt: Timestamp.exactOptional().meta({
      description: 'While a member is bringing some of it: when the latest part was taken (`order.taken`).',
    }),
    reason: z.string().exactOptional().meta({ description: 'The cancellation or rejection reason, for the customer.' }),
    updatedAt: Timestamp,
    version: Version,
  }),
  {
    examples: [
      {
        id: exampleId('order'),
        number: 12,
        status: 'ready',
        channel: 'customer',
        customerId: exampleId('customer'),
        handover: { kind: 'delivery', destination: { kind: 'table', tableId: 'k7m2q', tableLabel: '🌵' } },
        paymentState: 'paid',
        refunded: false,
        totalCents: 600,
        balanceCents: 0,
        updatedAt: EXAMPLE_TIME,
        version: 3,
      },
    ],
  },
);
