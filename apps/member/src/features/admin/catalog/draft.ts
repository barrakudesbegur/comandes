import { getRandomBytes } from 'expo-crypto';

import {
  createIdFactory,
  isCustomerVisible,
  resolveIllustration,
  type CategoryId,
  type CategoryTone,
  type CombinationId,
  type IllustrationLevel,
  type IllustrationPick,
  type OptionGroupId,
  type OptionId,
  type VariantId,
} from '@comandes/domain';

import type { Product, ProductInput } from '@/features/manage/data/types';

import { keyOfUrl } from '../format.ts';
import { moneyText, readMoney } from '../parts.tsx';
import {
  lineNameDraftOf,
  NO_LINE_NAME,
  productLineNameOf,
  readLineName,
  type LineNameDraft,
  type LineNameProblem,
  type ProductLineNameDraft,
} from './line-names.ts';

/**
 * The product editor's draft: the whole product as the admin edits it, then saved whole (`replaceProduct`). New rows
 * get a temporary id so the illustration preview can pick them; only saved rows send their id back.
 */
const newId = createIdFactory({ now: () => Date.now(), randomBytes: (length) => getRandomBytes(length) });

/** An illustration as the draft holds it: the key to save, and a URL to show (a picked file's, before it's saved). */
export interface ArtDraft {
  readonly key?: string;
  readonly url?: string;
}

export interface VariantDraft {
  readonly id: VariantId;
  readonly saved: boolean;
  readonly name: string;
  readonly price: string;
  readonly art: ArtDraft;
  /** «Bikini de pernil»: names the pick instead of the product. Empty: none. */
  readonly lineName: LineNameDraft;
  /** Customers never see it (ADR 0019): saved as `customerVisible: false`. */
  readonly membersOnly: boolean;
}

export interface OptionDraft {
  readonly id: OptionId;
  readonly saved: boolean;
  readonly name: string;
  readonly delta: string;
  readonly art: ArtDraft;
  /** «Combinat de rom»: names the pick instead of the variant and the product. Empty: none. */
  readonly lineName: LineNameDraft;
  /** Customers never see it (ADR 0019): saved as `customerVisible: false`. */
  readonly membersOnly: boolean;
}

export interface GroupDraft {
  readonly id: OptionGroupId;
  readonly saved: boolean;
  readonly name: string;
  readonly min: string;
  readonly max: string;
  readonly options: readonly OptionDraft[];
}

export interface ComboDraft {
  readonly id: CombinationId;
  readonly saved: boolean;
  /** «Gintònic»: names the pick, and its singular labels the menu's suggestion. Empty: none (the picks' names show). */
  readonly lineName: LineNameDraft;
  readonly variantId: VariantId | undefined;
  readonly optionIds: readonly OptionId[];
  readonly art: ArtDraft;
}

export interface ProductDraft {
  readonly name: string;
  readonly description: string;
  readonly categoryId: CategoryId | undefined;
  /** Its card's own colour; undefined: its category's («Com la categoria»). */
  readonly tone: CategoryTone | undefined;
  readonly alcohol: boolean;
  readonly vat: string;
  readonly customerVisible: boolean;
  readonly allowNotes: boolean;
  readonly art: ArtDraft;
  /** What one of it is called on orders: prefilled from `name`, and following it until it's changed. */
  readonly lineName: ProductLineNameDraft;
  readonly variants: readonly VariantDraft[];
  readonly groups: readonly GroupDraft[];
  readonly combos: readonly ComboDraft[];
}

function artOf(illustration: { readonly url: string } | undefined): ArtDraft {
  if (illustration === undefined) return {};
  const key = keyOfUrl(illustration.url);
  return key === undefined ? { url: illustration.url } : { key, url: illustration.url };
}

export function newVariant(name = ''): VariantDraft {
  return { id: newId('variant'), saved: false, name, price: '', art: {}, lineName: NO_LINE_NAME, membersOnly: false };
}

export function newOption(): OptionDraft {
  return {
    id: newId('option'),
    saved: false,
    name: '',
    delta: '0',
    art: {},
    lineName: NO_LINE_NAME,
    membersOnly: false,
  };
}

export function newGroup(): GroupDraft {
  return { id: newId('optionGroup'), saved: false, name: '', min: '1', max: '1', options: [newOption()] };
}

export function newCombo(): ComboDraft {
  return {
    id: newId('combination'),
    saved: false,
    lineName: NO_LINE_NAME,
    variantId: undefined,
    optionIds: [],
    art: {},
  };
}

