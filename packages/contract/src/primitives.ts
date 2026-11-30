import { z } from 'zod';

import {
  CURRENCY,
  encodeUlid,
  ID_PREFIXES,
  type Id,
  type IdKind,
  idPattern,
  isCents,
  isId,
  isTableId,
  isToken,
  isVatRate,
  TABLE_ID_PATTERN,
  type TokenKind,
  tokenPattern,
} from '@comandes/domain';

import { component } from './registry.ts';

/**
 * Primitives, built from @comandes/domain's patterns and type guards. Each schema's output type is the domain's
 * branded type (`OrderId`, `Cents`…): the regex is what JSON Schema sees, and the `refine` with the domain's type
 * guard brands the value.
 */

/** 27 Dec 2026, 21:00 in Begur: the night of the Quina, for examples. */
export const EXAMPLE_TIME = '2026-12-27T20:00:00.000Z';
const EXAMPLE_TIME_MS = Date.parse(EXAMPLE_TIME);

/** A stable example id of a kind, e.g. `ord_01kdgc5m00…`, the same on every build. */
export function exampleId<K extends IdKind>(kind: K, n = 1): Id<K> {
  const random = new Uint8Array(10);
  const index = Object.keys(ID_PREFIXES).indexOf(kind);
  random[0] = index;
  random[9] = n;
  const id = `${ID_PREFIXES[kind]}_${encodeUlid(EXAMPLE_TIME_MS + n, random)}`;
  if (!isId(kind, id)) throw new Error(`Bad example id ${id}`);
  return id;
}

const ID_DESCRIPTIONS: Readonly<Record<IdKind, string>> = {
  event: 'An event',
  order: 'An order',
  line: 'An order line',
  payment: 'A payment',
  refund: 'A refund',
  member: 'A member',
  product: 'A catalog product',
  variant: 'A variant of a product',
  option: 'An option of an option group',
  optionGroup: 'An option group',
  category: 'A catalog category',
  combination: 'A combination illustration',
  menuEntry: 'A menu entry',
  station: 'A station',
  cashBox: 'A cash box',
  device: 'A device',
  customer: 'A customer',
  apiClient: 'An API client',
  invitation: 'An invitation',
  session: 'A member session',
  webhookEndpoint: 'A webhook endpoint',
  webhookMessage: 'A webhook message (the `webhook-id` header)',
  webhookDelivery: 'One delivery attempt of a webhook message',
  landmark: 'A landmark of the venue map',
  area: 'An area of the venue map',
  auditEntry: 'An audit log entry',
  priceChange: 'A recorded price change',
  purchasePrice: 'A purchase-price history entry',
  pushSubscription: 'A Web Push subscription',
  request: 'A request, for support and the audit log',
  stockItem: 'A stock item: one physical thing counted for the event, such as the Nestea cans',
  collaborator: 'A collaborator of the event, such as the DJ, the band, the stage crew or the town hall',
};

