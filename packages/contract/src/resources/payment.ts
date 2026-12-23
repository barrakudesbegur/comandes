import { z } from 'zod';

import {
  CARD_BRANDS,
  PAYMENT_METHODS,
  PAYMENT_PROVIDERS,
  PAYMENT_STATES,
  PAYMENT_STATUSES,
  REFUND_REASONS,
  REFUND_ROUTES,
  REFUND_STATUSES,
  TAP_TO_PAY_SOURCES,
} from '@comandes/domain';

import {
  CashBoxId,
  Currency,
  DeviceId,
  LineId,
  MemberId,
  NonNegativeCents,
  OrderId,
  PaymentId,
  PositiveCents,
  RefundId,
  text,
  Timestamp,
  VatRate,
} from '../primitives.ts';
import { component } from '../registry.ts';

export const PaymentMethod = component('PaymentMethod', z.enum(PAYMENT_METHODS), {
  description:
    '`customerPhone`: the customer pays on their own phone (Stripe.js, or a bank’s page). `tapToPay`: on a ' +
    'member’s phone. `externalTerminal`: a card terminal comandes doesn’t control, recorded by hand. `cash`.',
});

export const PaymentProvider = component('PaymentProvider', z.enum(PAYMENT_PROVIDERS), {
  description:
    'Who takes a payment on the customer’s phone. `stripe`: Stripe.js in the app’s own page (`OnlinePayment`). ' +
    '`paycomet`: PAYCOMET (Banco Sabadell’s TPV Virtual), on its own page (`PaymentRedirect`), with card, Apple Pay, ' +
    'Google Pay and Bizum. `redsys`: Redsys (Banco Sabadell’s TPV Virtual Redsys), on its own page, reached through ' +
    '`PaymentRedirect.url`, with card and Bizum, and Apple Pay and Google Pay where the bank switches them on. The ' +
    'default where it’s set up (ADR 0017).',
});

export const PaymentStatus = component('PaymentStatus', z.enum(PAYMENT_STATUSES));
export const RefundStatus = component('RefundStatus', z.enum(REFUND_STATUSES));

export const PaymentState = component('PaymentState', z.enum(PAYMENT_STATES), {
  description:
    'What the order owes: `nothingDue` when it owes 0, otherwise `unpaid`, `partlyPaid` or `paid`. Whether money ' +
    'went back is `refunded`, separately.',
});

const takenBy = z
  .object({ memberId: MemberId, deviceId: DeviceId })
  .meta({ description: 'The member and device that took it.' });

const paymentBase = {
  id: PaymentId,
  orderId: OrderId,
  amountCents: PositiveCents,
  status: PaymentStatus,
  createdAt: Timestamp,
  succeededAt: Timestamp.exactOptional(),
  failureReason: z.string().exactOptional(),
};

export const Payment = component(
  'Payment',
  z.discriminatedUnion('method', [
    z.object({
      ...paymentBase,
      method: z.literal('customerPhone'),
      provider: PaymentProvider.exactOptional().meta({ description: 'Who took it. Absent means `stripe`.' }),
      stripePaymentIntentId: z.string().exactOptional(),
      paycometOrder: z
        .string()
        .exactOptional()
        .meta({ description: 'PAYCOMET’s reference for it (`order`), to find it in PAYCOMET’s panel.' }),
      redsysOrder: z.string().max(12).exactOptional().meta({
        description: 'Redsys’s order number for it (`Ds_Merchant_Order`), to find it in Redsys’s admin module.',
      }),
      bizumRequest: z
        .boolean()
        .exactOptional()
        .meta({
          description:
            '`true`: a Bizum request to pay, sent to the customer’s mobile (`POST …/bizum-request`). While it’s ' +
            '`pending`, the customer approves it in their bank’s app; Bizum waits 4 minutes from `createdAt`.',
        }),
      confirming: z
        .boolean()
        .exactOptional()
        .meta({
          description:
            '`true`: Redsys has been asked to charge a card for it and hasn’t said what became of it. Show it as being ' +
            'confirmed and offer no other way to pay: every other phone payment for the order gets `conflict` ' +
            'meanwhile. It’s settled within a minute and a half, or 5 if Redsys can’t be reached. The stream doesn’t carry ' +
            'a payment that fails, so read the order again every few seconds.',
        }),
    }),
    z.object({
      ...paymentBase,
      method: z.literal('tapToPay'),
      source: z.enum(TAP_TO_PAY_SOURCES).meta({
        description: 'Taken in the member app, or in Stripe’s own Terminal app (matched by the note).',
      }),
      stripePaymentIntentId: z.string(),
      takenBy: takenBy.exactOptional(),
    }),
    z.object({ ...paymentBase, method: z.literal('externalTerminal'), takenBy }),
    z.object({
      ...paymentBase,
      method: z.literal('cash'),
      tenderedCents: PositiveCents.meta({ description: 'What the customer handed over.' }),
      changeCents: NonNegativeCents,
      cashBoxId: CashBoxId,
      takenBy,
    }),
  ]),
  { description: 'Money received for an order by one method. An order can have several.' },
);

