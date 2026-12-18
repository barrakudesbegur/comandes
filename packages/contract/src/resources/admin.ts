import { z } from 'zod';

import { AUDIT_OUTCOMES, ILLUSTRATION_KEY_PATTERN, MENU_ENTRY_SCOPE_FIELDS } from '@comandes/domain';

import {
  ApiClientId,
  AuditEntryId,
  Cents,
  CategoryId,
  CombinationId,
  CustomerId,
  DeviceId,
  EventId,
  MemberId,
  NonNegativeCents,
  OptionGroupId,
  OptionId,
  ProductId,
  ProofKey,
  PublishableKey,
  PurchasePriceId,
  RequestId,
  SecretKey,
  Seq,
  text,
  Timestamp,
  Url,
  VariantId,
  VatRate,
  WebhookDeliveryId,
  WebhookEndpointId,
  WebhookMessageId,
} from '../primitives.ts';
import { WebhookEventType } from '../realtime/webhooks.ts';
import { component } from '../registry.ts';
import { Identification } from './member.ts';
import { CategoryTone, customerVisibleField, Illustration, LineName } from './menu.ts';

// Catalog --------------------------------------------------------------------------------------------------------

/**
 * An uploaded illustration, by its key in the illustration store (`PUT /illustrations/{key}`, outside the contract):
 * hashed (`product-cervesa.3f9a1c0b7d22.svg`), or legacy, without the hash (`product-cervesa.svg`).
 */
export const IllustrationKey = component('IllustrationKey', z.string().regex(ILLUSTRATION_KEY_PATTERN), {
  description:
    'An uploaded illustration’s key: its name, the first 12 hex characters of the SHA-256 of its file, and its extension, e.g. `product-cervesa.3f9a1c0b7d22.svg`. A key without the hash (`product-cervesa.svg`) is still taken, but the file behind it may change.',
  examples: ['product-cervesa.3f9a1c0b7d22.svg'],
  strategy: 'input',
});

export const CategoryInput = component(
  'CategoryInput',
  z.object({
    name: text(40),
    sortOrder: z.int().exactOptional(),
    tone: CategoryTone.exactOptional(),
    iconKey: IllustrationKey.exactOptional(),
  }),
  { strategy: 'input' },
);

export const CatalogVariant = component(
  'CatalogVariant',
  z.object({
    id: VariantId,
    name: z.string(),
    defaultPriceCents: NonNegativeCents,
    illustration: Illustration.exactOptional(),
    lineName: LineName.exactOptional(),
    customerVisible: customerVisibleField,
  }),
);

export const CatalogOption = component(
  'CatalogOption',
  z.object({
    id: OptionId,
    name: z.string(),
    defaultPriceDeltaCents: Cents,
    illustration: Illustration.exactOptional(),
    lineName: LineName.exactOptional(),
    customerVisible: customerVisibleField,
  }),
);

export const CatalogOptionGroup = component(
  'CatalogOptionGroup',
  z.object({
    id: OptionGroupId,
    name: z.string(),
    min: z.int().min(0),
    max: z.int().min(1).exactOptional().meta({ description: 'Absent: no limit.' }),
    options: z.array(CatalogOption),
  }),
);

export const CatalogCombination = component(
  'CatalogCombination',
  z.object({
    id: CombinationId,
    variantId: VariantId.exactOptional(),
    optionIds: z.array(OptionId),
    illustration: Illustration,
    lineName: LineName.exactOptional().meta({
      description: 'E.g. «Gintònic» / «Gintònics»: what the pick is called on orders. Its `one` labels the suggestion.',
    }),
  }),
  {
    description:
      'An illustration for a specific pick. One that makes a whole pick is also a default suggestion on the menu, in ' +
      'the order listed.',
  },
);

export const Product = component(
  'Product',
  z.object({
    id: ProductId,
    name: z.string(),
    description: z.string().exactOptional(),
    categoryId: CategoryId,
    alcohol: z.boolean(),
    defaultVatRate: VatRate,
    customerVisible: z.boolean(),
    allowNotes: z.boolean(),
    archived: z.boolean(),
    variants: z.array(CatalogVariant).min(1),
    optionGroups: z.array(CatalogOptionGroup),
    combinations: z.array(CatalogCombination),
    illustration: Illustration.exactOptional(),
    lineName: LineName.exactOptional().meta({ description: 'Absent: the product’s name, with no plural of its own.' }),
    tone: CategoryTone.exactOptional().meta({
      description:
        'Its card’s colour family, when not its category’s (Birra’s beer inside «Begudes»). Flows to its menu entries.',
    }),
    purchasePriceCents: NonNegativeCents.exactOptional().meta({ description: 'The current purchase price.' }),
    createdAt: Timestamp,
    updatedAt: Timestamp,
  }),
  { description: 'A product of the catalog, with its default prices. Archived, never deleted.' },
);

