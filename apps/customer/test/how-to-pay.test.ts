import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { cents } from '@comandes/domain';

import HowToPay from '../src/components/HowToPay.svelte';
import { customer } from '../src/lib/customer.svelte.ts';
import { order } from './fixtures.ts';

/** «Com pagaràs?», the chips: native radios, none picked to start with, one tap to say it. */

// Reduced motion, before Svelte reads it: transitions take no time, so none is cut short by `cleanup()`.
vi.hoisted(() => {
  const real = window.matchMedia.bind(window);
  vi.stubGlobal('matchMedia', (query: string) => real(query.includes('prefers-reduced-motion') ? 'all' : query));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const delivery = { kind: 'delivery', destination: { kind: 'place', place: 'Al fons' } } as const;

describe('HowToPay', () => {
  it('asks in one group, with nothing picked', () => {
    render(HowToPay, { order: order({ handover: delivery }) });
    expect(screen.getByRole('group', { name: /Com pagaràs\?/u })).toBeTruthy();
    const radios = screen.getAllByRole<HTMLInputElement>('radio');
    expect(radios).toHaveLength(5);
    expect(radios.some((radio) => radio.checked)).toBe(false);
  });

  it('saves with the tap, method and note at once', async () => {
    const say = vi.spyOn(customer, 'sayHowToPay').mockResolvedValue(undefined);
    const asked = order({ handover: delivery });
    render(HowToPay, { order: asked });
    await fireEvent.click(screen.getByRole('radio', { name: /Amb 20/u }));
    expect(say).toHaveBeenCalledWith(asked, { method: 'cash', cashCents: 2000 });
  });

  it('shows what the order says, and what the member will bring', () => {
    render(HowToPay, {
      order: order({ handover: delivery, handoverPayment: { method: 'cash', cashCents: cents(2000) } }),
    });
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Amb 20/u }).checked).toBe(true);
    expect(screen.getByText(/Portarem 15,00\s€ de canvi\./u)).toBeTruthy();
  });
});
