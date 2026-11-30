import { beforeEach, describe, expect, it } from 'vitest';

import { cents } from '@comandes/domain';

import type { Menu, PublicStreamEvent } from '../src/lib/api/index.ts';
import { MockServer } from '../src/mocks/server.ts';

/** The mock (`vite --mode mock`) sells the shared Nestea and Red Bull cans the way the API does. */

beforeEach(() => {
  sessionStorage.clear();
  // No timers: nothing moves unless the test says so.
  sessionStorage.setItem('comandes-mock-manual', '1');
});

function picks(menu: Menu) {
  const refresc = menu.entries.find((entry) => entry.name === 'Refresc');
  const combinat = menu.entries.find((entry) => entry.name === 'Combinat');
  const can = refresc?.variants.find((variant) => variant.name === 'Nestea');
  const gin = combinat?.variants.find((variant) => variant.name === 'Gin');
  const mixers = combinat?.optionGroups[0]?.options ?? [];
  const mixer = mixers.find((option) => option.name === 'Nestea');
  const redBull = mixers.find((option) => option.name === 'Red Bull');
  if (!refresc || !combinat || !can || !gin || !mixer || !redBull) throw new Error('The mock menu changed');
  return { refresc, combinat, can, gin, mixer, redBull };
}

const atHandover = { handover: { kind: 'pickup' as const }, paymentChoice: 'atHandover' as const };

describe('the mock’s shared stock items', () => {
  it('sells the last Nestea as a mixer, sells out Refresc · Nestea, and gives it back on cancel', () => {
    const server = new MockServer();
    const streamed: PublicStreamEvent[] = [];
    server.onPublic((event) => streamed.push(event));
    server.setStock('Nestea', 1);
    const before = picks(server.menu());
    expect(before.can).toMatchObject({ soldOut: false, remaining: 1 });
    expect(before.mixer).toMatchObject({ soldOut: false, remaining: 1 });

    const created = server.createOrder(
      {
        lines: [
          {
            kind: 'menuEntry',
            menuEntryId: before.combinat.id,
            variantId: before.gin.id,
            optionIds: [before.mixer.id],
            quantity: 1,
          },
        ],
        ...atHandover,
        expectedTotalCents: cents(500),
      },
      '"one"',
      undefined,
    );
    if (!('order' in created)) throw new Error(`Refused: ${created.code}`);
    expect(created.order.lines[0]).not.toHaveProperty('stockItems');

    const after = picks(server.menu());
    expect(after.can).toMatchObject({ soldOut: true, remaining: 0 });
    expect(after.mixer).toMatchObject({ soldOut: true, soldOutCause: 'stock', remaining: 0 });
    const updated = streamed.flatMap((event) => (event.type === 'menu.entry_updated' ? [event.entry.name] : []));
    expect(updated).toEqual(['Refresc', 'Combinat', 'Refresc', 'Combinat']);

    const refused = server.createOrder(
      {
        lines: [
          { kind: 'menuEntry', menuEntryId: after.refresc.id, variantId: after.can.id, optionIds: [], quantity: 1 },
        ],
        ...atHandover,
        expectedTotalCents: cents(200),
      },
      '"two"',
      undefined,
    );
    expect(refused).toMatchObject({ code: 'soldOut', variantId: after.can.id, remaining: 0, requested: 1 });

    const { order } = created;
    server.cancel(order.id, order.customerId ?? '', order.version);
    expect(picks(server.menu()).can).toMatchObject({ soldOut: false, remaining: 1 });
  });

  it('lets the page sell what other customers buy, and shows «Queden N» once few are left', () => {
    const server = new MockServer();
    expect(picks(server.menu()).redBull).not.toHaveProperty('remaining');
    expect(server.sellStock('Red Bull', 3)).toBe(5);
    expect(picks(server.menu()).redBull).toMatchObject({ soldOut: false, remaining: 5 });
    expect(server.sellStock('Red Bull')).toBe(0);
    expect(picks(server.menu()).redBull).toMatchObject({ soldOut: true, soldOutCause: 'stock' });
    expect(server.sellStock('Gel')).toBeUndefined();
  });
});
