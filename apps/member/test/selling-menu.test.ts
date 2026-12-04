import { describe, expect, it } from 'vitest';

import { DEFAULT_VAT_RATE, type MenuEntry } from '@comandes/domain';

import type { Menu } from '../src/api/types.ts';
import { fakeMenu } from '../src/features/selling/fake/fake-menu.ts';
import {
  ALL,
  categoryChips,
  entryCard,
  needsChoices,
  normalize,
  visibleEntries,
} from '../src/features/selling/menu/menu-view.ts';
import {
  checkPick,
  groupHint,
  initialPick,
  missingGroups,
  pickDetail,
  pickLineName,
  pickIllustration,
  setNote,
  setQuantity,
  toggleOption,
} from '../src/features/selling/menu/product-pick.ts';
import { describeTapError } from '../src/features/selling/tap-to-pay/tap-errors.ts';

function entry(menu: Menu, name: string): MenuEntry {
  const found = menu.entries.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`No ${name}`);
  return found;
}

describe('the menu grid', () => {
  it('has «Tot» first, then the categories in use, in order', () => {
    const chips = categoryChips(fakeMenu());
    expect(chips.map((chip) => chip.label)).toStrictEqual([
      'Tot',
      'Refrescs',
      'Cerveses',
      'Combinats',
      'Xarrups',
      'Menjar',
      'Cartrons',
      'Fitxes',
    ]);
    expect(chips[1]?.tone).toBe('drink');
    expect(chips[1]?.icon?.url).toContain('icon-refresc');
  });

  it('filters by category, and searches every category without accents', () => {
    const menu = fakeMenu();
    const cartrons = categoryChips(menu).find((chip) => chip.label === 'Cartrons');
    if (cartrons === undefined) throw new Error('Cartrons is a category');
    expect(visibleEntries(menu, cartrons.id, '').every((candidate) => candidate.name.includes('art'))).toBe(true);
    expect(visibleEntries(menu, cartrons.id, 'cartro especial').map((candidate) => candidate.name)).toStrictEqual([
      'Cartró especial',
    ]);
    // A variant's name finds its entry, from any category.
    expect(visibleEntries(menu, cartrons.id, 'fanta').map((candidate) => candidate.name)).toStrictEqual(['Refresc']);
    expect(visibleEntries(menu, ALL, '').length).toBe(menu.entries.length);
    expect(normalize('  Tònica ')).toBe('tonica');
  });

  it('draws sold out, unavailable, limited and alcohol entries the way the mockup does', () => {
    const menu = fakeMenu();
    const crispetes = entryCard(entry(menu, 'Crispetes'), menu.categories);
    expect(crispetes).toMatchObject({ state: 'soldOut', tone: 'off' });
    expect(crispetes.tags).toContainEqual(expect.objectContaining({ label: 'Esgotat', off: true }));

    const mojito = entryCard(entry(menu, 'Mojito'), menu.categories);
    expect(mojito.state).toBe('unavailable');
    expect(mojito.tags).toContainEqual(expect.objectContaining({ label: 'Durant la quina' }));

    const pizza = entryCard(entry(menu, 'Tall de pizza'), menu.categories, 3);
    expect(pizza.tags.map((tag) => tag.label)).toStrictEqual(['Queden 5', 'tria']);
    expect(entryCard(entry(menu, 'Tall de pizza'), menu.categories, 8).state).toBe('soldOut');

    const cervesa = entryCard(entry(menu, 'Cervesa'), menu.categories);
    // Alcohol wears the no-under-18 sign, drawn ahead of the stickers, not a «+18» sticker.
    expect(cervesa.alcohol).toBe(true);
    expect(cervesa.tags.map((tag) => tag.label)).not.toContain('+18');
    expect(pizza.alcohol).toBe(false);
    expect(cervesa.accessibilityLabel).toBe("Cervesa, 2,50\u00a0€, amb alcohol, només per a majors d'edat");
    expect(entryCard(entry(menu, 'Cartró infantil'), menu.categories).tags[0]?.label).toBe('Per als petits');
  });

  it('opens the sheet only for entries with something to pick', () => {
    const menu = fakeMenu();
    expect(needsChoices(entry(menu, 'Cervesa'))).toBe(false);
    expect(needsChoices(entry(menu, 'Refresc'))).toBe(true);
    expect(needsChoices(entry(menu, 'Frankfurt'))).toBe(true);
  });
});

