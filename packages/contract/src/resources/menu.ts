import { z } from 'zod';

import {
  CATEGORY_TONES,
  ILLUSTRATION_MEDIA_TYPES,
  LOW_STOCK_THRESHOLD,
  MAX_STOCK_LINK_QUANTITY,
  MENU_ENTRY_SCOPE_FIELDS,
  SOLD_OUT_CAUSES,
} from '@comandes/domain';

import {
  ApiClientId,
  Cents,
  CategoryId,
  CombinationId,
  exampleId,
  MemberId,
  MenuEntryId,
  NonNegativeCents,
  OptionGroupId,
  OptionId,
  PriceChangeId,
  ProductId,
  Seq,
  StationId,
  StockItemId,
  text,
  Timestamp,
  Url,
  VariantId,
  VatRate,
} from '../primitives.ts';
import { component } from '../registry.ts';
import { StockLink } from './stock.ts';

export const Illustration = component(
  'Illustration',
  z.object({ url: Url, mediaType: z.enum(ILLUSTRATION_MEDIA_TYPES) }),
  {
    description:
      'A drawing of a product, a variant, an option or a combination: a sticker with a white rim, the same file in ' +
      'light and dark themes.',
    examples: [
      { url: 'https://comandes.barrakudesbegur.org/illustrations/product-cervesa.svg', mediaType: 'image/svg+xml' },
    ],
  },
);

export const Availability = component(
  'Availability',
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('available') }),
    z.object({
      kind: z.literal('soldOut'),
      cause: z.enum(SOLD_OUT_CAUSES).meta({
        description:
          '`stock`: the limited stock ran out, and a cancelled order brings it back. `manual`: someone set it.',
      }),
    }),
    z.object({ kind: z.literal('limited'), remaining: z.int().min(1).meta({ description: 'How many are left.' }) }),
    z.object({
      kind: z.literal('unavailable'),
      reason: z.string().exactOptional().meta({ description: 'A short reason to show, e.g. «Durant la quina».' }),
    }),
  ]),
  {
    description:
      'Whether the entry can be ordered now. `soldOut` shows as «Esgotat»; `unavailable` means not on sale right now ' +
      'and never shows as «Esgotat».',
    examples: [
      { kind: 'available' },
      { kind: 'limited', remaining: 12 },
      { kind: 'unavailable', reason: 'Durant la quina' },
    ],
  },
);

export const AvailabilityInput = component(
  'AvailabilityInput',
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('available') }),
    z.object({ kind: z.literal('soldOut') }),
    z.object({
      kind: z.literal('limited'),
      remaining: z.int().min(0).max(100_000).meta({ description: '0 makes it sold out (cause `stock`).' }),
    }),
    z.object({ kind: z.literal('unavailable'), reason: text(40).exactOptional() }),
  ]),
  {
    strategy: 'input',
    description: 'An absolute availability. Sending the same value again is harmless.',
    examples: [{ kind: 'unavailable', reason: 'Durant la quina' }, { kind: 'available' }],
  },
);

/** How many more of a variant or option can be ordered, sent only once few are left. */
const remaining = z
  .int()
  .min(0)
  .exactOptional()
  .meta({
    description:
      `How many more can be ordered, from its stock item: sent only once ${String(LOW_STOCK_THRESHOLD)} or fewer ` +
      'are left, to show «Queden N». 0 comes with `soldOut`.',
  });

export const MenuVariant = component(
  'MenuVariant',
  z.object({
    id: VariantId,
    name: z.string(),
    priceCents: NonNegativeCents,
    illustration: Illustration.exactOptional(),
    stockLink: StockLink.exactOptional(),
    soldOut: z
      .boolean()
      .exactOptional()
      .meta({
        description:
          'Sent for a variant linked to a counted stock item: `true` once it ran out («Esgotat»), and ordering it fails ' +
          'with `soldOut`. Absent: on sale.',
      }),
    remaining,
  }),
  { description: 'One priced form of the product. A product with a single variant doesn’t show it.' },
);

export const MenuOption = component(
  'MenuOption',
  z.object({
    id: OptionId,
    name: z.string(),
    priceDeltaCents: Cents.meta({ description: 'Added to the variant’s price when picked. Can be negative.' }),
    soldOut: z.boolean().meta({
      description: 'Sold out by hand, or its stock item ran out («Esgotat»). Picking it fails with `optionSoldOut`.',
    }),
    soldOutCause: z
      .enum(SOLD_OUT_CAUSES)
      .exactOptional()
      .meta({
        description:
          'Sent when sold out. `manual`: set by hand (`soldOutOptionIds`), and it wins. `stock`: its stock item ran ' +
          'out, and a cancelled order can bring it back.',
      }),
    illustration: Illustration.exactOptional(),
    stockLink: StockLink.exactOptional(),
    remaining,
  }),
);