/** A variant's or an option's members-only flag, as saved (ADR 0019). */
const membersOnlyInput = z
  .boolean()
  .exactOptional()
  .meta({ description: 'Default true. `false`: members only (ADR 0019); it flows to every menu that isn’t closed.' });

export const ProductInput = component(
  'ProductInput',
  z.object({
    name: text(60),
    description: text(300).exactOptional(),
    categoryId: CategoryId,
    alcohol: z.boolean(),
    defaultVatRate: VatRate.exactOptional().meta({ description: 'Default 10.' }),
    customerVisible: z
      .boolean()
      .exactOptional()
      .meta({ description: 'Default true. `false`: members only (ADR 0019), the default for its new menu entries.' }),
    allowNotes: z.boolean().exactOptional().meta({ description: 'Default false.' }),
    illustrationKey: IllustrationKey.exactOptional(),
    lineName: LineName.exactOptional().meta({
      description: 'What one of it is called on orders. Left out: none (the product’s name, with no plural).',
    }),
    tone: CategoryTone.exactOptional().meta({
      description: 'Its card’s colour family. Left out: its category’s.',
    }),
    variants: z
      .array(
        z.object({
          id: VariantId.exactOptional().meta({ description: 'To keep an existing variant; left out for a new one.' }),
          name: text(40),
          defaultPriceCents: NonNegativeCents,
          illustrationKey: IllustrationKey.exactOptional(),
          lineName: LineName.exactOptional(),
          customerVisible: membersOnlyInput,
        }),
      )
      .min(1)
      .max(30),
    optionGroups: z
      .array(
        z.object({
          id: OptionGroupId.exactOptional(),
          name: text(40),
          min: z.int().min(0),
          max: z.int().min(1).exactOptional(),
          options: z
            .array(
              z.object({
                id: OptionId.exactOptional(),
                name: text(40),
                defaultPriceDeltaCents: Cents,
                illustrationKey: IllustrationKey.exactOptional(),
                lineName: LineName.exactOptional(),
                customerVisible: membersOnlyInput,
              }),
            )
            .min(1)
            .max(40),
        }),
      )
      .max(10),
    combinations: z
      .array(
        z.object({
          id: CombinationId.exactOptional(),
          variantId: VariantId.exactOptional(),
          optionIds: z.array(OptionId).max(10),
          illustrationKey: IllustrationKey,
          lineName: LineName.exactOptional().meta({ description: 'E.g. «Gintònic» / «Gintònics».' }),
        }),
      )
      .max(50)
      .meta({ description: 'Combinations name existing variants and options: save new ones first.' }),
  }),
  {
    strategy: 'input',
    description:
      'The whole product. Variants and options keep their ids when sent with them; left-out ones are removed from the ' +
      'catalog (orders keep their snapshots). A `lineName` left out removes it.',
  },
);

export const ProductPatch = component(
  'ProductPatch',
  z.object({ archived: z.boolean().exactOptional(), categoryId: CategoryId.exactOptional() }),
  { strategy: 'input', description: 'Archive or unarchive a product, or move it to another category.' },
);

export const PurchasePrice = component(
  'PurchasePrice',
  z.object({ id: PurchasePriceId, amountCents: NonNegativeCents, from: Timestamp, setBy: MemberId }),
  { description: 'What the association pays for one unit, from a date. The current one is the latest.' },
);

export const PurchasePriceInput = component(
  'PurchasePriceInput',
  z.object({ amountCents: NonNegativeCents, from: Timestamp.exactOptional().meta({ description: 'Default: now.' }) }),
  { strategy: 'input' },
);

// API clients and webhooks ---------------------------------------------------------------------------------------

export const Origin = z
  .string()
  .regex(/^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/u)
  .meta({
    description: 'An origin, without a path: `https://quina.barrakudesbegur.org`.',
    examples: ['https://quina.barrakudesbegur.org'],
  });

export const ApiClientScope = component(
  'ApiClientScope',
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('menuEntries'),
      productIds: z.array(ProductId).min(1),
      fields: z.array(z.enum(MENU_ENTRY_SCOPE_FIELDS)).min(1),
      eventIds: z.array(EventId).exactOptional().meta({ description: 'Absent: at every event.' }),
    }),
    z.object({ kind: z.literal('orders'), eventIds: z.array(EventId).exactOptional() }),
  ]),
  {
    description:
      'What a secret key may do. `menuEntries`: change these fields of the menu entries of these catalog products ' +
      '(products, not entries, so the key keeps working at the next event). `orders`: read the orders placed through ' +
      'this client (its `apiClientId`), to catch up on missed webhooks, which tell it about the same orders only.',
    examples: [
      { kind: 'menuEntries', productIds: ['prd_01mawhdag0yg00000000000001'], fields: ['prices', 'availability'] },
    ],
  },
);