export function draftOf(product: Product | undefined, categoryId?: CategoryId): ProductDraft {
  if (product === undefined) {
    return {
      name: '',
      description: '',
      categoryId,
      tone: undefined,
      alcohol: false,
      vat: '10',
      customerVisible: true,
      allowNotes: false,
      art: {},
      lineName: productLineNameOf('', undefined),
      variants: [newVariant()],
      groups: [],
      combos: [],
    };
  }
  return {
    name: product.name,
    description: product.description ?? '',
    categoryId: product.categoryId,
    tone: product.tone,
    alcohol: product.alcohol,
    vat: String(product.defaultVatRate).replace('.', ','),
    customerVisible: product.customerVisible,
    allowNotes: product.allowNotes,
    art: artOf(product.illustration),
    lineName: productLineNameOf(product.name, product.lineName),
    variants: product.variants.map((variant) => ({
      id: variant.id,
      saved: true,
      name: variant.name,
      price: moneyText(variant.defaultPriceCents),
      art: artOf(variant.illustration),
      lineName: lineNameDraftOf(variant.lineName),
      membersOnly: !isCustomerVisible(variant),
    })),
    groups: product.optionGroups.map((group) => ({
      id: group.id,
      saved: true,
      name: group.name,
      min: String(group.min),
      max: group.max === undefined ? '' : String(group.max),
      options: group.options.map((option) => ({
        id: option.id,
        saved: true,
        name: option.name,
        delta: moneyText(option.defaultPriceDeltaCents),
        art: artOf(option.illustration),
        lineName: lineNameDraftOf(option.lineName),
        membersOnly: !isCustomerVisible(option),
      })),
    })),
    combos: product.combinations.map((combination) => ({
      id: combination.id,
      saved: true,
      lineName: lineNameDraftOf(combination.lineName),
      variantId: combination.variantId,
      optionIds: combination.optionIds,
      art: artOf(combination.illustration),
    })),
  };
}

export type DraftErrors = Partial<Record<string, string>>;

export interface DraftMessages {
  readonly needName: string;
  readonly needVariant: string;
  readonly needOption: string;
  readonly badPrice: string;
  readonly needArt: string;
  /** A line name with only one of its singular and plural. */
  readonly lineNameNeedsBoth: string;
  readonly lineNameTooLong: string;
}

function readVat(text: string): number | undefined {
  const value = Number(text.trim().replace(',', '.'));
  return Number.isFinite(value) && value >= 0 && value <= 100 ? Math.round(value * 100) / 100 : undefined;
}

/** The error key of a line name's fields: `lineName.product`, or `lineName.<id>` for a variant, option or combination. */
export function lineNameKey(id: string | undefined): string {
  return `lineName.${id ?? 'product'}`;
}