export const MenuOptionGroup = component(
  'MenuOptionGroup',
  z.object({
    id: OptionGroupId,
    name: z.string(),
    min: z.int().min(0),
    max: z.int().min(1).exactOptional().meta({ description: 'Absent: no limit.' }),
    options: z.array(MenuOption),
  }),
  { description: 'A choice offered with the product, such as «Amb què?», with a minimum and maximum number of picks.' },
);

export const MenuCombination = component(
  'MenuCombination',
  z.object({
    id: CombinationId,
    variantId: VariantId.exactOptional(),
    optionIds: z.array(OptionId),
    illustration: Illustration,
    name: z.string().exactOptional().meta({ description: 'E.g. «Gintònic».' }),
  }),
  {
    description:
      'An illustration for a specific pick, e.g. Combinat · Ginebra + Tònica. One that makes a whole pick is also a ' +
      'default suggestion.',
  },
);

export const MenuSuggestion = component(
  'MenuSuggestion',
  z.object({
    variantId: VariantId.exactOptional().meta({
      description: 'Only for an entry with several variants; otherwise pick its only variant.',
    }),
    optionIds: z.array(OptionId).meta({ description: 'Every option to pick, at once.' }),
    label: z.string().meta({ description: 'The combination’s name, or its picks’ names: «Ron + Coca-Cola».' }),
    illustration: Illustration.exactOptional().meta({
      description: 'What `resolveIllustration` shows for this pick (left out: the placeholder).',
    }),
  }),
  {
    description:
      'A whole pick to offer in one tap, e.g. «Gintònic». Every option in it is on sale, and it satisfies every ' +
      'option group’s minimum and maximum.',
    examples: [{ optionIds: [exampleId('option', 1), exampleId('option', 2)], label: 'Gintònic' }],
  },
);

export const MenuEntry = component(
  'MenuEntry',
  z.object({
    id: MenuEntryId,
    productId: ProductId,
    categoryId: CategoryId,
    stationId: StationId,
    name: z.string(),
    description: z.string().exactOptional(),
    alcohol: z.boolean().meta({ description: 'Show the 18+ notice; the member app asks for ID at handover.' }),
    vatRate: VatRate,
    allowNotes: z.boolean(),
    customerVisible: z.boolean(),
    sortOrder: z.int(),
    availability: Availability,
    variants: z.array(MenuVariant).min(1),
    optionGroups: z.array(MenuOptionGroup),
    combinations: z.array(MenuCombination),
    suggestions: z
      .array(MenuSuggestion)
      .max(4)
      .exactOptional()
      .meta({
        description:
          'Up to 4 whole picks to offer as one-tap chips, best first: the most ordered tonight (each in at least 3 ' +
          'orders), then the catalog’s combinations in their order (`suggestCombinations` in @comandes/domain). Only ' +
          'for entries whose pick takes two or more choices; left out otherwise. Worked out when the menu is read: a ' +
          'change to the suggestions alone is never sent on a stream or as a webhook, so read the menu again to ' +
          'refresh them. Advisory: a client may ignore it (quina’s too), and orders never refer to it.',
      }),
    illustration: Illustration.exactOptional(),
    updatedAt: Timestamp,
  }),
  {
    description:
      'A product as offered on this event’s menu, with its prices here. Pick the illustration to show with the rule ' +
      'in domain.md › Catalog (`resolveIllustration` in @comandes/domain): combination, then option, then variant, ' +
      'then product, then a placeholder.',
  },
);

export const CategoryTone = component('CategoryTone', z.enum(CATEGORY_TONES), {
  description: 'The category’s colour family, matching the theme’s `--cat-*` tokens.',
});

export const Category = component(
  'Category',
  z.object({
    id: CategoryId,
    name: z.string(),
    sortOrder: z.int(),
    tone: CategoryTone.exactOptional(),
    icon: Illustration.exactOptional(),
  }),
);

export const Menu = component(
  'Menu',
  z.object({ categories: z.array(Category), entries: z.array(MenuEntry), seq: Seq.exactOptional() }),
  { description: 'The menu: categories and entries, both in their display order.' },
);

