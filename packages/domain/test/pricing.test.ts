import { describe, expect, it } from 'vitest';

import {
  availabilityFor,
  cents,
  fromPriceCents,
  isOffSaleToCustomersOnly,
  isOnSale,
  type LineInput,
  type MenuEntry,
  normalizeAvailability,
  priceOrder,
  vatRate,
} from '../src/index.ts';
import { beer, combinat, id, line, menuOf, pizza, withAvailability } from './fixtures.ts';

const VAT = vatRate(10);
const member = { channel: 'member', defaultVatRate: VAT } as const;
const customer = { channel: 'customer', defaultVatRate: VAT } as const;

function options(entry: MenuEntry): {
  mixer: MenuEntry['optionGroups'][number];
  extras: MenuEntry['optionGroups'][number];
} {
  const [mixer, extras] = entry.optionGroups;
  if (mixer === undefined || extras === undefined) throw new Error('combinat has two groups');
  return { mixer, extras };
}

function optionId(group: MenuEntry['optionGroups'][number], index: number) {
  const option = group.options[index];
  if (option === undefined) throw new Error('No such option');
  return option.id;
}

describe('priceOrder', () => {
  it('prices lines from the menu, never from the client', () => {
    const cervesa = beer();
    const result = priceOrder(menuOf(cervesa), [line(cervesa, 3)], member);
    expect(result.ok && result.value.totalCents).toBe(900);
    expect(result.ok && result.value.lines[0]).toMatchObject({
      kind: 'menuEntry',
      productName: 'Cervesa',
      unitPriceCents: 300,
      quantity: 3,
      totalCents: 900,
      vatRate: 10,
      alcohol: true,
    });
  });

  it('adds the option price changes to the variant price', () => {
    const drink = combinat();
    const { mixer, extras } = options(drink);
    const rom = drink.variants[1];
    if (rom === undefined) throw new Error('two variants');
    const input: LineInput = {
      kind: 'menuEntry',
      menuEntryId: drink.id,
      variantId: rom.id,
      optionIds: [optionId(extras, 1), optionId(mixer, 1), optionId(extras, 2)],
      quantity: 2,
    };
    const result = priceOrder(menuOf(drink), [input], member);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [priced] = result.value.lines;
    // Rom 6,50 + Red Bull 1,50 + gel 0,50 + rodanxa 0,20 = 8,70, twice.
    expect(priced).toMatchObject({ unitPriceCents: 870, totalCents: 1740, variantName: 'Rom' });
    // Picks are kept in the option groups' order, whatever order they came in.
    expect(priced?.kind === 'menuEntry' && priced.options.map((o) => o.name)).toEqual([
      'Red Bull',
      'Gel extra',
      'Rodanxa',
    ]);
  });

  it('shows the variant only when the product has several', () => {
    const cervesa = beer();
    const result = priceOrder(menuOf(cervesa), [line(cervesa)], member);
    expect(result.ok && result.value.lines[0]).not.toHaveProperty('variantName');
  });

  it('checks the picks against each option group’s min and max', () => {
    const drink = combinat();
    const { mixer, extras } = options(drink);
    const gin = drink.variants[0];
    if (gin === undefined) throw new Error('variant');
    const base = { kind: 'menuEntry', menuEntryId: drink.id, variantId: gin.id, quantity: 1 } as const;
    const menu = menuOf(drink);
    expect(priceOrder(menu, [{ ...base, optionIds: [] }], member)).toMatchObject({
      ok: false,
      error: { code: 'invalidSelection', issue: 'tooFewOptions', optionGroupId: mixer.id, min: 1, max: 1 },
    });
    expect(priceOrder(menu, [{ ...base, optionIds: [optionId(mixer, 0), optionId(mixer, 1)] }], member)).toMatchObject({
      ok: false,
      error: { issue: 'tooManyOptions', optionGroupId: mixer.id },
    });
    const threeExtras = [optionId(mixer, 0), optionId(extras, 0), optionId(extras, 1), optionId(extras, 2)];
    expect(priceOrder(menu, [{ ...base, optionIds: threeExtras }], member)).toMatchObject({
      ok: false,
      error: { issue: 'tooManyOptions', optionGroupId: extras.id, max: 2 },
    });
    expect(priceOrder(menu, [{ ...base, optionIds: [optionId(mixer, 0), optionId(mixer, 0)] }], member)).toMatchObject({
      ok: false,
      error: { issue: 'duplicateOption' },
    });
    expect(priceOrder(menu, [{ ...base, optionIds: [optionId(mixer, 0), id('option')] }], member)).toMatchObject({
      ok: false,
      error: { issue: 'unknownOption' },
    });
    expect(priceOrder(menu, [{ ...base, variantId: id('variant'), optionIds: [] }], member)).toMatchObject({
      ok: false,
      error: { issue: 'unknownVariant' },
    });
  });

  it('refuses a sold-out option', () => {
    const drink = combinat();
    const { mixer } = options(drink);
    const redBull = mixer.options[1];
    if (redBull === undefined) throw new Error('option');
    const soldOut = {
      ...drink,
      optionGroups: [
        { ...mixer, options: [mixer.options[0], { ...redBull, soldOut: true }].filter((o) => o !== undefined) },
      ],
    };
    const gin = drink.variants[0];
    if (gin === undefined) throw new Error('variant');
    const input: LineInput = {
      kind: 'menuEntry',
      menuEntryId: drink.id,
      variantId: gin.id,
      optionIds: [redBull.id],
      quantity: 1,
    };
    expect(priceOrder(menuOf(soldOut), [input], member)).toEqual({
      ok: false,
      error: { code: 'optionSoldOut', menuEntryId: drink.id, optionId: redBull.id },
    });
  });

  it('keeps notes only where the entry allows them, trimmed and short', () => {
    const cervesa = beer();
    const slice = pizza();
    expect(priceOrder(menuOf(cervesa), [line(cervesa, 1, { note: 'Sense escuma' })], member)).toMatchObject({
      ok: false,
      error: { issue: 'notesNotAllowed' },
    });
    const ok = priceOrder(menuOf(slice), [line(slice, 1, { note: '  Ben calenta ' })], member);
    expect(ok.ok && ok.value.lines[0]).toMatchObject({ note: 'Ben calenta' });
    expect(priceOrder(menuOf(slice), [line(slice, 1, { note: 'x'.repeat(141) })], member)).toMatchObject({
      ok: false,
      error: { issue: 'noteTooLong', max: 140 },
    });
    const blank = priceOrder(menuOf(cervesa), [line(cervesa, 1, { note: '   ' })], member);
    expect(blank.ok && blank.value.lines[0]).not.toHaveProperty('note');
  });

  it('refuses quantities outside 1 to 99, and empty or huge orders', () => {
    const cervesa = beer();
    const menu = menuOf(cervesa);
    expect(priceOrder(menu, [line(cervesa, 0)], member)).toMatchObject({ ok: false, error: { issue: 'badQuantity' } });
    expect(priceOrder(menu, [line(cervesa, 100)], member)).toMatchObject({
      ok: false,
      error: { issue: 'badQuantity' },
    });
    expect(priceOrder(menu, [line(cervesa, 1.5)], member)).toMatchObject({
      ok: false,
      error: { issue: 'badQuantity' },
    });
    expect(priceOrder(menu, [], member)).toMatchObject({ ok: false, error: { code: 'invalidSelection' } });
    expect(
      priceOrder(
        menu,
        Array.from({ length: 51 }, () => line(cervesa)),
        member,
      ),
    ).toMatchObject({ ok: false });
  });

  it('hides entries customers can’t see, and keeps custom amounts and give-aways for members', () => {
    const hidden = beer({ customerVisible: false });
    expect(priceOrder(menuOf(hidden), [line(hidden)], customer)).toEqual({
      ok: false,
      error: { code: 'unavailable', menuEntryId: hidden.id },
    });
    expect(priceOrder(menuOf(hidden), [line(hidden)], member).ok).toBe(true);
    const custom: LineInput = { kind: 'customAmount', description: 'Gots', amountCents: cents(150) };
    expect(priceOrder(menuOf(), [custom], customer)).toMatchObject({
      ok: false,
      error: { issue: 'customAmountNotAllowed' },
    });
    const cervesa = beer();
    expect(priceOrder(menuOf(cervesa), [line(cervesa, 1, { giveAway: { reason: 'prize' } })], customer)).toMatchObject({
      ok: false,
      error: { issue: 'giveAwayNotAllowed' },
    });
  });

  it('prices a custom amount at the event’s default VAT rate, with no station or stock', () => {
    const result = priceOrder(menuOf(), [{ kind: 'customAmount', description: ' Gots ', amountCents: cents(150) }], {
      channel: 'member',
      defaultVatRate: vatRate(21),
    });
    expect(result.ok && result.value).toMatchObject({
      totalCents: 150,
      stock: [],
      lines: [
        { kind: 'customAmount', description: 'Gots', unitPriceCents: 150, quantity: 1, vatRate: 21, alcohol: false },
      ],
    });
    expect(
      priceOrder(menuOf(), [{ kind: 'customAmount', description: 'x', amountCents: cents(0) }], member),
    ).toMatchObject({
      ok: false,
    });
    expect(
      priceOrder(menuOf(), [{ kind: 'customAmount', description: '  ', amountCents: cents(100) }], member),
    ).toMatchObject({
      ok: false,
      error: { issue: 'descriptionRequired' },
    });
  });

  it('counts give-aways at their price, but not in the total', () => {
    const cervesa = beer();
    const result = priceOrder(
      menuOf(cervesa),
      [line(cervesa, 2), line(cervesa, 1, { giveAway: { reason: 'member' } })],
      member,
    );
    expect(result.ok && [result.value.itemsCents, result.value.totalCents]).toEqual([900, 600]);
    expect(priceOrder(menuOf(cervesa), [line(cervesa, 1, { giveAway: { reason: 'other' } })], member)).toMatchObject({
      ok: false,
      error: { issue: 'giveAwayNoteRequired' },
    });
  });

  it('refuses with priceChanged and the new total when the price moved', () => {
    const cervesa = beer();
    const result = priceOrder(menuOf(cervesa), [line(cervesa, 2)], { ...customer, expectedTotalCents: cents(500) });
    expect(result).toEqual({ ok: false, error: { code: 'priceChanged', totalCents: 600, expectedTotalCents: 500 } });
    expect(priceOrder(menuOf(cervesa), [line(cervesa, 2)], { ...customer, expectedTotalCents: cents(600) }).ok).toBe(
      true,
    );
  });

  describe('price labels (ADR 0013)', () => {
    const card = (priceLabel?: string): MenuEntry => ({
      ...beer({ name: 'Cartró normal', alcohol: false }),
      ...(priceLabel === undefined ? {} : { priceLabel }),
    });

    it('keeps the entry’s label on each line sold at it', () => {
      const labelled = card('Des de la Quina 3');
      const result = priceOrder(menuOf(labelled), [line(labelled, 2)], customer);
      expect(result.ok && result.value.lines[0]).toMatchObject({
        priceLabel: 'Des de la Quina 3',
        unitPriceCents: 300,
      });
      const plain = card();
      const unlabelled = priceOrder(menuOf(plain), [line(plain)], customer);
      expect(unlabelled.ok && unlabelled.value.lines[0]).not.toHaveProperty('priceLabel');
    });

    it('refuses with priceChanged and the label now when the label moved, even at the same price', () => {
      const labelled = card('Des de la Quina 4');
      const result = priceOrder(menuOf(labelled), [line(labelled, 2, { expectedPriceLabel: 'Des de la Quina 3' })], {
        ...customer,
        expectedTotalCents: cents(600),
      });
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'priceChanged',
          totalCents: 600,
          expectedTotalCents: 600,
          lines: [{ lineIndex: 0, menuEntryId: labelled.id, unitPriceCents: 300, priceLabel: 'Des de la Quina 4' }],
        },
      });
    });

    it('treats null as no label, and leaves the label unchecked when it isn’t sent', () => {
      const plain = card();
      const labelled = card('Des de la Quina 2');
      expect(priceOrder(menuOf(plain), [line(plain, 1, { expectedPriceLabel: null })], customer).ok).toBe(true);
      expect(priceOrder(menuOf(labelled), [line(labelled)], customer).ok).toBe(true);
      expect(
        priceOrder(menuOf(labelled), [line(labelled, 1, { expectedPriceLabel: 'Des de la Quina 2' })], customer).ok,
      ).toBe(true);
      // The label went away: the line says it has none now.
      expect(priceOrder(menuOf(plain), [line(plain, 1, { expectedPriceLabel: 'Des de la Quina 9' })], member)).toEqual({
        ok: false,
        error: {
          code: 'priceChanged',
          totalCents: 300,
          expectedTotalCents: 300,
          lines: [{ lineIndex: 0, menuEntryId: plain.id, unitPriceCents: 300 }],
        },
      });
    });

    it('lists only the lines whose label moved, next to a moved total', () => {
      const labelled = card('Des de la Quina 5');
      const cervesa = beer();
      const result = priceOrder(
        menuOf(cervesa, labelled),
        [
          line(cervesa, 1, { expectedPriceLabel: null }),
          { kind: 'customAmount', description: 'Entrada', amountCents: cents(500) },
          line(labelled, 1, { expectedPriceLabel: null }),
        ],
        { ...member, expectedTotalCents: cents(700) },
      );
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'priceChanged',
          totalCents: 1100,
          expectedTotalCents: 700,
          lines: [{ lineIndex: 2, menuEntryId: labelled.id, unitPriceCents: 300, priceLabel: 'Des de la Quina 5' }],
        },
      });
    });
  });

  it('refuses entries that are unavailable, unknown, or sold out (mid-order)', () => {
    const card = withAvailability(beer({ name: 'Cartró normal', alcohol: false }), {
      kind: 'unavailable',
      reason: 'Durant la quina',
    });
    expect(priceOrder(menuOf(card), [line(card)], customer)).toEqual({
      ok: false,
      error: { code: 'unavailable', menuEntryId: card.id, reason: 'Durant la quina' },
    });
    const gone = beer();
    expect(priceOrder(menuOf(), [line(gone)], customer)).toEqual({
      ok: false,
      error: { code: 'unavailable', menuEntryId: gone.id },
    });
    // The cart was built while it was on sale; it sold out before the order arrived.
    const soldOut = withAvailability(gone, { kind: 'soldOut', cause: 'stock' });
    expect(priceOrder(menuOf(soldOut), [line(soldOut, 2)], customer)).toEqual({
      ok: false,
      error: { code: 'soldOut', menuEntryId: gone.id, remaining: 0, requested: 2 },
    });
  });

  it('refuses customers, but not members, an entry off sale to customers only', () => {
    const card = withAvailability(beer({ name: 'Cartró normal', alcohol: false }), {
      kind: 'unavailable',
      reason: 'Durant la quina',
      audience: 'customers',
    });
    expect(priceOrder(menuOf(card), [line(card)], customer)).toEqual({
      ok: false,
      error: { code: 'unavailable', menuEntryId: card.id, reason: 'Durant la quina' },
    });
    const sold = priceOrder(menuOf(card), [line(card, 2)], member);
    expect(sold.ok && sold.value.totalCents).toBe(600);
    // Nothing to count: it stays off sale to customers, as it was.
    expect(sold.ok && sold.value.stock).toEqual([
      { menuEntryId: card.id, before: card.availability, after: card.availability, notifications: [] },
    ]);
    // Off sale to everyone, members are refused too.
    const closed = withAvailability(card, { kind: 'unavailable', reason: 'Durant la quina' });
    expect(priceOrder(menuOf(closed), [line(closed)], member)).toEqual({
      ok: false,
      error: { code: 'unavailable', menuEntryId: card.id, reason: 'Durant la quina' },
    });
  });

  it('keeps the other checks for a member selling an entry off sale to customers', () => {
    const card = withAvailability(beer({ name: 'Cartró normal', alcohol: false }), {
      kind: 'unavailable',
      audience: 'customers',
    });
    // Still hidden from customers when it isn't customer-visible, whatever its availability.
    const hidden = { ...card, customerVisible: false };
    expect(priceOrder(menuOf(hidden), [line(hidden)], customer)).toEqual({
      ok: false,
      error: { code: 'unavailable', menuEntryId: card.id },
    });
    const variant = card.variants[0];
    if (variant === undefined) throw new Error('one variant');
    const out = { ...card, variants: [{ ...variant, soldOut: true }] };
    expect(priceOrder(menuOf(out), [line(out)], member)).toMatchObject({ ok: false, error: { code: 'soldOut' } });
  });

  it('adds up quantities of the same entry across lines before checking stock', () => {
    const limited = withAvailability(pizza(), { kind: 'limited', remaining: 3 });
    expect(priceOrder(menuOf(limited), [line(limited, 2), line(limited, 2)], member)).toEqual({
      ok: false,
      error: { code: 'soldOut', menuEntryId: limited.id, remaining: 3, requested: 4 },
    });
    const ok = priceOrder(menuOf(limited), [line(limited, 2), line(limited, 1)], member);
    expect(ok.ok && ok.value.stock).toEqual([
      {
        menuEntryId: limited.id,
        before: { kind: 'limited', remaining: 3 },
        after: { kind: 'soldOut', cause: 'stock' },
        notifications: ['soldOut'],
      },
    ]);
  });

  it('keeps the illustration the line showed', () => {
    const drink = combinat();
    const { mixer } = options(drink);
    const gin = drink.variants[0];
    if (gin === undefined) throw new Error('variant');
    const ginTonic = { url: 'https://example.org/gin-tonica.svg', mediaType: 'image/svg+xml' } as const;
    const withCombination = {
      ...drink,
      combinations: [
        { id: id('combination'), variantId: gin.id, optionIds: [optionId(mixer, 0)], illustration: ginTonic },
      ],
    };
    const input: LineInput = {
      kind: 'menuEntry',
      menuEntryId: drink.id,
      variantId: gin.id,
      optionIds: [optionId(mixer, 0)],
      quantity: 1,
    };
    const result = priceOrder(menuOf(withCombination), [input], member);
    expect(result.ok && result.value.lines[0]).toMatchObject({ illustration: ginTonic });
  });

  it('snapshots the line name and the picks it doesn’t say (ADR 0011)', () => {
    const cervesa = beer({ lineName: { one: 'Cervesa', other: 'Cerveses' } });
    const plain = priceOrder(menuOf(cervesa), [line(cervesa, 2)], member);
    expect(plain.ok && plain.value.lines[0]).toMatchObject({
      lineName: { one: 'Cervesa', other: 'Cerveses' },
      otherPicks: [],
    });

    const drink = combinat();
    const { mixer, extras } = options(drink);
    const rom = drink.variants[1];
    if (rom === undefined) throw new Error('two variants');
    const named: MenuEntry = {
      ...drink,
      variants: drink.variants.map((variant) =>
        variant.id === rom.id
          ? { ...variant, lineName: { one: 'Combinat de rom', other: 'Combinats de rom' } }
          : variant,
      ),
      combinations: [
        {
          id: id('combination'),
          variantId: rom.id,
          optionIds: [optionId(mixer, 1)],
          illustration: { url: 'https://example.org/rom-red-bull.svg', mediaType: 'image/svg+xml' },
          lineName: { one: 'Rom amb Red Bull', other: 'Roms amb Red Bull' },
        },
      ],
    };
    const variantNamed = priceOrder(
      menuOf(named),
      [{ kind: 'menuEntry', menuEntryId: drink.id, variantId: rom.id, optionIds: [optionId(mixer, 0)], quantity: 1 }],
      member,
    );
    expect(variantNamed.ok && variantNamed.value.lines[0]).toMatchObject({
      lineName: { one: 'Combinat de rom', other: 'Combinats de rom' },
      otherPicks: ['Tònica'],
    });
    const combinationNamed = priceOrder(
      menuOf(named),
      [
        {
          kind: 'menuEntry',
          menuEntryId: drink.id,
          variantId: rom.id,
          optionIds: [optionId(extras, 0), optionId(mixer, 1)],
          quantity: 2,
        },
      ],
      member,
    );
    expect(combinationNamed.ok && combinationNamed.value.lines[0]).toMatchObject({
      lineName: { one: 'Rom amb Red Bull', other: 'Roms amb Red Bull' },
      otherPicks: ['Llimona'],
    });
  });

  it('names a line by its product, with the variant among the other picks, when nothing is named', () => {
    const drink = combinat();
    const { mixer } = options(drink);
    const gin = drink.variants[0];
    if (gin === undefined) throw new Error('variant');
    const result = priceOrder(
      menuOf(drink),
      [{ kind: 'menuEntry', menuEntryId: drink.id, variantId: gin.id, optionIds: [optionId(mixer, 0)], quantity: 1 }],
      member,
    );
    expect(result.ok && result.value.lines[0]).toMatchObject({
      lineName: { one: 'Combinat', other: 'Combinat' },
      otherPicks: ['Gin', 'Tònica'],
    });
  });

  it('refuses a pick whose price would be negative', () => {
    const cheap = beer({
      optionGroups: [
        {
          id: id('optionGroup'),
          name: 'Descompte',
          min: 0,
          options: [{ id: id('option'), name: 'Sense', priceDeltaCents: cents(-500), soldOut: false }],
        },
      ],
    });
    const discount = cheap.optionGroups[0]?.options[0];
    if (discount === undefined) throw new Error('option');
    expect(priceOrder(menuOf(cheap), [line(cheap, 1, { optionIds: [discount.id] })], member)).toMatchObject({
      ok: false,
      error: { issue: 'negativePrice' },
    });
  });
});

