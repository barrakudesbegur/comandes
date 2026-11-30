import { z } from 'zod';

import { CATEGORY_TONES, ILLUSTRATION_MEDIA_TYPES, MENU_ENTRY_SCOPE_FIELDS, SOLD_OUT_CAUSES } from '@comandes/domain';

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
  text,
  Timestamp,
  Url,
  VariantId,
  VatRate,
} from '../primitives.ts';
import { component } from '../registry.ts';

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

export const MenuVariant = component(
  'MenuVariant',
  z.object({
    id: VariantId,
    name: z.string(),
    priceCents: NonNegativeCents,
    illustration: Illustration.exactOptional(),
  }),
  { description: 'One priced form of the product. A product with a single variant doesn’t show it.' },
);

export const MenuOption = component(
  'MenuOption',
  z.object({
    id: OptionId,
    name: z.string(),
    priceDeltaCents: Cents.meta({ description: 'Added to the variant’s price when picked. Can be negative.' }),
    soldOut: z.boolean(),
    illustration: Illustration.exactOptional(),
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
  }),
  { description: 'An illustration for a specific pick, e.g. Combinat · Gin + Tònica.' },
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

export const MenuEntryPatch = component(
  'MenuEntryPatch',
  z.object({
    prices: MenuPricesInput.exactOptional(),
    availability: AvailabilityInput.exactOptional(),
    soldOutOptionIds: z
      .array(OptionId)
      .max(200)
      .exactOptional()
      .meta({ description: 'The options sold out now (absolute: options left out are on sale).' }),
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
