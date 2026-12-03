import { describe, expect, it } from 'vitest';

import { DEFAULT_VAT_RATE, type MenuEntry } from '@comandes/domain';

import type { Menu } from '../src/api/types.ts';
import { applyEntryPatch, availabilityWord, entryStickers } from '../src/features/manage/menu/model.ts';
import { priceCart } from '../src/features/selling/cart/cart.ts';
import { fakeMenu } from '../src/features/selling/fake/fake-menu.ts';
import { customersNote, entryCard, entryTone } from '../src/features/selling/menu/menu-view.ts';
import { checkPick, initialPick, quickPick } from '../src/features/selling/menu/product-pick.ts';

/**
 * Off sale to customers only (domain.md › Menu entry › Availability): members still sell it, with a quiet note; and a
 * product's own tone colours its card inside a shared category («Begudes»).
 */

const CUSTOMERS_ONLY = { kind: 'unavailable', reason: 'Durant la quina', audience: 'customers' } as const;

function entry(menu: Menu, name: string): MenuEntry {
  const found = menu.entries.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`No ${name}`);
  return found;
}

function withAvailability(menu: Menu, name: string, availability: MenuEntry['availability']): Menu {
  return {
    ...menu,
    entries: menu.entries.map((candidate) => (candidate.name === name ? { ...candidate, availability } : candidate)),
  };
}

describe('an entry off sale to customers only, at the bar', () => {
  it('is on sale, with a quiet «Clients: …» note on the card and for screen readers', () => {
    const menu = withAvailability(fakeMenu(), 'Cartró normal', CUSTOMERS_ONLY);
    const card = entryCard(entry(menu, 'Cartró normal'), menu.categories);
    expect(card.state).toBe('onSale');
    expect(card.tone).not.toBe('off');
    expect(card.customersNote).toBe('Clients: Durant la quina');
    expect(card.tags).toContainEqual(expect.objectContaining({ label: 'Clients: Durant la quina', ink: 'default' }));
    expect(card.accessibilityLabel).toContain('Clients: Durant la quina');
    expect(customersNote({ availability: { kind: 'unavailable', audience: 'customers' } })).toBe(
      'Clients: no disponible',
    );
  });

  it('is still off when it is off sale to everyone', () => {
    const menu = withAvailability(fakeMenu(), 'Cartró normal', { kind: 'unavailable', reason: 'Durant la quina' });
    const card = entryCard(entry(menu, 'Cartró normal'), menu.categories);
    expect(card).toMatchObject({ state: 'unavailable', tone: 'off' });
    expect(card).not.toHaveProperty('customersNote');
  });

  it('goes in the cart and prices, as an available one', () => {
    const menu = withAvailability(fakeMenu(), 'Cartró normal', CUSTOMERS_ONLY);
    const card = entry(menu, 'Cartró normal');
    const picked = quickPick(card, DEFAULT_VAT_RATE);
    expect(picked.ok).toBe(true);
    if (!picked.ok) return;
    expect(checkPick(card, initialPick(card), DEFAULT_VAT_RATE).ok).toBe(true);
    const byId = new Map(menu.entries.map((candidate) => [candidate.id, candidate]));
    const priced = priceCart([{ ...picked.line, quantity: 2 }], {
      entryOf: (id: MenuEntry['id']) => byId.get(id),
      defaultVatRate: DEFAULT_VAT_RATE,
    });
    expect(priced.ok).toBe(true);
    expect(priced.lines[0]?.issue).toBeUndefined();
  });

  it('reads as «Clients: …» in the manager’s list, and a patch sets and clears it', () => {
    const [first] = fakeMenu().entries;
    if (first === undefined) throw new Error('an entry');
    const stopped = applyEntryPatch(first, {
      availability: { kind: 'unavailable', reason: ' Durant la quina ', audience: 'customers' },
    });
    expect(stopped.availability).toEqual(CUSTOMERS_ONLY);
    expect(entryStickers(stopped)[0]).toEqual({ label: 'Clients: Durant la quina', ink: 'info' });
    expect(availabilityWord(stopped)).toBe('Clients: Durant la quina');
    const everyone = applyEntryPatch(first, { availability: { kind: 'unavailable', reason: 'Durant la quina' } });
    expect(everyone.availability).toEqual({ kind: 'unavailable', reason: 'Durant la quina' });
    expect(availabilityWord(everyone)).toBe('Durant la quina');
    expect(applyEntryPatch(stopped, { availability: { kind: 'available' } }).availability).toEqual({
      kind: 'available',
    });
  });
});

describe('a product’s own tone', () => {
  it('colours its card before its category’s, and the old guess stays for entries without one', () => {
    const menu = fakeMenu();
    const aigua = entry(menu, 'Aigua');
    const cervesa = entry(menu, 'Cervesa');
    expect(entryTone({ ...aigua, tone: 'mix' }, menu.categories)).toBe('mix');
    expect(entryTone(aigua, menu.categories)).toBe('drink');
    // A drink with alcohol in a drinks category, with no tone of its own: beer's butter, as before.
    expect(entryTone({ ...cervesa, categoryId: aigua.categoryId }, menu.categories)).toBe('beer');
    expect(entryCard({ ...aigua, tone: 'food' }, menu.categories).tone).toBe('food');
  });
});
