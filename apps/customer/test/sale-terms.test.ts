import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';

import SaleTerms from '../src/components/SaleTerms.svelte';
import { mockEvent } from '../src/mocks/data.ts';

/** What the checkout shows next to «Pagar»: who sells, with the address (Redsys asks for it during payment). */

afterEach(() => {
  cleanup();
});

describe('before paying', () => {
  it('names the seller with NIF, address and phone, and links the terms', () => {
    const event = mockEvent();
    const seller = { name: 'Associació de prova', taxId: 'G00000000', address: 'Begur, Espanya', email: 'a@b.org' };
    render(SaleTerms, {
      event: { ...event, seller: { ...seller, phone: '+34 600 000 000' } },
      totalCents: 750,
      vatCents: 68,
    });

    expect(screen.getByText(/^Ven:/u).textContent.trim()).toBe(
      'Ven: Associació de prova · NIF G00000000 · Begur, Espanya · +34 600 000 000',
    );
    expect(screen.getByRole('link', { name: 'Qui ven' }).getAttribute('href')).toBe('/quina-2026/qui-ven');
  });

  it('leaves the phone out when there is none', () => {
    const event = mockEvent();
    const seller = { name: 'Associació de prova', taxId: 'G00000000', address: 'Begur, Espanya', email: 'a@b.org' };
    render(SaleTerms, { event: { ...event, seller }, totalCents: 750, vatCents: 68 });

    expect(screen.getByText(/^Ven:/u).textContent.trim()).toBe(
      'Ven: Associació de prova · NIF G00000000 · Begur, Espanya',
    );
  });
});