export const ApiClient = component(
  'ApiClient',
  z.object({
    id: ApiClientId,
    name: z.string(),
    publishableKey: PublishableKey,
    secretKeyHint: z
      .string()
      .exactOptional()
      .meta({ description: 'The secret key’s last 4 characters, to recognise it.' }),
    allowedOrigins: z.array(Origin),
    scopes: z.array(ApiClientScope),
    createdAt: Timestamp,
    keysRotatedAt: Timestamp.exactOptional(),
  }),
  { description: 'An app or a server that uses the API.' },
);

export const ApiClientInput = component(
  'ApiClientInput',
  z.object({ name: text(60), allowedOrigins: z.array(Origin).max(20), scopes: z.array(ApiClientScope).max(20) }),
  { strategy: 'input' },
);

export const ApiClientPatch = component(
  'ApiClientPatch',
  z.object({
    name: text(60).exactOptional(),
    allowedOrigins: z.array(Origin).max(20).exactOptional(),
    scopes: z.array(ApiClientScope).max(20).exactOptional(),
  }),
  { strategy: 'input' },
);

export const ApiClientWithSecret = component(
  'ApiClientWithSecret',
  z.object({
    client: ApiClient,
    secretKey: SecretKey.exactOptional().meta({ description: 'Shown this once. Store it as the server’s secret.' }),
    proofKey: ProofKey.exactOptional().meta({
      description:
        'Shown this once: on create, and when `proof` is rotated. Store it as the server’s secret, and check ' +
        '`customerProof` with it (`verifyCustomerProof`).',
    }),
  }),
);

export const RotateKeysInput = component(
  'RotateKeysInput',
  z.object({
    keys: z
      .array(z.enum(['publishable', 'secret', 'proof']))
      .min(1)
      .meta({
        description:
          'Which to replace. The old ones stop working at once; a new proof key also changes every customer’s ' +
          '`customerProof`.',
      }),
  }),
  { strategy: 'input' },
);

export const WebhookEndpoint = component(
  'WebhookEndpoint',
  z.object({
    id: WebhookEndpointId,
    clientId: ApiClientId,
    url: Url,
    eventTypes: z.array(WebhookEventType).min(1),
    enabled: z.boolean(),
    createdAt: Timestamp,
  }),
);

export const WebhookEndpointInput = component(
  'WebhookEndpointInput',
  z.object({
    url: z.url({ protocol: /^https$/u }).meta({ description: 'HTTPS only.' }),
    eventTypes: z.array(WebhookEventType).min(1),
    enabled: z.boolean().exactOptional(),
  }),
  { strategy: 'input' },
);

export const WebhookEndpointWithSecret = component(
  'WebhookEndpointWithSecret',
  z.object({
    endpoint: WebhookEndpoint,
    signingSecret: z
      .string()
      .regex(/^whsec_[A-Za-z0-9+/]{32,88}={0,2}$/u)
      .exactOptional()
      .meta({ description: 'Shown this once: verify `webhook-signature` with it (Standard Webhooks).' }),
  }),
);

export const WebhookDelivery = component(
  'WebhookDelivery',
  z.object({
    id: WebhookDeliveryId,
    messageId: WebhookMessageId,
    endpointId: WebhookEndpointId,
    type: WebhookEventType,
    eventId: EventId.exactOptional(),
    seq: Seq.exactOptional(),
    attempt: z.int().min(1),
    status: z.enum(['pending', 'succeeded', 'failed']),
    responseStatus: z.int().min(100).max(599).exactOptional(),
    at: Timestamp,
    nextAttemptAt: Timestamp.exactOptional(),
  }),
  { description: 'One attempt to deliver a webhook message.' },
);

// Audit ----------------------------------------------------------------------------------------------------------

export const AuditActor = component(
  'AuditActor',
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('member'), memberId: MemberId, identification: Identification }),
    z.object({ kind: z.literal('customer'), customerId: CustomerId }),
    z.object({ kind: z.literal('apiClient'), apiClientId: ApiClientId }),
    z.object({ kind: z.literal('system') }),
  ]),
);

const snapshot = z
  .record(z.string(), z.unknown())
  .meta({ description: 'A minimal snapshot of what changed. Never tokens, PINs or codes.' });

export const AuditEntry = component(
  'AuditEntry',
  z.object({
    id: AuditEntryId,
    at: Timestamp,
    action: z
      .string()
      .meta({ description: 'A permission action (`refund.create`) or `session.signedIn`, `pin.failed`…' }),
    outcome: z.enum(AUDIT_OUTCOMES),
    actor: AuditActor,
    approverId: MemberId.exactOptional(),
    target: z.object({ kind: z.string(), id: z.string() }).exactOptional(),
    before: snapshot.exactOptional(),
    after: snapshot.exactOptional(),
    reason: z.string().exactOptional(),
    eventId: EventId.exactOptional(),
    deviceId: DeviceId.exactOptional(),
    requestId: RequestId,
  }),
  { description: 'One audit log entry. Entries are never changed or deleted.' },
);
