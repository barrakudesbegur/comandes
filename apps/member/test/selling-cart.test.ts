import { describe, expect, it } from 'vitest';

import { cents, DEFAULT_VAT_RATE, type MenuEntry } from '@comandes/domain';

import type { Menu } from '../src/api/types.ts';
import {
  addLine,
  cartCount,
  cartLineDetail,
  cartToOrderLines,
  customLine,
  decrementLine,
  editLine,
  followMenu,
  incrementLine,
  menuLineKey,
  priceCart,
  quantitiesByEntry,
  removeLine,
  type CartLine,
  type MenuCartLine,
} from '../src/features/selling/cart/cart.ts';
import { fakeMenu } from '../src/features/selling/fake/fake-menu.ts';
import {
  checkPick,
  initialPick,
  pickFromLine,
  quickPick,
  toggleOption,
} from '../src/features/selling/menu/product-pick.ts';

function entry(menu: Menu, name: string): MenuEntry {
  const found = menu.entries.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`No ${name} in the fake menu`);
  return found;
}

function line(menu: Menu, name: string, quantity = 1): MenuCartLine {
  const picked = quickPick(entry(menu, name), DEFAULT_VAT_RATE);
  if (!picked.ok) throw new Error(`${name} can't be picked: ${picked.message}`);
  return { ...picked.line, quantity };
}

function context(menu: Menu) {
  const byId = new Map(menu.entries.map((candidate) => [candidate.id, candidate]));
  return { entryOf: (id: MenuEntry['id']) => byId.get(id), defaultVatRate: DEFAULT_VAT_RATE };
}

