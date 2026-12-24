import { z } from 'zod';

import {
  ASK_CASH_AMOUNT_MODES,
  DEFAULT_ASK_CASH_AMOUNT,
  DEFAULT_CUSTOMER_RATE_LIMITS,
  DEFAULT_TABLE_LINK_TEMPLATE,
  DEFAULT_PAY_FIRST,
  EVENT_STATUSES,
  isTableLinkTemplate,
  MAX_TABLE_LINK_TEMPLATE_LENGTH,
  PAY_FIRST_MODES,
  RATE_LIMIT_PERIODS,
  TABLE_LINK_TEMPLATE_PATTERN,
  UNPAID_ORDER_CEILING,
} from '@comandes/domain';

import {
  EventId,
  EXAMPLE_TIME,
  exampleId,
  MemberId,
  NonNegativeCents,
  PositiveCents,
  Seq,
  text,
  Timestamp,
  Url,
  VatRate,
} from '../primitives.ts';
import { component } from '../registry.ts';
import { PaymentProvider } from './payment.ts';

export const EventStatus = component('EventStatus', z.enum(EVENT_STATUSES), {
  description:
    '`draft` while it’s prepared, `open` while orders happen, `closed` after. Only an open event takes orders.',
});

export const Slug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
  .min(2)
  .max(48)
  .meta({ description: 'Used in links, e.g. `quina-2026`.', examples: ['quina-2026'] });

export const CustomerOrdering = component(
  'CustomerOrdering',
  z.object({
    paused: z
      .boolean()
      .meta({ description: 'While paused, new customer orders get `orderingPaused`. Member orders still work.' }),
    message: z
      .string()
      .exactOptional()
      .meta({ description: 'What to show while paused, e.g. «La barra està plena, torna-ho a provar en uns minuts».' }),
  }),
);

export const UnpaidOrderLimits = component(
  'UnpaidOrderLimits',
  z.object({
    maxOpenOrders: z.int().min(0).meta({ description: 'Open orders paid at handover a customer may have at once.' }),
    maxTotalCents: NonNegativeCents.meta({ description: 'What those orders may add up to.' }),
  }),
  {
    description:
      'A ceiling on what a customer may have unpaid at once, against abuse: far above what anyone orders, and the same ' +
      'at every event. Orders paid now don’t count. Nothing to show: large orders wait for their money instead ' +
      '(`payFirst`).',
    examples: [UNPAID_ORDER_CEILING],
  },
);

export const PayFirst = component(
  'PayFirst',
  z.object({
    mode: z.enum(PAY_FIRST_MODES),
    aboveCents: PositiveCents.meta({
      description:
        'With `above`: what a customer may owe, all their open orders together, before their next one waits. Kept with ' +
        'the other modes.',
    }),
  }),
  {
    description:
      'Which orders paid at handover are collected before they’re prepared (ADR 0018): `never`, `above` an amount, or ' +
      '`always`. They start on hold (`Order.hold`). `startsOnHold` in @comandes/domain says it for a cart, to tell the ' +
      'customer before they order. Members can hold or release any order whatever this says.',
    examples: [DEFAULT_PAY_FIRST],
  },
);

export const AskCashAmount = component('AskCashAmount', z.enum(ASK_CASH_AMOUNT_MODES), {
  description:
    'Where a customer paying cash at handover is asked what they’ll hand over (`HandoverPayment.cashCents`), so the ' +
    'member brings the change: `always` (as they pick cash before ordering, and on the order’s page until it’s ' +
    'paid), `afterOrdering` (only on the order’s page, until it’s paid) or `never`. A manager’s choice for the ' +
    'customer apps to follow; the API takes `cashCents` whatever it says.',
  examples: [DEFAULT_ASK_CASH_AMOUNT],
});

const organizationShape = {
  name: text(120),
  taxId: text(20).meta({ description: 'The NIF.' }),
  address: text(200),
  email: z.email(),
  phone: text(30).exactOptional(),
  privacyUrl: Url.exactOptional(),
  legalUrl: Url.exactOptional(),
};

export const Organization = component('Organization', z.object(organizationShape), {
  description: 'Who sells, at every event: shown before paying, as consumer law asks.',
});

export const OrganizationInput = component('OrganizationInput', z.object(organizationShape), { strategy: 'input' });

