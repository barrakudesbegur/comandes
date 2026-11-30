import { describe, expect, it } from 'vitest';

import { exampleId } from '@comandes/contract';
import { dark, light, rgba } from '@comandes/theme';

import designIcons from '../../../design/icons/manifest.json';
import designIllustrations from '../../../design/illustrations/manifest.json';
import { ICON_KEYS } from '../src/art/icons.ts';
import { ILLUSTRATION_KEYS } from '../src/art/illustrations.ts';
import { layoutFor, masonryColumns } from '../src/platform/layout-rules.ts';
import { categoryTone } from '../src/theme/category.ts';
import { fieldBorder, mix, withAlpha } from '../src/theme/color.ts';
import { bundledKeyFor, entrySticker, stickerSource } from '../src/ui/illustration.ts';
import { moneyEntryCents, nextMoneyEntry, type KeypadKey } from '../src/ui/money-entry.ts';

function type(keys: readonly KeypadKey[]): string {
  return keys.reduce(nextMoneyEntry, '');
}

describe('the money keypad', () => {
  it('reads euros and up to two decimals', () => {
    expect(type(['7', ',', '5'])).toBe('7,5');
    expect(moneyEntryCents('7,5')).toBe(750);
    expect(type(['1', '2', ',', '3', '4', '5'])).toBe('12,34');
    expect(type([',', '5'])).toBe('0,5');
    expect(type(['0', '3'])).toBe('3');
    expect(type(['1', '2', '3', '4', '5'])).toBe('1234');
    expect(type(['9', ',', ',', '9'])).toBe('9,9');
    expect(type(['8', 'backspace'])).toBe('');
    expect(moneyEntryCents('')).toBe(0);
    expect(moneyEntryCents('4,')).toBe(400);
  });
});

describe('layouts', () => {
  it('uses the tablet layout only when there is room for the bar view', () => {
    expect(layoutFor(390, 844)).toBe('phone');
    expect(layoutFor(1194, 834)).toBe('tablet');
    expect(layoutFor(834, 1194)).toBe('phone');
    expect(layoutFor(1440, 900)).toBe('tablet');
    expect(masonryColumns(1194 - 340)).toBe(2);
    expect(masonryColumns(320)).toBe(1);
  });
});

describe('theme helpers', () => {
  it('gives a category its tone, or guesses it', () => {
    expect(categoryTone({ tone: 'food', name: 'Altres' })).toBe('food');
    expect(categoryTone({ name: 'Cerveses' })).toBe('beer');
    expect(categoryTone({ name: 'Combinats' })).toBe('mix');
    expect(categoryTone({ name: 'Cartrons' })).toBe('card');
    expect(categoryTone({ name: 'X', icon: { url: 'https://x/icons/icon-refresc.svg' } })).toBe('drink');
  });

  it('adds an alpha to a token colour', () => {
    expect(withAlpha(light.colors.text, 0.42)).toBe(rgba({ r: 42, g: 33, b: 64, a: 0.42 }));
  });

  it('mixes two token colours like CSS color-mix', () => {
    expect(mix(light.colors.text, light.colors.surface, 0.25)).toBe(rgba({ r: 202, g: 200, b: 207, a: 1 }));
    expect(mix(light.colors.text, light.colors.bg, 1)).toBe(rgba({ r: 42, g: 33, b: 64, a: 1 }));
  });

  it("draws a field's edge at 3:1 or more in both themes (text3 75 % into line)", () => {
    expect(fieldBorder(light.colors)).toBe(rgba({ r: 137, g: 129, b: 161, a: 1 }));
    expect(fieldBorder(dark.colors)).toBe(rgba({ r: 153, g: 150, b: 162, a: 1 }));
  });
});

describe('illustrations', () => {
  it('bundles every drawing and icon the design has', () => {
    expect([...ILLUSTRATION_KEYS].sort()).toStrictEqual(Object.keys(designIllustrations).sort());
    expect([...ICON_KEYS].sort()).toStrictEqual(Object.keys(designIcons).sort());
  });

  it('uses the bundled copy of a starter illustration, and the URL of an uploaded one', () => {
    expect(bundledKeyFor('https://comandes.barrakudesbegur.org/illustrations/product-cervesa.svg')).toBe(
      'product-cervesa',
    );
    expect(stickerSource({ url: 'https://r2.example/abc.webp' })).toStrictEqual({
      kind: 'remote',
      uri: 'https://r2.example/abc.webp',
    });
    expect(stickerSource(undefined)).toStrictEqual({ kind: 'bundled', key: 'placeholder' });
  });

  it('picks the most specific illustration, by the domain rule', () => {
    const url = (key: string) => ({ url: `https://c.example/illustrations/${key}.svg` });
    const gin = exampleId('variant');
    const tonic = exampleId('option');
    const entry = {
      illustration: url('product-combinat'),
      variants: [{ id: gin }],
      optionGroups: [{ options: [{ id: tonic, illustration: url('option-combinat-tonica') }] }],
      combinations: [{ variantId: gin, optionIds: [tonic], illustration: url('combination-combinat-gin-tonica') }],
    };
    expect(entrySticker(entry, { variantId: gin, optionIds: [tonic] })).toStrictEqual({
      kind: 'bundled',
      key: 'combination-combinat-gin-tonica',
    });
    expect(entrySticker(entry, { optionIds: [] })).toStrictEqual({ kind: 'bundled', key: 'product-combinat' });
    expect(entrySticker({ variants: [], optionGroups: [], combinations: [] })).toStrictEqual({
      kind: 'bundled',
      key: 'placeholder',
    });
  });
});