export const RefundReason = component('RefundReason', z.enum(REFUND_REASONS));

export const Refund = component(
  'Refund',
  z.object({
    id: RefundId,
    orderId: OrderId,
    paymentId: PaymentId,
    method: PaymentMethod,
    route: z.enum(REFUND_ROUTES).meta({
      description:
        '`stripe`: refunded through Stripe. `paycomet`: refunded through PAYCOMET. `redsys`: refunded through ' +
        'Redsys. `cashBox`: cash out of `cashBoxId`. `externalTerminal`: refunded by hand on the terminal, and ' +
        'recorded here.',
    }),
    amountCents: PositiveCents,
    status: RefundStatus,
    lineIds: z.array(LineId).meta({ description: 'The lines it covers. Empty for a refund of an amount.' }),
    reason: RefundReason,
    note: z.string().exactOptional(),
    memberId: MemberId.exactOptional().meta({ description: 'Who did it. Absent for automatic refunds (`overpaid`).' }),
    approverId: MemberId.exactOptional().meta({ description: 'The manager whose PIN approved it.' }),
    stripeRefundId: z.string().exactOptional(),
    cashBoxId: CashBoxId.exactOptional(),
    createdAt: Timestamp,
    succeededAt: Timestamp.exactOptional(),
  }),
  { description: 'Money returned for some or all of an order, by the method it was paid with.' },
);

export const VatBreakdownRow = component(
  'VatBreakdownRow',
  z.object({ vatRate: VatRate, grossCents: NonNegativeCents, baseCents: NonNegativeCents, vatCents: NonNegativeCents }),
);

export const OrderMoney = component(
  'OrderMoney',
  z.object({
    itemsCents: NonNegativeCents.meta({ description: 'Every line still on the order, give-aways included.' }),
    giveAwayCents: NonNegativeCents,
    dueCents: NonNegativeCents.meta({
      description: 'What the order costs: less give-aways, removed lines and refunds. 0 once cancelled or expired.',
    }),
    paidCents: NonNegativeCents.meta({ description: 'Succeeded payments minus succeeded refunds.' }),
    balanceCents: NonNegativeCents.meta({ description: 'What is still to pay.' }),
    refundedCents: NonNegativeCents,
    pendingCents: NonNegativeCents.meta({ description: 'Payments in progress.' }),
    vat: z.array(VatBreakdownRow).meta({ description: 'The VAT in what is due, per rate.' }),
  }),
);

/** For Stripe.js: confirm this with the Express Checkout Element or the Payment Element. */
export const OnlinePayment = component(
  'OnlinePayment',
  z.object({
    paymentId: PaymentId,
    clientSecret: z.string().meta({ description: 'The PaymentIntent’s client secret, for `stripe.confirmPayment`.' }),
    amountCents: PositiveCents,
    currency: Currency,
  }),
  {
    description:
      'A PaymentIntent for what the order still owes, in the fixed shape of Stripe’s deferred-intent flow: this ' +
      'amount in EUR, automatic payment methods, automatic capture, and no `setup_future_usage`. So a client can mount ' +
      'the Express Checkout Element in `payment` mode with the amount it shows, place the order in the element’s ' +
      '`confirm` event, and call `confirmPayment` with this `clientSecret`.',
  },
);