export const EventNotices = component(
  'EventNotices',
  z.object({
    ageRestriction: z
      .string()
      .meta({ description: 'The 18+ notice, shown on entries with alcohol and on the event home.' }),
    noWithdrawal: z.string().meta({ description: 'Shown at checkout: there is no right of withdrawal.' }),
    notAnInvoice: z.string().meta({ description: 'Shown on order confirmations (ADR 0008).' }),
  }),
  { description: 'Texts the customer apps must show, in Catalan.' },
);

export const StripePublic = component(
  'StripePublic',
  z.object({
    publishableKey: z
      .string()
      .regex(/^pk_(?:live|test)_\w+$/u)
      .meta({
        description: 'Load Stripe.js with this key. A test-mode environment hands out the test key.',
        examples: ['pk_test_51Example'],
      }),
    livemode: z.boolean(),
    captureMethod: z.literal('automatic_async').meta({
      description:
        "The capture method of every online PaymentIntent. Pass it to Elements' `captureMethod` in the deferred-intent flow, or `confirmPayment` refuses the intent.",
    }),
    paymentMethodConfiguration: z
      .string()
      .regex(/^pmc_[A-Za-z0-9]+$/u)
      .meta({
        description: 'Pass to Elements as `paymentMethodConfiguration`; the PaymentIntent uses the same configuration.',
        examples: ['pmc_1Example'],
      }),
  }),
);

export const PaycometPublic = component(
  'PaycometPublic',
  z.object({
    livemode: z.boolean().meta({ description: 'False on a test terminal: no real money moves.' }),
  }),
  {
    description:
      'Present while this event’s customers pay on PAYCOMET’s page: then «Pagar ara» places the order with ' +
      '`paymentProvider: "paycomet"` and sends the customer to `redirect.url` (ADR 0015).',
  },
);

export const RedsysPublic = component(
  'RedsysPublic',
  z.object({
    livemode: z.boolean().meta({ description: 'False on a test terminal: no real money moves.' }),
    bizumRequest: z
      .boolean()
      .exactOptional()
      .meta({
        description:
          'Whether customers can pay with Bizum from your own page: they type their mobile, and ' +
          '`POST …/orders/{orderId}/bizum-request` sends a payment request to their bank’s app, where they approve it ' +
          '(Redsys’s Bizum «request to pay»). False or absent: Bizum is only on Redsys’s page.',
      }),
    savedCards: z.boolean().exactOptional().meta({
      description: 'Whether customers may keep their card here: `saveCard`, then `POST …/saved-card-payment`.',
    }),
    cardForm: z
      .boolean()
      .exactOptional()
      .meta({
        description:
          'Whether customers may type their card on your own page, in Redsys’s frame: `POST …/card-form`, then ' +
          '`POST …/orders/{orderId}/card-form-payment` (ADR 0021). False or absent, or if the frame doesn’t answer: the ' +
          'card on Redsys’s page (`POST …/payment-redirect`).',
      }),
  }),
  {
    description:
      'Present while this event’s customers pay on Redsys (Banco Sabadell): then «Pagar ara» places the order with ' +
      '`paymentProvider: "redsys"`, and either sends the customer to `redirect.url` (card, and Bizum, on Redsys’s ' +
      'page) or, with `bizumRequest`, asks for Bizum from your own page (ADR 0017).',
  },
);

export const OnlinePayments = component(
  'OnlinePayments',
  z.object({
    provider: PaymentProvider.meta({
      description:
        'Who the customer apps pay with now: the manager’s choice; without one, `redsys` where it’s set up, else ' +
        '`stripe` (ADR 0017).',
    }),
    available: z.array(PaymentProvider).meta({
      description:
        'The providers set up and working in this environment, Redsys first. A manager can choose among them.',
    }),
  }),
  { description: 'Who takes payments on customers’ phones at this event (ADR 0015, 0017).' },
);