describe('the cart', () => {
  it('adds the same pick to one line and keeps new picks in order', () => {
    const menu = fakeMenu();
    let lines: readonly CartLine[] = [];
    lines = addLine(lines, line(menu, 'Cervesa'));
    lines = addLine(lines, line(menu, 'Aigua'));
    lines = addLine(lines, line(menu, 'Cervesa', 2));
    expect(
      lines.map((candidate) => [candidate.kind === 'menuEntry' ? candidate.lineName.one : '', candidate.quantity]),
    ).toStrictEqual([
      ['Cervesa', 3],
      ['Aigua', 1],
    ]);
    expect(cartCount(lines)).toBe(4);
  });

  it('tells different picks of one entry apart, whatever order the options were picked in', () => {
    const menu = fakeMenu();
    const combinat = entry(menu, 'Combinat');
    const [gin, rom] = combinat.variants;
    if (gin === undefined || rom === undefined) throw new Error('Combinat has variants');
    const tonica = combinat.optionGroups[0]?.options[1]?.id;
    if (tonica === undefined) throw new Error('Combinat has options');
    const a = menuLineKey({ menuEntryId: combinat.id, variantId: gin.id, optionIds: [tonica] });
    const b = menuLineKey({ menuEntryId: combinat.id, variantId: rom.id, optionIds: [tonica] });
    expect(a).not.toBe(b);
    expect(
      menuLineKey({ menuEntryId: combinat.id, variantId: gin.id, optionIds: [tonica], note: ' poc gel ' }),
    ).not.toBe(a);
  });

  it('reopens the exact picks and replaces the line in place, carrying its handover to the new key', () => {
    const menu = fakeMenu();
    const coffee = entry(menu, 'Cafè');
    const tallat = coffee.variants[1];
    if (tallat === undefined) throw new Error('Missing coffee variant');
    const pick = { ...initialPick(coffee), variantId: tallat.id, note: 'sense sucre', quantity: 2 };
    const original = checkPick(coffee, pick, DEFAULT_VAT_RATE);
    if (!original.ok) throw new Error(original.message);
    expect(pickFromLine(original.line)).toStrictEqual(pick);
    const changed = checkPick(coffee, { ...pick, note: 'amb gel', quantity: 3 }, DEFAULT_VAT_RATE);
    if (!changed.ok) throw new Error(changed.message);
    const water = line(menu, 'Aigua');
    const result = editLine([original.line, water], original.line.key, changed.line, [original.line.key]);
    expect(result).toStrictEqual({ ok: true, lines: [changed.line, water], handedNow: [changed.line.key] });
    expect(editLine([water], water.key, { ...water, quantity: 4 }, [])).toMatchObject({
      ok: true,
      lines: [{ quantity: 4 }],
    });
  });

  it('merges identical edits once and refuses a handover conflict or quantity loss', () => {
    const menu = fakeMenu();
    const original = line(menu, 'Aigua', 2);
    const noted = { ...original, key: menuLineKey({ ...original, note: 'freda' }), note: 'freda' };
    const lines = [noted, original];
    expect(editLine(lines, noted.key, original, [noted.key, original.key])).toStrictEqual({
      ok: true,
      lines: [{ ...original, quantity: 4 }],
      handedNow: [original.key],
    });
    expect(editLine(lines, noted.key, original, [noted.key])).toStrictEqual({ ok: false, reason: 'handover' });
    expect(editLine(lines, noted.key, { ...original, quantity: 98 }, [])).toStrictEqual({
      ok: false,
      reason: 'quantity',
    });
    expect(editLine([original], noted.key, original, [])).toStrictEqual({ ok: false, reason: 'missing' });
  });

  it('caps a line at 99 and drops it when decremented from 1', () => {
    const menu = fakeMenu();
    let lines: readonly CartLine[] = [line(menu, 'Aigua', 98)];
    lines = incrementLine(lines, lines[0]?.key ?? '');
    lines = incrementLine(lines, lines[0]?.key ?? '');
    expect(lines[0]?.quantity).toBe(99);
    lines = [line(menu, 'Aigua', 1)];
    expect(decrementLine(lines, lines[0]?.key ?? '')).toStrictEqual([]);
    expect(removeLine([line(menu, 'Aigua', 3)], line(menu, 'Aigua').key)).toStrictEqual([]);
  });

  it('keeps every custom amount as its own line', () => {
    let lines: readonly CartLine[] = [];
    lines = addLine(lines, customLine('custom-1', ' Got perdut ', 100));
    lines = addLine(lines, customLine('custom-2', 'Got perdut', 100));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ description: 'Got perdut', amountCents: 100 });
  });

  it("prices against the menu as it is now, not the line's old price", () => {
    const menu = fakeMenu();
    const cervesa = line(menu, 'Cervesa', 2);
    const repriced: Menu = {
      ...menu,
      entries: menu.entries.map((candidate) =>
        candidate.name === 'Cervesa'
          ? { ...candidate, variants: candidate.variants.map((variant) => ({ ...variant, priceCents: cents(300) })) }
          : candidate,
      ),
    };
    const priced = priceCart([cervesa, customLine('c', 'Got', 100)], context(repriced));
    expect(priced.totalCents).toBe(700);
    expect(priced.ok).toBe(true);
    expect(priced.count).toBe(3);
  });

  it('adds up stock across lines of the same entry', () => {
    const menu = fakeMenu();
    const pizza = entry(menu, 'Tall de pizza');
    const first = checkPick(pizza, { ...initialPick(pizza), quantity: 5 }, DEFAULT_VAT_RATE);
    const formatges = pizza.variants[1];
    if (!first.ok || formatges === undefined) throw new Error('Pizza can be picked');
    const second = checkPick(pizza, { ...initialPick(pizza), variantId: formatges.id, quantity: 4 }, DEFAULT_VAT_RATE);
    if (!second.ok) throw new Error('Pizza can be picked');
    const priced = priceCart([first.line, second.line], context(menu));
    expect(priced.ok).toBe(false);
    expect(priced.lines[0]?.issue).toBeUndefined();
    expect(priced.lines[1]?.issue).toStrictEqual({ kind: 'tooMany', remaining: 3 });
    expect(quantitiesByEntry([first.line, second.line]).get(pizza.id)).toBe(9);
  });

  it('flags lines whose entry sold out or went away', () => {
    const menu = fakeMenu();
    const aigua = line(menu, 'Aigua');
    const cervesa = line(menu, 'Cervesa');
    const changed: Menu = {
      ...menu,
      entries: menu.entries
        .filter((candidate) => candidate.name !== 'Aigua')
        .map((candidate) =>
          candidate.name === 'Cervesa'
            ? { ...candidate, availability: { kind: 'soldOut', cause: 'manual' } }
            : candidate,
        ),
    };
    const priced = priceCart([aigua, cervesa], context(changed));
    expect(priced.lines.map((candidate) => candidate.issue?.kind)).toStrictEqual(['unavailable', 'soldOut']);
    expect(priced.ok).toBe(false);
  });

  it('flags a line whose required pick is gone', () => {
    const menu = fakeMenu();
    const combinat = entry(menu, 'Combinat');
    const picked = checkPick(combinat, initialPick(combinat), DEFAULT_VAT_RATE);
    if (!picked.ok) throw new Error('Combinat can be picked');
    const changed: Menu = {
      ...menu,
      entries: menu.entries.map((candidate) =>
        candidate.id === combinat.id
          ? {
              ...candidate,
              optionGroups: candidate.optionGroups.map((group) => ({ ...group, options: group.options.slice(1) })),
            }
          : candidate,
      ),
    };
    expect(priceCart([picked.line], context(changed)).lines[0]?.issue).toStrictEqual({ kind: 'changed' });
  });

  it('uses the prices it was added with until the menu loads', () => {
    const menu = fakeMenu();
    const priced = priceCart([line(menu, 'Cervesa', 2)], { entryOf: undefined, defaultVatRate: DEFAULT_VAT_RATE });
    expect(priced.totalCents).toBe(500);
  });

  it('turns lines into the API body, give-aways and notes included', () => {
    const menu = fakeMenu();
    const combinat = entry(menu, 'Combinat');
    const start = initialPick(combinat);
    const redBull = combinat.optionGroups[0]?.options[3];
    if (redBull === undefined || combinat.optionGroups[0] === undefined) throw new Error('Combinat has Red Bull');
    const toggled = toggleOption(combinat, start, combinat.optionGroups[0].id, redBull.id);
    if (toggled.kind !== 'changed') throw new Error('Red Bull can be picked');
    const picked = checkPick(combinat, { ...toggled.pick, note: ' poc gel ' }, DEFAULT_VAT_RATE);
    if (!picked.ok) throw new Error('Combinat can be picked');
    const body = cartToOrderLines([picked.line, customLine('c', 'Got', 100)], { reason: 'member' });
    expect(body).toStrictEqual([
      {
        kind: 'menuEntry',
        menuEntryId: combinat.id,
        variantId: combinat.variants[0]?.id,
        optionIds: [redBull.id],
        quantity: 1,
        note: 'poc gel',
        expectedPriceLabel: null,
        giveAway: { reason: 'member' },
      },
      { kind: 'customAmount', description: 'Got', amountCents: 100, giveAway: { reason: 'member' } },
    ]);
    expect(picked.price.unitCents).toBe(600);
  });
});