/** The draft as `ProductInput`, or the errors by field (`name`, `variant.<id>.price`, `lineName.<id>`…). */
export function toInput(
  draft: ProductDraft,
  messages: DraftMessages,
): { readonly input: ProductInput } | { readonly errors: DraftErrors } {
  const errors: DraftErrors = {};
  const problems: Record<LineNameProblem, string> = {
    needBoth: messages.lineNameNeedsBoth,
    tooLong: messages.lineNameTooLong,
  };
  /** Members only (ADR 0019) is sent as `customerVisible: false`; a row customers see leaves the key out. */
  const visibilityOf = (row: { readonly membersOnly: boolean }): { readonly customerVisible?: false } =>
    row.membersOnly ? { customerVisible: false } : {};
  /** The `lineName` key to spread into a row: left out when it has none (saving removes it). */
  const lineNameOf = (name: LineNameDraft, id?: string): { readonly lineName?: { one: string; other: string } } => {
    const read = readLineName(name);
    if ('problem' in read) {
      errors[lineNameKey(id)] = problems[read.problem];
      return {};
    }
    return read.lineName === undefined ? {} : { lineName: { ...read.lineName } };
  };
  if (draft.name.trim() === '') errors['name'] = messages.needName;
  if (draft.categoryId === undefined) errors['category'] = messages.needName;
  if (draft.variants.length === 0) errors['variants'] = messages.needVariant;
  const vat = readVat(draft.vat);
  if (vat === undefined) errors['vat'] = messages.badPrice;
  const variants = draft.variants.map((variant) => {
    const price = readMoney(variant.price);
    if (variant.name.trim() === '') errors[`variant.${variant.id}.name`] = messages.needName;
    if (price === undefined) errors[`variant.${variant.id}.price`] = messages.badPrice;
    return {
      ...(variant.saved ? { id: variant.id } : {}),
      name: variant.name.trim(),
      defaultPriceCents: price ?? 0,
      ...(variant.art.key === undefined ? {} : { illustrationKey: variant.art.key }),
      ...lineNameOf(variant.lineName, variant.id),
      ...visibilityOf(variant),
    };
  });
  const optionGroups = draft.groups.map((group) => {
    if (group.name.trim() === '') errors[`group.${group.id}.name`] = messages.needName;
    if (group.options.length === 0) errors[`group.${group.id}.options`] = messages.needOption;
    const min = Number.parseInt(group.min, 10);
    const max = group.max.trim() === '' ? undefined : Number.parseInt(group.max, 10);
    if (
      !Number.isInteger(min) ||
      min < 0 ||
      (max !== undefined && (!Number.isInteger(max) || max < Math.max(1, min)))
    ) {
      errors[`group.${group.id}.minmax`] = messages.badPrice;
    }
    return {
      ...(group.saved ? { id: group.id } : {}),
      name: group.name.trim(),
      min: Number.isInteger(min) ? min : 0,
      ...(max === undefined || !Number.isInteger(max) ? {} : { max }),
      options: group.options.map((option) => {
        const delta = readMoney(option.delta, true);
        if (option.name.trim() === '') errors[`option.${option.id}.name`] = messages.needName;
        if (delta === undefined) errors[`option.${option.id}.delta`] = messages.badPrice;
        return {
          ...(option.saved ? { id: option.id } : {}),
          name: option.name.trim(),
          defaultPriceDeltaCents: delta ?? 0,
          ...(option.art.key === undefined ? {} : { illustrationKey: option.art.key }),
          ...lineNameOf(option.lineName, option.id),
          ...visibilityOf(option),
        };
      }),
    };
  });
  const combinations = draft.combos.flatMap((combo) => {
    const lineName = lineNameOf(combo.lineName, combo.id);
    if (combo.art.key === undefined) {
      errors[`combo.${combo.id}`] = messages.needArt;
      return [];
    }
    return [
      {
        ...(combo.saved ? { id: combo.id } : {}),
        ...(combo.variantId === undefined ? {} : { variantId: combo.variantId }),
        optionIds: [...combo.optionIds],
        illustrationKey: combo.art.key,
        ...lineName,
      },
    ];
  });
  const productLineName = lineNameOf(draft.lineName);
  if (Object.keys(errors).length > 0 || draft.categoryId === undefined || vat === undefined) return { errors };
  return {
    input: {
      name: draft.name.trim(),
      ...(draft.description.trim() === '' ? {} : { description: draft.description.trim() }),
      categoryId: draft.categoryId,
      ...(draft.tone === undefined ? {} : { tone: draft.tone }),
      alcohol: draft.alcohol,
      defaultVatRate: vat,
      customerVisible: draft.customerVisible,
      allowNotes: draft.allowNotes,
      ...(draft.art.key === undefined ? {} : { illustrationKey: draft.art.key }),
      ...productLineName,
      variants,
      optionGroups,
      combinations,
    },
  };
}

/** The illustration the domain's rule shows for a pick on the draft, and at which level. */
export function previewPick(
  draft: ProductDraft,
  pick: IllustrationPick,
): { readonly level: IllustrationLevel; readonly url: string | undefined } {
  const ill = (art: ArtDraft) => (art.url === undefined ? {} : { illustration: { url: art.url } });
  const resolved = resolveIllustration(
    {
      ...ill(draft.art),
      variants: draft.variants.map((variant) => ({ id: variant.id, ...ill(variant.art) })),
      optionGroups: draft.groups.map((group) => ({
        options: group.options.map((option) => ({ id: option.id, ...ill(option.art) })),
      })),
      combinations: draft.combos.flatMap((combo) =>
        combo.art.url === undefined
          ? []
          : [
              {
                ...(combo.variantId === undefined ? {} : { variantId: combo.variantId }),
                optionIds: combo.optionIds,
                illustration: { url: combo.art.url },
              },
            ],
      ),
    },
    pick,
  );
  return resolved.level === 'placeholder'
    ? { level: 'placeholder', url: undefined }
    : { level: resolved.level, url: resolved.illustration.url };
}