/** Absolute prices: the listed variants and options get these prices; the rest keep theirs. */
export const MenuPricesInput = component(
  'MenuPricesInput',
  z.object({
    variants: z
      .array(z.object({ variantId: VariantId, priceCents: NonNegativeCents }))
      .max(50)
      .exactOptional(),
    options: z
      .array(z.object({ optionId: OptionId, priceDeltaCents: Cents }))
      .max(200)
      .exactOptional(),
  }),
  {
    strategy: 'input',
    description: 'Absolute prices for the variants and options listed. Those left out keep their price.',
    examples: [{ variants: [{ variantId: exampleId('variant'), priceCents: 300 }] }],
  },
);

const linkFields = {
  stockItemId: StockItemId.nullable().meta({ description: 'The stock item, or `null` to unlink it.' }),
  quantity: z
    .int()
    .min(1)
    .max(MAX_STOCK_LINK_QUANTITY)
    .exactOptional()
    .meta({ description: 'Units of the item each one takes. Defaults to 1.' }),
};

/** Absolute links: the listed variants and options get these; the rest keep theirs. */
export const MenuStockLinksInput = component(
  'MenuStockLinksInput',
  z.object({
    variants: z
      .array(z.object({ variantId: VariantId, ...linkFields }))
      .max(50)
      .exactOptional(),
    options: z
      .array(z.object({ optionId: OptionId, ...linkFields }))
      .max(200)
      .exactOptional(),
  }),
  {
    strategy: 'input',
    description:
      'Links variants and options to the event’s stock items (absolute: those left out keep theirs). Members only: ' +
      'not a field a secret key’s scopes can allow.',
    examples: [{ options: [{ optionId: exampleId('option'), stockItemId: exampleId('stockItem') }] }],
  },
);

export const MenuEntryPatch = component(
  'MenuEntryPatch',
  z.object({
    prices: MenuPricesInput.exactOptional(),
    availability: AvailabilityInput.exactOptional(),
    soldOutOptionIds: z.array(OptionId).max(200).exactOptional().meta({
      description:
        'The options sold out by hand now (absolute: options left out are on sale, unless their stock item ran out).',
    }),
    stockLinks: MenuStockLinksInput.exactOptional(),
    stationId: StationId.exactOptional(),
    categoryId: CategoryId.exactOptional(),
    customerVisible: z.boolean().exactOptional(),
    sortOrder: z.int().exactOptional(),
    vatRate: VatRate.exactOptional(),
    alcohol: z.boolean().exactOptional(),
    allowNotes: z.boolean().exactOptional(),
  }),
  {
    strategy: 'input',
    description:
      'Every value is absolute, and sending the same value again is harmless. A secret key may only change the fields ' +
      `its scopes allow (${MENU_ENTRY_SCOPE_FIELDS.map((f) => `\`${f}\``).join(', ')}), of the products its scopes name.`,
    examples: [
      {
        prices: { variants: [{ variantId: exampleId('variant'), priceCents: 300 }] },
        availability: { kind: 'available' },
      },
      { availability: { kind: 'unavailable', reason: 'Durant la quina' } },
    ],
  },
);

export const MenuEntryInput = component(
  'MenuEntryInput',
  z.object({
    productId: ProductId,
    stationId: StationId,
    categoryId: CategoryId.exactOptional().meta({ description: 'Defaults to the product’s.' }),
    sortOrder: z.int().exactOptional(),
    customerVisible: z.boolean().exactOptional().meta({ description: 'Defaults to the product’s.' }),
    prices: MenuPricesInput.exactOptional().meta({ description: 'Defaults to the catalog’s prices.' }),
    vatRate: VatRate.exactOptional().meta({ description: 'Defaults to the product’s.' }),
    availability: AvailabilityInput.exactOptional(),
  }),
  { strategy: 'input', description: 'Adds a catalog product to the menu («Afegir del catàleg»).' },
);

export const PriceChange = component(
  'PriceChange',
  z.object({
    id: PriceChangeId,
    menuEntryId: MenuEntryId,
    target: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('variant'), variantId: VariantId }),
      z.object({ kind: z.literal('option'), optionId: OptionId }),
    ]),
    beforeCents: Cents,
    afterCents: Cents,
    by: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('member'), memberId: MemberId }),
      z.object({ kind: z.literal('apiClient'), apiClientId: ApiClientId }),
    ]),
    at: Timestamp,
  }),
  { description: 'One price change of a menu entry, with who made it and when.' },
);
