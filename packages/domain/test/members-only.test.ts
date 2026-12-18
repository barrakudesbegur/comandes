import { describe, expect, it } from 'vitest';

import { customerMenuEntry, isCustomerVisible, type MenuEntry, priceOrder, vatRate } from '../src/index.ts';
import { beer, combinat, id, line, menuOf } from './fixtures.ts';

/** Members only (ADR 0019): a product, a variant or an option that customers never see or order. */

const VAT = vatRate(10);
const member = { channel: 'member', defaultVatRate: VAT } as const;
const customer = { channel: 'customer', defaultVatRate: VAT } as const;

function group(entry: MenuEntry, index: number): MenuEntry['optionGroups'][number] {
  const found = entry.optionGroups[index];
  if (found === undefined) throw new Error(`No group ${String(index)}`);
  return found;
}

function option(
  entry: MenuEntry,
  groupIndex: number,
  index: number,
): MenuEntry['optionGroups'][number]['options'][number] {
  const found = group(entry, groupIndex).options[index];
  if (found === undefined) throw new Error(`No option ${String(index)}`);
  return found;
}

/** The combinat with one option of one group hidden from customers. */
function withHiddenOption(entry: MenuEntry, groupIndex: number, index: number): MenuEntry {
  return {
    ...entry,
    optionGroups: entry.optionGroups.map((each, at) =>
      at === groupIndex
        ? {
            ...each,
            options: each.options.map((one, position) =>
              position === index ? { ...one, customerVisible: false } : one,
            ),
          }
        : each,
    ),
  };
}

describe('isCustomerVisible', () => {
  it('hides only what says customerVisible: false', () => {
    expect(isCustomerVisible({})).toBe(true);
    expect(isCustomerVisible({ customerVisible: true })).toBe(true);
    expect(isCustomerVisible({ customerVisible: false })).toBe(false);
  });
});

describe('customerMenuEntry', () => {
  it('keeps an entry with nothing hidden as it is', () => {
    const entry = combinat();
    expect(customerMenuEntry(entry)).toBe(entry);
  });

  it('leaves out an entry that is members only', () => {
    expect(customerMenuEntry(beer({ customerVisible: false }))).toBeUndefined();
  });

  it('takes out hidden options, and the combinations and suggestions that name them', () => {
    const base = combinat();
    const redBull = option(base, 0, 1);
    const tonica = option(base, 0, 0);
    const entry: MenuEntry = {
      ...withHiddenOption(base, 0, 1),
      combinations: [
        {
          id: id('combination'),
          optionIds: [redBull.id],
          illustration: { url: 'https://example.org/red-bull.svg', mediaType: 'image/svg+xml' },
        },
      ],
      suggestions: [
        { optionIds: [redBull.id], label: 'Red Bull' },
        { optionIds: [tonica.id], label: 'Tònica' },
      ],
    };
    const shown = customerMenuEntry(entry);
    expect(shown?.optionGroups[0]?.options.map((each) => each.name)).toStrictEqual(['Tònica']);
    expect(shown?.optionGroups[1]?.options).toHaveLength(3);
    expect(shown?.combinations).toStrictEqual([]);
    expect(shown?.suggestions?.map((each) => each.label)).toStrictEqual(['Tònica']);
    expect(shown?.variants).toHaveLength(2);
  });

  it('takes out hidden variants, and leaves the entry out when none is left', () => {
    const base = combinat();
    const [gin, rom] = base.variants;
    if (gin === undefined || rom === undefined) throw new Error('combinat has two variants');
    const oneHidden = { ...base, variants: [gin, { ...rom, customerVisible: false }] };
    expect(customerMenuEntry(oneHidden)?.variants.map((each) => each.name)).toStrictEqual(['Gin']);
    const allHidden = { ...base, variants: base.variants.map((each) => ({ ...each, customerVisible: false })) };
    expect(customerMenuEntry(allHidden)).toBeUndefined();
  });

  it('leaves the entry out when a group can no longer reach its minimum', () => {
    const both = withHiddenOption(withHiddenOption(combinat(), 0, 0), 0, 1);
    expect(customerMenuEntry(both)).toBeUndefined();
    // An optional group may lose every option: it's still orderable.
    const extras = withHiddenOption(withHiddenOption(withHiddenOption(combinat(), 1, 0), 1, 1), 1, 2);
    expect(customerMenuEntry(extras)?.optionGroups[1]?.options).toStrictEqual([]);
  });
});

describe('ordering what is members only', () => {
  it('refuses a hidden option to customers and takes it from members', () => {
    const entry = withHiddenOption(combinat(), 0, 1);
    const [gin] = entry.variants;
    if (gin === undefined) throw new Error('combinat has a variant');
    const pick = line(entry, 1, { variantId: gin.id, optionIds: [option(entry, 0, 1).id] });
    expect(priceOrder(menuOf(entry), [pick], customer)).toMatchObject({
      ok: false,
      error: { issue: 'unknownOption', menuEntryId: entry.id },
    });
    expect(priceOrder(menuOf(entry), [pick], member).ok).toBe(true);
    const visible = line(entry, 1, { variantId: gin.id, optionIds: [option(entry, 0, 0).id] });
    expect(priceOrder(menuOf(entry), [visible], customer).ok).toBe(true);
  });

  it('refuses a hidden variant to customers and takes it from members', () => {
    const base = beer();
    const [canya] = base.variants;
    if (canya === undefined) throw new Error('beer has a variant');
    const entry = { ...base, variants: [{ ...canya, customerVisible: false }] };
    expect(priceOrder(menuOf(entry), [line(entry)], customer)).toMatchObject({
      ok: false,
      error: { issue: 'unknownVariant', menuEntryId: entry.id },
    });
    expect(priceOrder(menuOf(entry), [line(entry)], member).ok).toBe(true);
  });
});
