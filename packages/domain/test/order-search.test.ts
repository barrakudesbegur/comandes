import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  cents,
  matchOrder,
  ORDER_SEARCH_TIME_WINDOW_MINUTES,
  parseOrderQuery,
  searchOrders,
  type SearchableOrder,
} from '../src/index.ts';

type Role = 'placed' | 'charged' | 'handedOver';

function order(overrides: Partial<SearchableOrder<Role>> & { readonly id?: string } = {}): SearchableOrder<Role> & {
  readonly id: string;
} {
  return {
    id: 'o',
    lines: [],
    people: [],
    references: [],
    amounts: [],
    moments: [],
    open: false,
    placedAt: '2026-12-27T20:00:00.000Z',
    ...overrides,
  };
}

const at = (hour: number, minute: number): number => hour * 60 + minute;

const orders = [
  order({
    id: 'two-old',
    number: 2,
    open: false,
    placedAt: '2026-12-27T20:05:00.000Z',
    customerName: 'Núria',
    lines: ['Estrella', 'Estrelles', 'Cervesa'],
    people: [{ name: 'Pau Roca', role: 'placed' }],
    amounts: [cents(450)],
    moments: [{ kind: 'placed', minute: at(21, 5) }],
  }),
  order({
    id: 'two-new',
    number: 2,
    open: true,
    placedAt: '2026-12-27T23:40:00.000Z',
    tableLabel: 'B3',
    lines: ['Gintònic', 'Gintònics', 'Combinat'],
    people: [{ name: 'Laia', role: 'charged' }],
    references: ['2412ab34cd56'],
    amounts: [cents(750)],
    moments: [{ kind: 'placed', minute: at(0, 40) }],
  }),
  order({
    id: 'twenty',
    number: 20,
    open: true,
    placedAt: '2026-12-27T22:00:00.000Z',
    tableLabel: '2',
    customerName: 'Marcel·la',
    lines: ['Aigua'],
    people: [{ name: 'Pau Roca', role: 'handedOver' }],
    references: ['pi_3NkTest'],
    amounts: [cents(150)],
    moments: [
      { kind: 'placed', minute: at(23, 0) },
      { kind: 'handedOver', minute: at(23, 20) },
    ],
  }),
  order({
    id: 'place',
    number: 7,
    open: false,
    placedAt: '2026-12-27T21:00:00.000Z',
    place: 'Al costat de l’escenari',
    lines: ['Patates xips'],
    moments: [{ kind: 'placed', minute: at(22, 0) }],
  }),
] as const;

const ids = (query: string): string[] => searchOrders(orders, query, (item) => item).map((result) => result.item.id);

describe('reading a query', () => {
  it('reads digits, a number and a table', () => {
    expect(parseOrderQuery('23')).toEqual([{ kind: 'digits', value: 23, text: '23' }]);
    expect(parseOrderQuery('#23')).toEqual([{ kind: 'number', value: 23 }]);
    expect(parseOrderQuery('comanda 23')).toEqual([{ kind: 'number', value: 23 }]);
    expect(parseOrderQuery('Núm. 23')).toEqual([{ kind: 'number', value: 23 }]);
    expect(parseOrderQuery('nº 23')).toEqual([{ kind: 'number', value: 23 }]);
    expect(parseOrderQuery('taula 12')).toEqual([{ kind: 'table', label: '12' }]);
    expect(parseOrderQuery('Mesa B3')).toEqual([{ kind: 'table', label: 'b3' }]);
  });

  it('waits for what follows a keyword typed at the end', () => {
    expect(parseOrderQuery('taula')).toEqual([]);
    expect(parseOrderQuery('comanda')).toEqual([]);
    expect(parseOrderQuery('#')).toEqual([]);
    expect(parseOrderQuery('comanda laia')).toEqual([{ kind: 'word', text: 'laia', raw: 'laia' }]);
  });

  it('reads amounts, with a comma, a dot or the euro sign', () => {
    for (const typed of ['7,50', '7.5', '7,5 €', '7,50€', '7.50 €']) {
      expect(parseOrderQuery(typed)).toEqual([{ kind: 'amount', cents: 750 }]);
    }
    expect(parseOrderQuery('12€')).toEqual([{ kind: 'amount', cents: 1200 }]);
    expect(parseOrderQuery('12 €')).toEqual([{ kind: 'amount', cents: 1200 }]);
  });

  it('reads a time as a window around it, and an hour as the whole hour', () => {
    const window = ORDER_SEARCH_TIME_WINDOW_MINUTES;
    expect(parseOrderQuery('21:15')).toEqual([
      { kind: 'time', from: at(21, 15) - window, to: at(21, 15) + window, at: at(21, 15) },
    ]);
    expect(parseOrderQuery('21h15')).toEqual(parseOrderQuery('21:15'));
    expect(parseOrderQuery('21h')).toEqual([{ kind: 'time', from: at(21, 0), to: at(21, 59) }]);
    expect(parseOrderQuery('21:')).toEqual(parseOrderQuery('21h'));
    // Halfway through the minutes, still the hour.
    expect(parseOrderQuery('21:1')).toEqual(parseOrderQuery('21h'));
    // Around midnight, the window wraps.
    expect(parseOrderQuery('00:05')).toEqual([{ kind: 'time', from: at(23, 50), to: at(0, 20), at: 5 }]);
  });

  it('reads anything else as words, folded, keeping what was typed for references', () => {
    expect(parseOrderQuery('  Núria  GIN ')).toEqual([
      { kind: 'word', text: 'nuria', raw: 'núria' },
      { kind: 'word', text: 'gin', raw: 'gin' },
    ]);
    expect(parseOrderQuery('pi_3NK')).toEqual([
      { kind: 'word', text: 'pi', raw: 'pi_3nk' },
      { kind: 'word', text: '3nk', raw: 'pi_3nk' },
    ]);
    expect(parseOrderQuery('25:00')).toEqual([{ kind: 'word', text: '25:00', raw: '25:00' }]);
    expect(parseOrderQuery('· - ')).toEqual([]);
  });
});