export const ReturnUrl = z
  .url({ protocol: /^https?$/u })
  .max(2000)
  .meta({
    description:
      'Where the bank’s page (PAYCOMET or Redsys) sends the customer back, in your own app: on one of your API client’s ' +
      '`allowedOrigins`, or it’s refused with `validation`. comandes adds `payment=ok` or `payment=ko` and ' +
      '`orderId` to its query. Left out, the customer lands on the order in comandes’ customer app, so a client ' +
      'with its own app always sends it.',
    examples: ['https://quina.barrakudesbegur.org/comanda'],
  });

export const PaymentRedirect = component(
  'PaymentRedirect',
  z.object({
    provider: PaymentProvider.meta({ description: '`paycomet` or `redsys`.' }),
    paymentId: PaymentId,
    url: z.url({ protocol: /^https$/u }).meta({
      description:
        'The bank’s payment page: PAYCOMET’s, or for Redsys comandes’ own page, which posts the signed form to ' +
        'Redsys’s page at once (Redsys’s page opens only from a form). Send the customer there in the same tab ' +
        '(`location.assign`), not in a frame: Apple Pay and Google Pay show only there.',
    }),
    amountCents: PositiveCents,
    currency: Currency,
    expiresAt: Timestamp.meta({
      description: 'After this the page may refuse to pay: ask for another (`POST …/payment-redirect`).',
    }),
  }),
  {
    description: [
      'A payment on the bank’s page (PAYCOMET or Redsys), for what the order still owes. Send the customer to ' +
        '`url`. They pay there by card, Bizum, Apple Pay or Google Pay, and come back to `returnUrl` with ' +
        '`payment=ok` or `payment=ko`.',
      '',
      '`payment=ok` only says they finished on the page: the order is paid when its payment succeeds ' +
        '(`order.payment_updated` on the customer’s stream, `paymentState` `paid`). Show «Confirmant el pagament…» ' +
        'until then. With `payment=ko`, offer another try: `POST …/payment-redirect` again.',
    ].join('\n'),
  },
);

export const BizumPhone = z
  .string()
  .min(1)
  .max(30)
  .meta({
    description:
      'The customer’s mobile, as they typed it: a Spanish one with or without `+34` (spaces and dashes are fine), ' +
      'or one from abroad with `+` and its country code. Bizum sends the request to the bank that number belongs to. ' +
      'Not a mobile: `validation`.',
    examples: ['600 00 00 01', '+34600000001'],
  });

export const BizumRequestInput = component(
  'BizumRequestInput',
  z.object({
    phone: BizumPhone,
    returnUrl: ReturnUrl.exactOptional().meta({
      description: 'Where Redsys’s page sends the customer back, when the answer is `redirect` (as `ReturnUrl`).',
    }),
  }),
  { strategy: 'input' },
);

export const BizumRequest = component(
  'BizumRequest',
  z.discriminatedUnion('outcome', [
    z.object({
      outcome: z.literal('sent'),
      paymentId: PaymentId,
      amountCents: PositiveCents,
      currency: Currency,
      expiresAt: Timestamp.meta({
        description: 'When Bizum stops waiting for the customer’s approval (4 minutes).',
      }),
    }),
    z.object({
      outcome: z.literal('redirect'),
      reason: z.enum(['noRequestToPay', 'backup', 'unavailable']).meta({
        description:
          '`noRequestToPay`: the customer’s bank has Bizum but takes no requests to pay; Redsys’s page opens on ' +
          'Bizum with the number filled in. `backup`: Bizum asks the customer to confirm on its own page (a code by ' +
          'SMS). `unavailable`: requests to pay can’t be sent now; Redsys’s page opens on Bizum.',
      }),
      redirect: PaymentRedirect,
    }),
    z.object({ outcome: z.literal('notBizum') }),
  ]),
  {
    description: [
      'What became of a Bizum request for what the order still owes.',
      '',
      '- `sent`: the request is in the customer’s bank app. Say «Accepta el pagament a l’app del teu banc», and wait ' +
        'for the order’s stream: the payment succeeds (`paymentState` `paid`) or fails. Bizum waits 4 minutes.',
      '- `redirect`: send the customer to `redirect.url`, as for any try on the bank’s page.',
      '- `notBizum`: that number has no Bizum. Nothing was sent; offer another number, or the card.',
    ].join('\n'),
  },
);

/** Asking to keep the card a payment on Redsys's page is made with (pay-by-reference). */
export const SaveCard = z.boolean().meta({
  description: 'Keep the card paid with on Redsys’s page (`redsys.savedCards`). Only when the customer ticked it.',
});

