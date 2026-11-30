import { describe, expect, it } from 'vitest';

import { type IllustratedEntry, resolveIllustration } from '../src/index.ts';
import { id } from './fixtures.ts';

const gin = id('variant');
const rom = id('variant');
const tonica = id('option');
const redBull = id('option');
const llimona = id('option');

function entry(overrides: Partial<IllustratedEntry<string>> = {}): IllustratedEntry<string> {
  return {
    illustration: 'combinat',
    variants: [{ id: gin, illustration: 'gin' }, { id: rom }],
    optionGroups: [
      { options: [{ id: tonica }, { id: redBull, illustration: 'red-bull' }] },
      { options: [{ id: llimona, illustration: 'llimona' }] },
    ],
    combinations: [],
    ...overrides,
  };
}

describe('resolveIllustration', () => {
  it('falls back from option to variant to product to placeholder', () => {
    expect(resolveIllustration(entry(), { variantId: gin, optionIds: [redBull] })).toEqual({
      level: 'option',
      illustration: 'red-bull',
    });
    expect(resolveIllustration(entry(), { variantId: gin, optionIds: [tonica] })).toEqual({
      level: 'variant',
      illustration: 'gin',
    });
    expect(resolveIllustration(entry(), { variantId: rom, optionIds: [tonica] })).toEqual({
      level: 'product',
      illustration: 'combinat',
    });
    const { illustration: _illustration, ...withoutProduct } = entry();
    expect(resolveIllustration(withoutProduct, { variantId: rom, optionIds: [] })).toEqual({
      level: 'placeholder',
    });
  });

  it('takes the first picked option in the option groups’ order, not the order picked', () => {
    expect(resolveIllustration(entry(), { variantId: rom, optionIds: [llimona, redBull] })).toEqual({
      level: 'option',
      illustration: 'red-bull',
    });
  });

  it('prefers a combination whose variant and options are all picked', () => {
    const combinations = [{ variantId: gin, optionIds: [tonica], illustration: 'gin-tonica' }];
    expect(resolveIllustration(entry({ combinations }), { variantId: gin, optionIds: [tonica, llimona] })).toEqual({
      level: 'combination',
      illustration: 'gin-tonica',
    });
    expect(resolveIllustration(entry({ combinations }), { variantId: rom, optionIds: [tonica] })).toEqual({
      level: 'product',
      illustration: 'combinat',
    });
    expect(resolveIllustration(entry({ combinations }), { variantId: gin, optionIds: [] })).toEqual({
      level: 'variant',
      illustration: 'gin',
    });
  });

  it('picks the combination matching the most picks, the first one on a tie', () => {
    const combinations = [
      { optionIds: [tonica], illustration: 'tonica' },
      { variantId: gin, optionIds: [tonica], illustration: 'gin-tonica' },
      { optionIds: [tonica, llimona], illustration: 'tonica-llimona' },
      { optionIds: [redBull], illustration: 'unused' },
    ];
    // gin + tònica scores 2, tònica + llimona scores 2: the first of the two wins.
    expect(resolveIllustration(entry({ combinations }), { variantId: gin, optionIds: [tonica, llimona] })).toEqual({
      level: 'combination',
      illustration: 'gin-tonica',
    });
    expect(resolveIllustration(entry({ combinations }), { variantId: rom, optionIds: [tonica] })).toEqual({
      level: 'combination',
      illustration: 'tonica',
    });
  });

  it('ignores combinations that name nothing', () => {
    const combinations = [{ optionIds: [], illustration: 'everything' }];
    expect(resolveIllustration(entry({ combinations }), { variantId: rom, optionIds: [] })).toEqual({
      level: 'product',
      illustration: 'combinat',
    });
  });
});
