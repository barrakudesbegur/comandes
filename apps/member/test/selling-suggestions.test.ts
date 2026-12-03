import { describe, expect, it } from 'vitest';

import type { MenuEntry } from '@comandes/domain';

import { fakeMenu } from '../src/features/selling/fake/fake-menu.ts';
import {
  applySuggestion,
  initialPick,
  isPickedSuggestion,
  pickDetail,
  pickIllustration,
  setNote,
  setQuantity,
  sheetMenuIsOld,
  sheetSuggestions,
  SHEET_MENU_MAX_AGE_MS,
  toggleOption,
} from '../src/features/selling/menu/product-pick.ts';

/** The fake Combinat: Gin, Rom, Vodka or Whisky, «Amb què?», and four combinations («Gintònic», «Roncola»…). */
function combinat(): MenuEntry {
  const found = fakeMenu().entries.find((candidate) => candidate.name === 'Combinat');
  if (found === undefined) throw new Error('No Combinat');
  return found;
}

function variant(entry: MenuEntry, name: string) {
  const found = entry.variants.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`No ${name}`);
  return found;
}

function option(entry: MenuEntry, name: string) {
  const found = entry.optionGroups.flatMap((group) => group.options).find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`No ${name}`);
  return found;
}

function suggestion(entry: MenuEntry, label: string) {
  const found = sheetSuggestions(entry).find((candidate) => candidate.label === label);
  if (found === undefined) throw new Error(`No suggestion ${label}`);
  return found;
}

describe('the product sheet’s «Suggeriments»', () => {
  it('shows the menu’s suggestions, best first', () => {
    expect(sheetSuggestions(combinat()).map((item) => item.label)).toStrictEqual([
      'Gintònic',
      'Roncola',
      'Vodka + Llimona',
      'Vodka + Red Bull',
    ]);
    const aigua = fakeMenu().entries.find((candidate) => candidate.name === 'Aigua');
    expect(aigua === undefined ? undefined : sheetSuggestions(aigua)).toStrictEqual([]);
  });

  it('picks the whole suggestion in one tap, keeping the quantity and the note', () => {
    const entry = combinat();
    const start = setNote(setQuantity(initialPick(entry), 3), 'Sense gel');
    expect(pickDetail(entry, start)).toBe('Coca-Cola · «Sense gel»');
    const gintonic = suggestion(entry, 'Gintònic');
    expect(isPickedSuggestion(entry, start, gintonic)).toBe(false);

    const applied = applySuggestion(entry, start, gintonic);
    expect(applied.pick).toStrictEqual({
      variantId: variant(entry, 'Gin').id,
      optionIds: [option(entry, 'Tònica').id],
      quantity: 3,
      note: 'Sense gel',
    });
    // Gin was already picked: only the Tònica pops.
    expect([...applied.newlyPicked]).toStrictEqual([option(entry, 'Tònica').id]);
    expect(isPickedSuggestion(entry, applied.pick, gintonic)).toBe(true);
    // The illustration follows the domain's rule: the combination's drawing.
    expect(pickIllustration(entry, applied.pick)?.url).toContain('combination-combinat-gin-tonica');

    const roncola = applySuggestion(entry, applied.pick, suggestion(entry, 'Roncola'));
    // «Roncola» says the rum and the Coca-Cola: only the note is left.
    expect(pickDetail(entry, roncola.pick)).toBe('«Sense gel»');
    expect(new Set(roncola.newlyPicked)).toStrictEqual(
      new Set([variant(entry, 'Rom').id, option(entry, 'Coca-Cola').id]),
    );
  });

  it('still lets you pick by hand afterwards, and the chip lets go', () => {
    const entry = combinat();
    const gintonic = suggestion(entry, 'Gintònic');
    const { pick } = applySuggestion(entry, initialPick(entry), gintonic);
    const group = entry.optionGroups[0];
    if (group === undefined) throw new Error('Combinat has a group');
    const swapped = toggleOption(entry, pick, group.id, option(entry, 'Llimona').id);
    if (swapped.kind !== 'changed') throw new Error('It can be picked');
    expect(swapped.pick.optionIds).toStrictEqual([option(entry, 'Llimona').id]);
    expect(isPickedSuggestion(entry, swapped.pick, gintonic)).toBe(false);
  });

  it('drops a suggestion whose option sold out since the menu was read', () => {
    const entry = combinat();
    const redBull = option(entry, 'Red Bull').id;
    const soldOut: MenuEntry = {
      ...entry,
      optionGroups: entry.optionGroups.map((group) => ({
        ...group,
        options: group.options.map((item) => (item.id === redBull ? { ...item, soldOut: true } : item)),
      })),
    };
    expect(sheetSuggestions(soldOut).map((item) => item.label)).toStrictEqual([
      'Gintònic',
      'Roncola',
      'Vodka + Llimona',
    ]);
  });

  it('reads the menu again when a sheet opens on one older than 2 minutes', () => {
    expect(SHEET_MENU_MAX_AGE_MS).toBe(120_000);
    expect(sheetMenuIsOld(1_000, 1_000 + 119_999)).toBe(false);
    expect(sheetMenuIsOld(1_000, 1_000 + 120_000)).toBe(true);
    expect(sheetMenuIsOld(0, Date.now())).toBe(true);
  });
});