function pascal(kind: string): string {
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

function idSchema<K extends IdKind>(kind: K) {
  return component(
    `${pascal(kind)}Id`,
    z
      .string()
      .regex(idPattern(kind))
      .refine((value): value is Id<K> => isId(kind, value), { error: `Not a ${kind} id` }),
    {
      description: `${ID_DESCRIPTIONS[kind]}: a prefixed ULID (\`${ID_PREFIXES[kind]}_…\`). Treat it as opaque.`,
      examples: [exampleId(kind)],
    },
  );
}

export const EventId = idSchema('event');
export const OrderId = idSchema('order');
export const LineId = idSchema('line');
export const PaymentId = idSchema('payment');
export const RefundId = idSchema('refund');
export const MemberId = idSchema('member');
export const ProductId = idSchema('product');
export const VariantId = idSchema('variant');
export const OptionId = idSchema('option');
export const OptionGroupId = idSchema('optionGroup');
export const CategoryId = idSchema('category');
export const CombinationId = idSchema('combination');
export const MenuEntryId = idSchema('menuEntry');
export const StockItemId = idSchema('stockItem');
export const CollaboratorId = idSchema('collaborator');
export const StationId = idSchema('station');
export const CashBoxId = idSchema('cashBox');
export const DeviceId = idSchema('device');
export const CustomerId = idSchema('customer');
export const ApiClientId = idSchema('apiClient');
export const InvitationId = idSchema('invitation');
export const SessionId = idSchema('session');
export const WebhookEndpointId = idSchema('webhookEndpoint');
export const WebhookMessageId = idSchema('webhookMessage');
export const WebhookDeliveryId = idSchema('webhookDelivery');
export const LandmarkId = idSchema('landmark');
export const AreaId = idSchema('area');
export const AuditEntryId = idSchema('auditEntry');
export const PriceChangeId = idSchema('priceChange');
export const PurchasePriceId = idSchema('purchasePrice');
export const PushSubscriptionId = idSchema('pushSubscription');
export const RequestId = idSchema('request');

export const TableId = component(
  'TableId',
  z
    .string()
    .regex(TABLE_ID_PATTERN)
    .refine((value) => isTableId(value), { error: 'Not a table id' }),
  {
    description:
      'A table: 5 lowercase Crockford base32 characters (no i, l, o or u). Printed in QR links, and kept when a ' +
      'venue map is copied to another event, so the same QR works at every event that copies the map.',
    examples: ['k7m2q'],
  },
);

function tokenSchema<K extends TokenKind>(kind: K, name: string, description: string) {
  return component(
    name,
    z
      .string()
      .regex(tokenPattern(kind))
      .refine((value) => isToken(kind, value), { error: `Not a ${kind} token` }),
    { description },
  );
}

export const CustomerToken = tokenSchema(
  'customer',
  'CustomerToken',
  'A customer token (`ct_…`): the capability to see one customer’s orders at one event and act on them. Keep it ' +
    'on the phone (localStorage plus a cookie copy). Never send it to another server.',
);
export const PublishableKey = tokenSchema(
  'publishableKey',
  'PublishableKey',
  'An API client’s publishable key (`cpk_…`), sent as `Comandes-Client`. Not secret.',
);
export const SecretKey = tokenSchema('secretKey', 'SecretKey', 'An API client’s secret key (`csk_…`). Servers only.');
export const ApprovalToken = tokenSchema(
  'approval',
  'ApprovalToken',
  'A one-use approval (`apr_…`) from a manager’s PIN, sent as `Comandes-Approval` with the action it approves.',
);
export const PayToken = tokenSchema(
  'pay',
  'PayToken',
  'A pay token (`ptk_…`) from a member’s pay QR: pays what one order still owes, and gives access to nothing else.',
);
export const StreamTicket = tokenSchema(
  'streamTicket',
  'StreamTicket',
  'A short-lived ticket (`stk_…`) for opening a stream with `?ticket=` where headers can’t be set (`EventSource`).',
);
export const AccessToken = tokenSchema(
  'access',
  'AccessToken',
  'A member session’s access token (`mat_…`): opaque and short-lived. Send as `Authorization: Bearer …`.',
);
export const RefreshToken = tokenSchema(
  'refresh',
  'RefreshToken',
  'A member session’s refresh token (`rtk_…`). Rotates on every use.',
);
export const ProofKey = tokenSchema(
  'proofKey',
  'ProofKey',
  'An API client’s proof key (`cpr_…`): the HMAC key of `customerProof`, for checking which customer a phone is ' +
    'without its customer token. Servers only. Shown once, on create and when rotated.',
);

export const Cents = component(
  'Cents',
  z.int().refine((value) => isCents(value), { error: 'Not whole cents' }),
  { description: 'Money: an integer number of euro cents, VAT included. 750 is 7,50 €.', examples: [750] },
);

export const NonNegativeCents = component(
  'NonNegativeCents',
  z
    .int()
    .min(0)
    .refine((value) => isCents(value)),
  { description: 'Money of 0 or more, in euro cents, VAT included.', examples: [750] },
);

export const PositiveCents = component(
  'PositiveCents',
  z
    .int()
    .min(1)
    .refine((value) => isCents(value)),
  { description: 'Money of more than 0, in euro cents, VAT included.', examples: [750] },
);

export const Currency = z.literal(CURRENCY).meta({ description: 'Always `eur`.' });

export const VatRate = component(
  'VatRate',
  z
    .number()
    .min(0)
    .max(100)
    .multipleOf(0.01)
    .refine((value) => isVatRate(value)),
  { description: 'A VAT rate as a percentage, e.g. `10` or `21`. Prices include VAT.', examples: [10] },
);

export const Timestamp = component('Timestamp', z.iso.datetime(), {
  description: 'A moment, in ISO 8601 UTC.',
  examples: [EXAMPLE_TIME],
});

/** The event log's sequence number. Every change at an event gets the next one. */
export const Seq = component('Seq', z.int().min(1), {
  description:
    'The event log’s sequence number: every change at an event gets the next one. Streams send it as the SSE ' +
    '`id`, webhooks in the body. Drop any update whose `seq` is lower than one you have.',
  examples: [1234],
});

export const Version = component('Version', z.int().min(1), {
  description: 'Goes up by one on every change. Send it back as `If-Match` to write.',
  examples: [3],
});

export const Url = z.url({ protocol: /^https?$/u });

/** Short free text a person types: trimmed, not empty. */
export function text(max: number) {
  return z.string().trim().min(1).max(max);
}