describe('price labels in the cart (ADR 0013)', () => {
  const relabelled = (menu: Menu, name: string, priceCents: number, priceLabel: string | undefined): Menu => ({
    ...menu,
    entries: menu.entries.map((candidate) => {
      if (candidate.name !== name) return candidate;
      const { priceLabel: _old, ...rest } = candidate;
      return {
        ...rest,
        ...(priceLabel === undefined ? {} : { priceLabel }),
        variants: candidate.variants.map((variant) => ({ ...variant, priceCents: cents(priceCents) })),
      };
    }),
  });

  it('keeps the label the line showed, and sends it as expectedPriceLabel', () => {
    const menu = fakeMenu();
    const card = line(menu, 'Cartró normal');
    expect(card.priceLabel).toBe('Des de la Quina 4');
    const [body] = cartToOrderLines([card, line(menu, 'Aigua')]);
    expect(body).toMatchObject({ expectedPriceLabel: 'Des de la Quina 4' });
    expect(cartToOrderLines([line(menu, 'Aigua')])[0]).toMatchObject({ expectedPriceLabel: null });
  });

  it('takes a new price and label in place when the menu changes, and says which lines changed', () => {
    const menu = fakeMenu();
    const lines = [line(menu, 'Cartró normal'), line(menu, 'Aigua')];
    expect(followMenu(lines, context(menu))).toBeUndefined();
    const later = relabelled(menu, 'Cartró normal', 750, 'Des de la Quina 5');
    const followed = followMenu(lines, context(later));
    expect(followed?.changed).toStrictEqual([lines[0]?.key]);
    expect(followed?.lines[0]).toMatchObject({ unitCents: 750, priceLabel: 'Des de la Quina 5' });
    expect(followed?.lines[1]).toBe(lines[1]);
    const unlabelled = followMenu(followed?.lines ?? [], context(relabelled(menu, 'Cartró normal', 750, undefined)));
    expect(unlabelled?.lines[0]).not.toHaveProperty('priceLabel');
  });

  it('puts the label under the line, after its picks', () => {
    const menu = fakeMenu();
    const card = line(menu, 'Cartró normal');
    expect(cartLineDetail(card)).toBe('Des de la Quina 4');
    expect(cartLineDetail(line(menu, 'Aigua'))).toBe('');
  });
});