const publicEventShape = {
  id: EventId,
  slug: Slug,
  name: text(80),
  status: EventStatus,
  startsAt: Timestamp.exactOptional(),
  endsAt: Timestamp.exactOptional(),
  timeZone: z.literal('Europe/Madrid'),
  currency: z.literal('eur'),
  defaultVatRate: VatRate,
  customerOrdering: CustomerOrdering,
  unpaidOrderLimits: UnpaidOrderLimits,
  payFirst: PayFirst,
  askCashAmount: AskCashAmount,
  seller: Organization.exactOptional().meta({
    description:
      'The organization (`GET /organization`). Left out until an admin fills it in; an open event always has one.',
  }),
  notices: EventNotices,
  stripe: StripePublic.exactOptional().meta({
    description:
      'Present while Stripe is set up. Pay with Stripe.js when `paycomet` and `redsys` are absent, and as the fallback ' +
      'when the API answers `paymentProviderChanged`. With none, offer only paying at handover.',
  }),
  paycomet: PaycometPublic.exactOptional().meta({
    description:
      'Present while this event’s customers pay on PAYCOMET’s page. It comes and goes when a manager switches ' +
      'provider (`event.updated`): read it at each «Pagar ara».',
  }),
  redsys: RedsysPublic.exactOptional().meta({
    description:
      'Present while this event’s customers pay on Redsys’s page: place the order with `paymentProvider: "redsys"`. ' +
      'It comes and goes when a manager switches provider (`event.updated`), and is never there with `paycomet`: ' +
      'read it at each «Pagar ara».',
  }),
  webPush: z
    .object({
      vapidPublicKey: z
        .string()
        .regex(/^[\w-]{80,100}$/u)
        .meta({
          description: 'comandes’ VAPID public key (base64url), for `pushManager.subscribe({ applicationServerKey })`.',
        }),
    })
    .exactOptional()
    .meta({ description: 'Left out when comandes’ Web Push is off.' }),
  seq: Seq.exactOptional().meta({ description: 'The event log position when this was read.' }),
};

export const PublicEvent = component('PublicEvent', z.object(publicEventShape), {
  description: 'An event’s public info, for customer apps.',
  examples: [
    {
      id: exampleId('event'),
      slug: 'quina-2026',
      name: 'Quina Musical 2026',
      status: 'open',
      startsAt: EXAMPLE_TIME,
      timeZone: 'Europe/Madrid',
      currency: 'eur',
      defaultVatRate: 10,
      customerOrdering: { paused: false },
      unpaidOrderLimits: UNPAID_ORDER_CEILING,
      payFirst: DEFAULT_PAY_FIRST,
      askCashAmount: DEFAULT_ASK_CASH_AMOUNT,
      seller: {
        name: 'Barrakudes',
        taxId: 'G00000000',
        address: 'Begur',
        email: 'hola@example.org',
        privacyUrl: 'https://comandes.barrakudesbegur.org/privacitat',
      },
      notices: {
        ageRestriction: 'No venem alcohol a menors de 18 anys.',
        noWithdrawal: 'No hi ha dret de desistiment.',
        notAnInvoice: 'Això no és una factura.',
      },
      stripe: {
        publishableKey: 'pk_test_51Example',
        livemode: false,
        captureMethod: 'automatic_async',
        paymentMethodConfiguration: 'pmc_1Example',
      },
    },
  ],
});

export const EventSummary = component(
  'EventSummary',
  z.object({
    id: EventId,
    slug: Slug,
    name: text(80),
    status: EventStatus,
    startsAt: Timestamp.exactOptional(),
    endsAt: Timestamp.exactOptional(),
    customerOrdering: CustomerOrdering.meta({
      description:
        'Whether customers can order now, as on `GET /events/{eventId}`: only an open event not paused takes orders.',
    }),
  }),
  { description: 'An event in a list: enough to show it and link to it. Its public info is `GET /events/{eventId}`.' },
);

export const UpcomingEvents = component(
  'UpcomingEvents',
  z.object({
    events: z.array(EventSummary).meta({
      description: 'The open events first, then the drafts, soonest first. Empty when there are none.',
    }),
  }),
  {
    description: 'The events anyone can see listed, as the customer app’s front page shows them.',
    examples: [
      {
        events: [
          {
            id: exampleId('event'),
            slug: 'quina-2026',
            name: 'Quina Musical 2026',
            status: 'draft',
            startsAt: EXAMPLE_TIME,
            customerOrdering: { paused: false },
          },
        ],
      },
    ],
  },
);

export const EventSummaries = component(
  'EventSummaries',
  z.object({
    events: z.array(EventSummary).meta({
      description: 'Every event, any status, newest first (by start date, else creation). Never the demo event.',
    }),
  }),
  { description: 'Every event, for a server to pick one: quina’s Admin links a game to an event by its name.' },
);