describe('menu helpers', () => {
  it('know what is on sale', () => {
    expect(isOnSale({ kind: 'available' })).toBe(true);
    expect(isOnSale({ kind: 'limited', remaining: 1 })).toBe(true);
    expect(isOnSale({ kind: 'limited', remaining: 0 })).toBe(false);
    expect(isOnSale({ kind: 'soldOut', cause: 'manual' })).toBe(false);
    expect(isOnSale({ kind: 'unavailable' })).toBe(false);
    expect(isOnSale({ kind: 'unavailable', audience: 'customers' })).toBe(false);
  });

  it('show each channel its availability', () => {
    const customersOnly = { kind: 'unavailable', reason: 'Durant la quina', audience: 'customers' } as const;
    expect(isOffSaleToCustomersOnly(customersOnly)).toBe(true);
    expect(isOffSaleToCustomersOnly({ kind: 'unavailable', reason: 'Durant la quina' })).toBe(false);
    expect(isOffSaleToCustomersOnly({ kind: 'available' })).toBe(false);
    expect(availabilityFor(customersOnly, 'member')).toEqual({ kind: 'available' });
    expect(availabilityFor(customersOnly, 'customer')).toBe(customersOnly);
    const everyone = { kind: 'unavailable' } as const;
    expect(availabilityFor(everyone, 'member')).toBe(everyone);
    const limited = { kind: 'limited', remaining: 3 } as const;
    expect(availabilityFor(limited, 'member')).toBe(limited);
    expect(isOnSale(availabilityFor(customersOnly, 'member'))).toBe(true);
    expect(isOnSale(availabilityFor(customersOnly, 'customer'))).toBe(false);
  });

  it('turn limited to 0 into sold out, and refuse negative stock', () => {
    expect(normalizeAvailability({ kind: 'limited', remaining: 0 })).toEqual({ kind: 'soldOut', cause: 'stock' });
    expect(normalizeAvailability({ kind: 'limited', remaining: 4 })).toEqual({ kind: 'limited', remaining: 4 });
    expect(() => normalizeAvailability({ kind: 'limited', remaining: -1 })).toThrow(RangeError);
  });

  it('keep an unavailable entry’s reason and audience, and nothing undefined', () => {
    expect(normalizeAvailability({ kind: 'unavailable', reason: 'Durant la quina', audience: 'customers' })).toEqual({
      kind: 'unavailable',
      reason: 'Durant la quina',
      audience: 'customers',
    });
    const bare = normalizeAvailability({ kind: 'unavailable' });
    expect(bare).toStrictEqual({ kind: 'unavailable' });
    expect(Object.keys(bare)).toEqual(['kind']);
  });

  it('give the «des de» price', () => {
    expect(fromPriceCents(combinat())).toBe(650);
    expect(fromPriceCents(beer())).toBe(300);
    expect(fromPriceCents({ variants: [], optionGroups: [] })).toBeUndefined();
  });
});