describe('finding orders', () => {
  it('finds an order by its whole number, the open one first, and never 20 for 2', () => {
    // «2»: both orders 2 (the open one first), then the order to table 2.
    expect(ids('2')).toEqual(['two-new', 'two-old', 'twenty']);
    expect(ids('#2')).toEqual(['two-new', 'two-old']);
    expect(ids('comanda 20')).toEqual(['twenty']);
  });

  it('finds a table by its label, whole or by its start', () => {
    expect(ids('taula 2')).toEqual(['twenty']);
    expect(ids('b3')).toEqual(['two-new']);
    expect(ids('taula b')).toEqual(['two-new']);
  });

  it('finds a customer, a place, a member and a line by the start of a word, accents aside', () => {
    expect(ids('nuria')).toEqual(['two-old']);
    expect(ids('marcel')).toEqual(['twenty']);
    expect(ids('escenari')).toEqual(['place']);
    expect(ids('roca')).toEqual(['twenty', 'two-old']);
    expect(ids('gintonic')).toEqual(['two-new']);
    expect(ids('estrelles')).toEqual(['two-old']);
  });

  it('finds inside a word from three characters', () => {
    expect(ids('rel')).toEqual(['two-old']);
    expect(ids('re')).toEqual([]);
  });

  it('finds a payment by part of its reference, from four characters', () => {
    expect(ids('ab34')).toEqual(['two-new']);
    expect(ids('2412')).toEqual(['two-new']);
    expect(ids('PI_3NKT')).toEqual(['twenty']);
    expect(ids('ab3')).toEqual([]);
  });

  it('finds an amount', () => {
    expect(ids('7,50')).toEqual(['two-new']);
    expect(ids('1,5 €')).toEqual(['twenty']);
    expect(ids('3 €')).toEqual([]);
  });

  it('finds orders around a time, nearest first, across midnight', () => {
    expect(ids('21:10')).toEqual(['two-old']);
    expect(ids('22h')).toEqual(['place']);
    expect(ids('00:30')).toEqual(['two-new']);
    // Placed at 23:00 and handed over at 23:20: 23:30 finds it by its handover, 23:10 by its placing (which outranks).
    expect(searchOrders(orders, '23:30', (item) => item)[0]?.matches).toEqual([
      { field: 'time', moment: { kind: 'handedOver', minute: at(23, 20) } },
    ]);
    expect(searchOrders(orders, '23:10', (item) => item)[0]?.matches).toEqual([
      { field: 'time', moment: { kind: 'placed', minute: at(23, 0) } },
    ]);
  });

  it('needs every part to match', () => {
    expect(ids('2 laia')).toEqual(['two-new']);
    expect(ids('2 roca')).toEqual(['two-old', 'twenty']);
    expect(ids('2 nobody')).toEqual([]);
  });

  it('says why each part matched', () => {
    const [first] = searchOrders(orders, '2 laia', (item) => item);
    expect(first?.matches).toEqual([
      { field: 'number' },
      { field: 'person', person: { name: 'Laia', role: 'charged' } },
    ]);
    expect(matchOrder(orders[1], parseOrderQuery('ab34 7,50'))?.matches).toEqual([
      { field: 'reference', reference: '2412ab34cd56' },
      { field: 'amount', cents: 750 },
    ]);
  });

  it('gives every order, newest first, for an empty query or a lone keyword', () => {
    expect(ids('')).toEqual(['two-new', 'twenty', 'place', 'two-old']);
    expect(ids('taula ')).toEqual(['two-new', 'twenty', 'place', 'two-old']);
  });

  it('always finds an order by its own number', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 99 }), fc.boolean(), (number, open) => {
        const one = order({ id: 'x', number, open });
        expect(searchOrders([one], String(number), (item) => item).map((result) => result.item.id)).toEqual(['x']);
        expect(searchOrders([one], String(number + 100), (item) => item)).toEqual([]);
      }),
    );
  });
});