export const RateLimit = component(
  'RateLimit',
  z.object({ limit: z.int().min(1), periodSeconds: z.union(RATE_LIMIT_PERIODS.map((p) => z.literal(p))) }),
  { description: 'At most `limit` requests per `periodSeconds` (10 or 60, as Cloudflare counts).' },
);

export const CustomerRateLimits = component(
  'CustomerRateLimits',
  z.object({ ordersPerCustomer: RateLimit, ordersPerIp: RateLimit, customersPerIp: RateLimit }),
  {
    description:
      'Rate limits on customers. Mainly per customer token; the per-IP ceiling stays high because hundreds of phones ' +
      'share a few carrier IPs.',
    examples: [DEFAULT_CUSTOMER_RATE_LIMITS],
  },
);

export const TableLinkTemplate = component(
  'TableLinkTemplate',
  z
    .string()
    .max(MAX_TABLE_LINK_TEMPLATE_LENGTH)
    .regex(TABLE_LINK_TEMPLATE_PATTERN)
    .refine((value) => isTableLinkTemplate(value), { error: 'Not a table link template' }),
  {
    description:
      'The link a table’s QR code opens, with `{tableId}` (required) and `{eventSlug}` (optional) to fill in ' +
      '(`tableLink` in @comandes/domain). `https://`, or `http://` only for localhost. Copied with the venue map, ' +
      'since printed QR codes depend on both.',
    examples: [DEFAULT_TABLE_LINK_TEMPLATE, 'https://quina.barrakudesbegur.org/?taula={tableId}'],
  },
);

export const Event = component(
  'Event',
  z.object({
    ...publicEventShape,
    venueAddress: z.string().exactOptional().meta({ description: 'Needed for the event’s Stripe Terminal Location.' }),
    tableLinkTemplate: TableLinkTemplate,
    customerRateLimits: CustomerRateLimits,
    managerIds: z.array(MemberId),
    onlinePayments: OnlinePayments,
    sheetUrl: Url.exactOptional().meta({ description: 'The event’s Google Sheet.' }),
    copiedFromEventId: EventId.exactOptional(),
    openedAt: Timestamp.exactOptional(),
    closedAt: Timestamp.exactOptional(),
    createdAt: Timestamp,
    updatedAt: Timestamp,
  }),
  { description: 'An event, as members see it.' },
);

export const EventInput = component(
  'EventInput',
  z.object({
    slug: Slug,
    name: text(80),
    startsAt: Timestamp.exactOptional(),
    endsAt: Timestamp.exactOptional(),
    venueAddress: text(200).exactOptional(),
    tableLinkTemplate: TableLinkTemplate.exactOptional().meta({
      description:
        'Default: this environment’s customer app, `<origin>/{eventSlug}/t/{tableId}` (in production ' +
        `\`${DEFAULT_TABLE_LINK_TEMPLATE}\`). The server fills it in.`,
    }),
    defaultVatRate: VatRate.exactOptional(),
    payFirst: PayFirst.exactOptional(),
    askCashAmount: AskCashAmount.exactOptional(),
    customerRateLimits: CustomerRateLimits.exactOptional(),
    notices: EventNotices.exactOptional(),
  }),
  { strategy: 'input' },
);

/** Edits: send only what changes. `null` clears an optional field. */
export const EventPatch = component(
  'EventPatch',
  z.object({
    slug: Slug.exactOptional(),
    name: text(80).exactOptional(),
    startsAt: Timestamp.nullable().exactOptional(),
    endsAt: Timestamp.nullable().exactOptional(),
    venueAddress: text(200).nullable().exactOptional(),
    tableLinkTemplate: TableLinkTemplate.nullable()
      .exactOptional()
      .meta({ description: '`null` goes back to the default, this environment’s customer app.' }),
    defaultVatRate: VatRate.exactOptional(),
    payFirst: PayFirst.exactOptional(),
    askCashAmount: AskCashAmount.exactOptional(),
    customerRateLimits: CustomerRateLimits.exactOptional(),
    notices: EventNotices.exactOptional(),
    onlinePaymentProvider: PaymentProvider.exactOptional().meta({
      description:
        'Who customers pay with on their phone from now on: the next «Pagar ara» uses it, with no reload. One not set ' +
        'up in this environment gets `featureDisabled` (`feature` names it). Tap to Pay stays on Stripe.',
    }),
  }),
  { strategy: 'input', description: 'Send only the fields that change; `null` clears an optional one.' },
);