export const PaymentRedirectInput = component(
  'PaymentRedirectInput',
  z.object({ returnUrl: ReturnUrl.exactOptional(), saveCard: SaveCard.exactOptional() }),
  { strategy: 'input' },
);

export const SavedCard = component(
  'SavedCard',
  z.object({
    brand: z.enum(CARD_BRANDS).exactOptional(),
    last4: z
      .string()
      .regex(/^\d{4}$/u)
      .exactOptional(),
    expiry: z
      .string()
      .regex(/^\d{4}-(?:0[1-9]|1[0-2])$/u)
      .meta({ description: 'Its last month.', examples: ['2029-12'] }),
  }),
  { description: 'A card kept at this event, as the bank describes it. Its number never reaches comandes.' },
);

export const SavedCardState = component('SavedCardState', z.object({ card: SavedCard.nullable() }));

export const BrowserInfo = component(
  'BrowserInfo',
  z.object({
    language: z.string().min(1).max(35),
    colorDepth: z.int().min(1).max(64),
    screenWidth: z.int().min(1).max(100_000),
    screenHeight: z.int().min(1).max(100_000),
    timeZoneOffset: z.int().min(-840).max(840),
    javaEnabled: z.boolean().exactOptional(),
  }),
  {
    strategy: 'input',
    description:
      'For the bank’s 3-D Secure check: `navigator.language`, `screen.colorDepth`, `screen.width`, ' +
      '`screen.height`, `new Date().getTimezoneOffset()`.',
  },
);

export const SavedCardPaymentInput = component(
  'SavedCardPaymentInput',
  z.object({
    browser: BrowserInfo,
    returnUrl: ReturnUrl.exactOptional(),
  }),
  { strategy: 'input' },
);

export const SavedCardPayment = component(
  'SavedCardPayment',
  z.discriminatedUnion('outcome', [
    z.object({ outcome: z.literal('paid'), paymentId: PaymentId, amountCents: PositiveCents, currency: Currency }),
    z.object({
      outcome: z.literal('confirm'),
      redirect: PaymentRedirect,
    }),
    z.object({
      outcome: z.literal('pending'),
      paymentId: PaymentId,
      amountCents: PositiveCents,
      currency: Currency,
    }),
    z.object({
      outcome: z.literal('refused'),
      forgotten: z.boolean(),
    }),
  ]),
  { description: 'What became of a payment with the kept card: see `POST …/saved-card-payment`.' },
);

export const CardForm = component(
  'CardForm',
  z.object({
    frameUrl: z.url({ protocol: /^https$/u }).meta({
      description:
        'Redsys’s frame, without its query: the page adds the rest and its look (docs/spec/api.md › The card form).',
      examples: ['https://sis.redsys.es/sis/getInputNC'],
    }),
    merchantCode: z
      .string()
      .max(20)
      .meta({ description: 'For the frame’s `fuc`.', examples: ['999008881'] }),
    terminal: z
      .string()
      .max(3)
      .meta({ description: 'For the frame’s `terminal`.', examples: ['1'] }),
    order: z
      .string()
      .max(12)
      .meta({
        description: 'For the frame’s `order`: Redsys’s number for the payment this form will make, good for one.',
        examples: ['0412ABCDEFGH'],
      }),
    form: z.string().max(400).meta({ description: 'The form itself: send it back with the payment. Opaque.' }),
  }),
  { description: 'What a page needs to show Redsys’s card form, for one payment.' },
);

const typedCard = {
  form: z.string().min(1).max(400).meta({ description: '`CardForm.form`, of the frame the card was typed in.' }),
  operationId: z
    .string()
    .regex(/^[0-9A-Za-z]{8,64}$/u)
    .meta({ description: 'What the frame answered for the card typed (`idOper`): good for this payment only.' }),
  browser: BrowserInfo,
};

export const CardFormPaymentInput = component(
  'CardFormPaymentInput',
  z.object({ ...typedCard, returnUrl: ReturnUrl.exactOptional(), saveCard: SaveCard.exactOptional() }),
  { strategy: 'input' },
);

export const PayLinkCardFormInput = component('PayLinkCardFormInput', z.object(typedCard), { strategy: 'input' });

