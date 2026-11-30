import { describe, expect, it } from 'vitest';

import { illustrationUrl, lineIllustrationUrl, PLACEHOLDER_ILLUSTRATION } from '../src/lib/illustration.ts';
import { combinat, id, order } from './fixtures.ts';

describe('which sticker shows', () => {
  const entry = combinat();
  const gin = id('variant', 1);
  const rom = id('variant', 2);

  it('prefers a combination whose picks are all there (Gin + Tònica)', () => {
    expect(illustrationUrl(entry, { variantId: gin, optionIds: [id('option', 2)] })).toContain('combo-gin-tonica');
  });

  it('then an option picked (Rom + Coca-Cola shows the cola)', () => {
    expect(illustrationUrl(entry, { variantId: rom, optionIds: [id('option', 1)] })).toContain('option-cola');
  });

  it('then the variant, then the product', () => {
    expect(illustrationUrl(entry, { variantId: rom, optionIds: [] })).toContain('variant-rom');
    expect(illustrationUrl(entry, { variantId: gin, optionIds: [] })).toContain('product-combinat');
    expect(illustrationUrl(entry)).toContain('product-combinat');
  });

  it('falls back to the neutral placeholder', () => {
    const { illustration: _none, ...bare } = entry;
    expect(illustrationUrl({ ...bare, combinations: [] }, { variantId: gin, optionIds: [] })).toBe(
      PLACEHOLDER_ILLUSTRATION,
    );
  });

  it('keeps the one an order line showed when it was ordered', () => {
    const line = order().lines[0];
    if (line?.kind !== 'menuEntry') throw new Error('no menu-entry line');
    expect(lineIllustrationUrl(line)).toBe(PLACEHOLDER_ILLUSTRATION);
    expect(
      lineIllustrationUrl({
        ...line,
        illustration: { url: 'https://comandes.test/x.svg', mediaType: 'image/svg+xml' },
      }),
    ).toBe('https://comandes.test/x.svg');
  });
});
