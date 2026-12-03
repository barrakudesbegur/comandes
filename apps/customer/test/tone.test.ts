import { describe, expect, it } from 'vitest';

import type { Category, MenuEntry } from '../src/lib/api/index.ts';
import { entryTone } from '../src/lib/tone.ts';
import { id } from './fixtures.ts';

const begudes: Category = { id: id('category', 1), name: 'Begudes', sortOrder: 0, tone: 'drink' };

function drink(alcohol: boolean, tone?: MenuEntry['tone']): Pick<MenuEntry, 'alcohol' | 'tone'> {
  return tone === undefined ? { alcohol } : { alcohol, tone };
}

describe('a product card’s colour', () => {
  it('is the product’s own tone first, then its category’s', () => {
    expect(entryTone(drink(true, 'mix'), begudes)).toBe('mix');
    expect(entryTone(drink(false, 'beer'), begudes)).toBe('beer');
    expect(entryTone(drink(false), begudes)).toBe('drink');
  });

  it('keeps beer’s butter for a drink with alcohol and no tone of its own', () => {
    expect(entryTone(drink(true), begudes)).toBe('beer');
    expect(entryTone(drink(true), { ...begudes, tone: 'food' })).toBe('food');
    expect(entryTone(drink(false), undefined)).toBe('mix');
  });
});
