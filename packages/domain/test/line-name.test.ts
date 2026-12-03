import { describe, expect, it } from 'vitest';

import {
  countedLineName,
  lineNameFor,
  type NamedEntry,
  orderLineName,
  resolveLineName,
  suggestPlural,
} from '../src/index.ts';
import { id } from './fixtures.ts';

const pernil = id('variant');
const formatge = id('variant');
const ginebra = id('option');
const rom = id('option');
const tonica = id('option');
const fanta = id('option');
const doble = id('option');

const name = (one: string, other: string) => ({ one, other });

const bikini: NamedEntry = {
  name: 'Bikini',
  lineName: name('Bikini', 'Bikinis'),
  variants: [
    { id: pernil, name: 'Pernil', lineName: name('Bikini de pernil', 'Bikinis de pernil') },
    { id: formatge, name: 'Formatge' },
  ],
  optionGroups: [],
  combinations: [],
};

const single = id('variant');
const combinat: NamedEntry = {
  name: 'Combinat',
  lineName: name('Combinat', 'Combinats'),
  variants: [{ id: single, name: 'Combinat' }],
  optionGroups: [
    {
      options: [
        { id: ginebra, name: 'Ginebra', lineName: name('Combinat de ginebra', 'Combinats de ginebra') },
        { id: rom, name: 'Rom', lineName: name('Combinat de rom', 'Combinats de rom') },
      ],
    },
    {
      options: [
        { id: tonica, name: 'Tònica' },
        { id: fanta, name: 'Fanta Taronja' },
      ],
    },
    { options: [{ id: doble, name: 'Doble' }] },
  ],
  combinations: [{ optionIds: [ginebra, tonica], lineName: name('Gintònic', 'Gintònics') }, { optionIds: [rom] }],
};

describe('resolveLineName', () => {
  it('takes the variant’s name, and the product’s when the variant has none', () => {
    expect(resolveLineName(bikini, { variantId: pernil, optionIds: [] })).toEqual({
      lineName: name('Bikini de pernil', 'Bikinis de pernil'),
      otherPicks: [],
      level: 'variant',
    });
    expect(resolveLineName(bikini, { variantId: formatge, optionIds: [] })).toEqual({
      lineName: name('Bikini', 'Bikinis'),
      otherPicks: ['Formatge'],
      level: 'product',
    });
  });

  it('prefers a named combination, then a named option, and lists what the name doesn’t say', () => {
    expect(resolveLineName(combinat, { variantId: single, optionIds: [ginebra, tonica, doble] })).toEqual({
      lineName: name('Gintònic', 'Gintònics'),
      otherPicks: ['Doble'],
      level: 'combination',
    });
    expect(resolveLineName(combinat, { variantId: single, optionIds: [rom, fanta] })).toEqual({
      lineName: name('Combinat de rom', 'Combinats de rom'),
      otherPicks: ['Fanta Taronja'],
      level: 'option',
    });
  });

  it('skips combinations without a name and never shows a single variant', () => {
    const result = resolveLineName(combinat, { variantId: single, optionIds: [rom] });
    expect(result.level).toBe('option');
    expect(result.otherPicks).toEqual([]);
  });

  it('falls back to the product’s name, with no plural of its own', () => {
    const plain: NamedEntry = {
      name: 'Bikini',
      variants: [{ id: pernil, name: 'Pernil' }],
      optionGroups: [],
      combinations: [],
    };
    expect(resolveLineName(plain, { variantId: pernil, optionIds: [] })).toEqual({
      lineName: name('Bikini', 'Bikini'),
      otherPicks: [],
      level: 'product',
    });
  });

  it('wins a tie by list order and a bigger match by score', () => {
    const entry: NamedEntry = {
      ...combinat,
      combinations: [
        { optionIds: [ginebra], lineName: name('A', 'As') },
        { optionIds: [tonica], lineName: name('B', 'Bs') },
        { variantId: single, optionIds: [ginebra], lineName: name('C', 'Cs') },
      ],
    };
    expect(resolveLineName(entry, { variantId: single, optionIds: [ginebra, tonica] }).lineName.one).toBe('C');
    expect(resolveLineName(entry, { optionIds: [ginebra, tonica] }).lineName.one).toBe('A');
  });
});

describe('orderLineName', () => {
  it('reads a line’s snapshot, or makes one for lines placed before line names', () => {
    expect(
      orderLineName({
        kind: 'menuEntry',
        productName: 'Birra',
        variantName: 'Estrella',
        options: [],
        lineName: name('Estrella', 'Estrelles'),
        otherPicks: [],
      }),
    ).toEqual({ lineName: name('Estrella', 'Estrelles'), otherPicks: [] });
    expect(
      orderLineName({ kind: 'menuEntry', productName: 'Combinat', options: [{ name: 'Rom' }, { name: 'Tònica' }] }),
    ).toEqual({ lineName: name('Combinat', 'Combinat'), otherPicks: ['Rom', 'Tònica'] });
    expect(orderLineName({ kind: 'customAmount', description: 'Got trencat' })).toEqual({
      lineName: name('Got trencat', 'Got trencat'),
      otherPicks: [],
    });
  });
});

describe('countedLineName', () => {
  it('reads «Estrella», «2 Estrelles», and «2 × …» without a plural of its own', () => {
    const estrella = name('Estrella', 'Estrelles');
    expect(countedLineName(1, estrella)).toBe('Estrella');
    expect(countedLineName(2, estrella)).toBe('2 Estrelles');
    expect(countedLineName(3, name('Patates xips', 'Patates xips'))).toBe('3 × Patates xips');
    expect(lineNameFor(1, estrella)).toBe('Estrella');
    expect(lineNameFor(0, estrella)).toBe('Estrelles');
  });
});

describe('suggestPlural', () => {
  it.each([
    ['Estrella', 'Estrelles'],
    ['Aigua', 'Aigües'],
    ['Birra', 'Birres'],
    ['Vaca', 'Vaques'],
    ['Truita', 'Truites'],
    ['Coca-Cola', 'Coca-Coles'],
    ['Coca-Cola Zero', 'Coca-Coles Zero'],
    ['Gintònic', 'Gintònics'],
    ['Combinat', 'Combinats'],
    ['Cartró normal', 'Cartrons normals'],
    ['Bikini de pernil', 'Bikinis de pernil'],
    ['Bikini de pernil i formatge', 'Bikinis de pernil i formatge'],
    ['Barreja de fruits secs', 'Barreges de fruits secs'],
    ['Taça de cava', 'Taces de cava'],
    ['Patates xips', 'Patates xips'],
    ['Aquarius', 'Aquarius'],
    ['Refresc', 'Refrescos'],
    ['Vi blanc', 'Vis blancs'],
    ['Entrepà de fuet', 'Entrepans de fuet'],
    ['Cafè', 'Cafès'],
    ['  Clara ', 'Clares'],
  ])('%s → %s', (singular, plural) => {
    expect(suggestPlural(singular)).toBe(plural);
  });
});