export const CardFormPayment = component(
  'CardFormPayment',
  z.discriminatedUnion('outcome', [
    z.object({ outcome: z.literal('paid'), paymentId: PaymentId, amountCents: PositiveCents, currency: Currency }),
    z.object({ outcome: z.literal('confirm'), redirect: PaymentRedirect }),
    z.object({ outcome: z.literal('pending'), paymentId: PaymentId, amountCents: PositiveCents, currency: Currency }),
    z.object({ outcome: z.literal('refused') }),
  ]),
  { description: 'What became of a payment with a card typed in the form: see `POST …/card-form-payment`.' },
);

export const CashPaymentInput = z.object({
  method: z.literal('cash'),
  amountCents: PositiveCents,
  tenderedCents: PositiveCents.exactOptional().meta({
    description: 'What the customer handed over. Defaults to the amount. The change comes back in the response.',
  }),
});

/** A Stripe PaymentIntent's id (`pi_…`). */
export const StripePaymentIntentId = z
  .string()
  .max(255)
  .regex(/^pi_[A-Za-z0-9_]+$/u)
  .meta({ description: 'A Stripe PaymentIntent id.', examples: ['pi_3Q0abcDEF123'] });

export const PaymentInput = component(
  'PaymentInput',
  z.discriminatedUnion('method', [
    CashPaymentInput,
    z.object({ method: z.literal('externalTerminal'), amountCents: PositiveCents }),
    z.object({
      method: z.literal('tapToPay'),
      amountCents: PositiveCents,
      paymentIntentId: StripePaymentIntentId.exactOptional().meta({
        description:
          'A card intent this member prepared (`POST /events/{eventId}/card-intents`) for exactly this amount: the ' +
          'payment uses it instead of a new one, so the device can show Tap to Pay’s screen before this call answers. ' +
          'Another amount, another member’s or a cancelled one is refused (`conflict`, `notFound`).',
      }),
    }),
  ]),
  {
    strategy: 'input',
    description:
      'A payment a member takes. `cash` and `externalTerminal` succeed at once. `tapToPay` creates a `card_present` ' +
      'PaymentIntent whose client secret the Stripe Terminal SDK confirms on the device. The customer’s own phone ' +
      'pays through `POST …/online-payment` instead.',
  },
);

export const CardIntentInput = component(
  'CardIntentInput',
  z.object({ amountCents: PositiveCents.meta({ description: 'What the press will charge. At least 0,50 €.' }) }),
  { strategy: 'input' },
);

export const CardIntent = component(
  'CardIntent',
  z.object({
    paymentIntentId: StripePaymentIntentId,
    clientSecret: z.string().meta({ description: 'For the Stripe Terminal SDK to retrieve the intent ahead.' }),
    amountCents: PositiveCents,
    expiresAt: Timestamp.meta({
      description: 'Not attached by then, it’s cancelled: prepare another before. About 15 minutes.',
    }),
  }),
  {
    description:
      'A `card_present` PaymentIntent made before Tap to Pay is pressed, for no order yet. The press attaches it ' +
      '(`createPayment` with `paymentIntentId`) while the device already shows Tap to Pay’s screen.',
  },
);

export const ChangePiece = component(
  'ChangePiece',
  z.object({ valueCents: PositiveCents, kind: z.enum(['note', 'coin']), count: z.int().min(1) }),
);

export const PaymentResult = component(
  'PaymentResult',
  z.object({
    payment: Payment,
    change: z
      .object({ changeCents: NonNegativeCents, pieces: z.array(ChangePiece) })
      .exactOptional()
      .meta({ description: 'Cash only: the change, and which notes and coins to hand back.' }),
    terminal: z
      .object({ clientSecret: z.string() })
      .exactOptional()
      .meta({ description: 'Tap to Pay only: confirm this with the Stripe Terminal SDK.' }),
  }),
);

export const RefundInput = component(
  'RefundInput',
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('lines'),
      lineIds: z.array(LineId).min(1).max(50),
      reason: RefundReason,
      note: text(200).exactOptional(),
    }),
    z.object({
      kind: z.literal('amount'),
      amountCents: PositiveCents,
      reason: RefundReason,
      note: text(200).exactOptional(),
    }),
  ]),
  {
    strategy: 'input',
    description:
      'Refund some lines (they stop counting), or an amount off the order. Either way it goes back by the methods it ' +
      'was paid with, newest payment first.',
  },
);