describe('the product sheet', () => {
  it('starts on the first variant and the first mixer, so one tap adds it', () => {
    const combinat = entry(fakeMenu(), 'Combinat');
    const pick = initialPick(combinat);
    expect(pick.variantId).toBe(combinat.variants[0]?.id);
    expect(pick.optionIds).toStrictEqual([combinat.optionGroups[0]?.options[0]?.id]);
    expect(missingGroups(combinat, pick)).toStrictEqual([]);
    // The gin names the line («Combinat de gin»), so only the mixer is left to say.
    expect(pickLineName(combinat, pick)).toStrictEqual({ one: 'Combinat de gin', other: 'Combinats de gin' });
    expect(pickDetail(combinat, pick)).toBe('Coca-Cola');
  });

  it("replaces the pick in a «tria'n 1» group and refuses past a group’s max", () => {
    const menu = fakeMenu();
    const combinat = entry(menu, 'Combinat');
    const group = combinat.optionGroups[0];
    const tonica = group?.options[1];
    if (group === undefined || tonica === undefined) throw new Error('Combinat has a group');
    const swapped = toggleOption(combinat, initialPick(combinat), group.id, tonica.id);
    expect(swapped).toMatchObject({ kind: 'changed', pick: { optionIds: [tonica.id] } });

    const vermut = entry(menu, 'Copa de vermut');
    const extres = vermut.optionGroups[0];
    const [olives, sifo, patates] = extres?.options ?? [];
    if (extres === undefined || olives === undefined || sifo === undefined || patates === undefined) {
      throw new Error('Vermut has extras');
    }
    let pick = initialPick(vermut);
    expect(pick.optionIds).toStrictEqual([]);
    expect(toggleOption(vermut, pick, extres.id, patates.id)).toStrictEqual({ kind: 'soldOut' });
    for (const option of [olives, sifo]) {
      const next = toggleOption(vermut, pick, extres.id, option.id);
      if (next.kind !== 'changed') throw new Error('It can be picked');
      pick = next.pick;
    }
    const unpicked = toggleOption(vermut, pick, extres.id, olives.id);
    expect(unpicked).toMatchObject({ kind: 'changed', pick: { optionIds: [sifo.id] } });
    expect(groupHint(extres)).toBe('fins a 2');
    expect(groupHint({ min: 1, max: 1 })).toBe("tria'n 1");
    expect(groupHint({ min: 0 })).toBe('opcional');
    expect(groupHint({ min: 2 })).toBe('2 o més');
  });

  it('shows the most specific illustration: the gin tonic, then the option, then the variant', () => {
    const menu = fakeMenu();
    const combinat = entry(menu, 'Combinat');
    const group = combinat.optionGroups[0];
    const [gin, rom] = combinat.variants;
    const tonica = group?.options[1];
    if (gin === undefined || rom === undefined || tonica === undefined) throw new Error('Combinat');
    expect(pickIllustration(combinat, { variantId: gin.id, optionIds: [tonica.id] })?.url).toContain('gin-tonica');
    expect(pickIllustration(combinat, { variantId: rom.id, optionIds: [tonica.id] })?.url).toContain(
      'option-combinat-tonica',
    );
    expect(pickIllustration(combinat, { variantId: rom.id, optionIds: [] })?.url).toContain('product-combinat');
    const refresc = entry(menu, 'Refresc');
    const nestea = refresc.variants[4];
    if (nestea === undefined) throw new Error('Refresc has Nestea');
    expect(pickIllustration(refresc, { variantId: nestea.id, optionIds: [] })?.url).toContain('variant-refresc-nestea');
  });

  it('prices with the option’s delta and the quantity, and says what is missing', () => {
    const menu = fakeMenu();
    const combinat = entry(menu, 'Combinat');
    const group = combinat.optionGroups[0];
    const redBull = group?.options[3];
    if (group === undefined || redBull === undefined) throw new Error('Combinat');
    const withRedBull = toggleOption(combinat, initialPick(combinat), group.id, redBull.id);
    if (withRedBull.kind !== 'changed') throw new Error('Red Bull');
    const checked = checkPick(combinat, setQuantity(withRedBull.pick, 3), DEFAULT_VAT_RATE);
    expect(checked.ok).toBe(true);
    expect(checked.price).toStrictEqual({ unitCents: 600, totalCents: 1800 });
    expect(setQuantity(withRedBull.pick, 500).quantity).toBe(99);
    expect(setQuantity(withRedBull.pick, 0).quantity).toBe(1);

    const empty = { ...initialPick(combinat), optionIds: [] };
    expect(checkPick(combinat, empty, DEFAULT_VAT_RATE)).toMatchObject({ ok: false, message: 'Falta triar: Amb què?' });
  });

  it('keeps a note only where the entry takes one', () => {
    const menu = fakeMenu();
    const cervesa = entry(menu, 'Cervesa');
    expect(checkPick(cervesa, setNote(initialPick(cervesa), 'ben freda'), DEFAULT_VAT_RATE).ok).toBe(false);
    const cafe = entry(menu, 'Cafè');
    const checked = checkPick(cafe, setNote(initialPick(cafe), ' curt '), DEFAULT_VAT_RATE);
    expect(checked).toMatchObject({
      ok: true,
      line: { note: 'curt', lineName: { one: 'Cafè sol', other: 'Cafès sols' }, detail: '«curt»' },
    });
    expect(setNote(initialPick(cafe), 'x'.repeat(500)).note).toHaveLength(140);
  });

  it('refuses a sold-out entry', () => {
    const crispetes = entry(fakeMenu(), 'Crispetes');
    expect(checkPick(crispetes, initialPick(crispetes), DEFAULT_VAT_RATE)).toMatchObject({
      ok: false,
      message: 'Esgotat',
    });
  });
});

describe('Tap to Pay errors', () => {
  it('says what to fix on Android in a few words, and suggests another method', () => {
    expect(describeTapError('TAP_TO_PAY_DEBUG_NOT_SUPPORTED')).toMatchObject({ kind: 'setup', fallback: true });
    expect(describeTapError('TAP_TO_PAY_INSECURE_ENVIRONMENT').message).toContain('gravació de pantalla');
    expect(describeTapError('TAP_TO_PAY_UNSUPPORTED_DEVICE')).toMatchObject({ kind: 'unsupported', fallback: true });
  });

  it('tells the Apple cases apart by the reader’s error name', () => {
    expect(
      describeTapError('READER_SOFTWARE_UPDATE_FAILED', { readerErrorName: 'tapToPayReaderTOSNotYetAccepted' }).kind,
    ).toBe('terms');
    expect(describeTapError('READER_SOFTWARE_UPDATE_FAILED').kind).toBe('transient');
    expect(describeTapError('CANCELED')).toMatchObject({ kind: 'cancelled', fallback: false });
    expect(describeTapError('SOMETHING_NEW').kind).toBe('transient');
  });
});
