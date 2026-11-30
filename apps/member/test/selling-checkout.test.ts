import { describe, expect, it } from 'vitest';

import { cents, DEFAULT_VAT_RATE, type MenuEntry } from '@comandes/domain';

import { customLine, type CartLine } from '../src/features/selling/cart/cart.ts';
import { giveAwaySaleOrder, newSale } from '../src/features/selling/charge/sale.ts';
import {
  destinationLabel,
  INITIAL_CHECKOUT,
  issueMessage,
  validateCheckout,
  type CheckoutState,
} from '../src/features/selling/checkout/checkout.ts';
import { fakeEventId } from '../src/features/selling/fake/fake-ids.ts';
import { fakeMenu, tableIdOf } from '../src/features/selling/fake/fake-menu.ts';
import { quickPick } from '../src/features/selling/menu/product-pick.ts';

const menu = fakeMenu();
const byId = new Map(menu.entries.map((entry) => [entry.id, entry]));
const context = { entryOf: (id: MenuEntry['id']) => byId.get(id), defaultVatRate: DEFAULT_VAT_RATE };

function line(name: string): CartLine {
  const entry = menu.entries.find((candidate) => candidate.name === name);
  if (entry === undefined) throw new Error(name);
  const picked = quickPick(entry, DEFAULT_VAT_RATE);
  if (!picked.ok) throw new Error(picked.message);
  return picked.line;
}

const cart = [line('Cervesa'), line('Aigua')];

describe('checkout', () => {
  it('is on the spot by default, with no name', () => {
    const result = validateCheckout(INITIAL_CHECKOUT, cart, context);
    expect(result).toMatchObject({ ok: true, handover: { kind: 'onTheSpot' }, customerName: undefined });
    expect(result.cart.totalCents).toBe(400);
  });

  it('needs a table or a place for «A taula»', () => {
    const state: CheckoutState = { ...INITIAL_CHECKOUT, handover: 'table' };
    const missing = validateCheckout(state, cart, context);
    expect(missing).toMatchObject({ ok: false, issue: { kind: 'needsDestination' } });
    expect(missing.ok ? undefined : issueMessage(missing.issue)).toBe('Tria a quina taula va');

    const tableId = tableIdOf(0);
    const atTable = validateCheckout(
      { ...state, destination: { kind: 'table', tableId, label: '12', area: 'Carpa' } },
      cart,
      context,
    );
    expect(atTable).toMatchObject({
      ok: true,
      handover: { kind: 'delivery', destination: { kind: 'table', tableId } },
    });
    expect(destinationLabel({ kind: 'table', tableId, label: '12', area: 'Carpa' })).toBe('12 · Carpa');

    const blank = validateCheckout({ ...state, destination: { kind: 'place', place: '   ' } }, cart, context);
    expect(blank).toMatchObject({ ok: false, issue: { kind: 'needsDestination' } });
    const place = validateCheckout({ ...state, destination: { kind: 'place', place: ' Escenari ' } }, cart, context);
    expect(place).toMatchObject({ ok: true, handover: { destination: { kind: 'place', place: 'Escenari' } } });
    const long = validateCheckout({ ...state, destination: { kind: 'place', place: 'x'.repeat(81) } }, cart, context);
    expect(long).toMatchObject({ ok: false, issue: { kind: 'placeTooLong' } });
  });

  it('keeps the table when switching to «Recollida» and back', () => {
    const tableId = tableIdOf(1);
    const state: CheckoutState = {
      handover: 'pickup',
      destination: { kind: 'table', tableId, label: '2' },
      customerName: '',
    };
    expect(validateCheckout(state, cart, context)).toMatchObject({ ok: true, handover: { kind: 'pickup' } });
    expect(validateCheckout({ ...state, handover: 'table' }, cart, context)).toMatchObject({ ok: true });
  });

  it('trims the name and refuses one longer than 40', () => {
    expect(validateCheckout({ ...INITIAL_CHECKOUT, customerName: '  Laia ' }, cart, context)).toMatchObject({
      ok: true,
      customerName: 'Laia',
    });
    expect(validateCheckout({ ...INITIAL_CHECKOUT, customerName: 'x'.repeat(41) }, cart, context)).toMatchObject({
      ok: false,
      issue: { kind: 'nameTooLong' },
    });
  });

  it('refuses an empty cart, one with a sold-out line, and more than 50 lines', () => {
    expect(validateCheckout(INITIAL_CHECKOUT, [], context)).toMatchObject({ ok: false, issue: { kind: 'emptyCart' } });
    const crispetes = menu.entries.find((entry) => entry.name === 'Crispetes');
    const cervesa = cart[0];
    if (crispetes === undefined || cervesa?.kind !== 'menuEntry') throw new Error('fixtures');
    const soldOut: CartLine = {
      ...cervesa,
      key: 'x',
      menuEntryId: crispetes.id,
      variantId: crispetes.variants[0]?.id ?? cervesa.variantId,
    };
    expect(validateCheckout(INITIAL_CHECKOUT, [soldOut], context)).toMatchObject({
      ok: false,
      issue: { kind: 'cartIssues' },
    });
    const many = Array.from({ length: 51 }, (_, index) => customLine(`c${String(index)}`, 'Got', 100));
    expect(validateCheckout(INITIAL_CHECKOUT, many, context)).toMatchObject({
      ok: false,
      issue: { kind: 'tooManyLines' },
    });
  });

  it('makes a sale whose order carries the total it showed, and a give-away with its own key', () => {
    let n = 0;
    const sale = newSale({
      eventId: fakeEventId,
      lines: cart,
      handover: { kind: 'pickup' },
      customerName: ' Pau ',
      totalCents: cents(400),
      newKey: () => {
        n += 1;
        return `key-000000000000000${String(n)}`;
      },
    });
    expect(sale.body).toMatchObject({ handover: { kind: 'pickup' }, customerName: 'Pau', expectedTotalCents: 400 });
    expect(sale.count).toBe(2);
    const gift = giveAwaySaleOrder(sale, { reason: 'prize' });
    expect(gift.orderKey).not.toBe(sale.orderKey);
    expect(gift.body.expectedTotalCents).toBe(0);
    expect(gift.body.lines.every((candidate) => candidate.giveAway?.reason === 'prize')).toBe(true);
  });
});
