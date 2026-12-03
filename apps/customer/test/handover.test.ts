import { describe, expect, it } from 'vitest';

import { handoverInput } from '../src/lib/handover.ts';
import { tableId } from './fixtures.ts';

/** The cart asks where the customer is for both choices (ADR 0014): optional for a pickup, required for a delivery. */

const B3 = tableId('b3b3b');

describe('what the cart sends as the handover', () => {
  it('a pickup takes the table chosen at home or from the QR, so a member can bring it', () => {
    expect(handoverInput('pickup', { destination: 'table', tableId: B3, place: '' })).toEqual({
      kind: 'pickup',
      destination: { kind: 'table', tableId: B3 },
    });
  });

  it('a pickup takes a place in words, trimmed, or nothing at all', () => {
    expect(handoverInput('pickup', { destination: 'place', tableId: undefined, place: '  Escenari ' })).toEqual({
      kind: 'pickup',
      destination: { kind: 'place', place: 'Escenari' },
    });
    expect(handoverInput('pickup', { destination: 'place', tableId: undefined, place: '  ' })).toEqual({
      kind: 'pickup',
    });
    // «No soc a cap taula»: the table chosen earlier isn't sent.
    expect(handoverInput('pickup', { destination: 'place', tableId: B3, place: '' })).toEqual({ kind: 'pickup' });
  });

  it('a delivery goes to the table, or to the place typed', () => {
    expect(handoverInput('delivery', { destination: 'table', tableId: B3, place: 'Escenari' })).toEqual({
      kind: 'delivery',
      destination: { kind: 'table', tableId: B3 },
    });
    expect(handoverInput('delivery', { destination: 'place', tableId: B3, place: 'Escenari' })).toEqual({
      kind: 'delivery',
      destination: { kind: 'place', place: 'Escenari' },
    });
  });
});
