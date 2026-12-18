import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { cents } from '@comandes/domain';

import HowToPay from '../src/components/HowToPay.svelte';
import { customer } from '../src/lib/customer.svelte.ts';
import { lastMethod } from '../src/lib/pay-method.ts';
import type { PayMethod } from '../src/lib/pay-method.ts';
import { order } from './fixtures.ts';

/**
 * «Com pagues?» on the page of an order still to pay: the cart's cards with what they said picked, Efectiu and Datàfon
 * saved as they're tapped, the notes and coins once they stop, and Bizum or the card paying it there and then.
 */

// Reduced motion, before Svelte reads it: transitions take no time, so none is cut short by `cleanup()`.
vi.hoisted(() => {
  const real = window.matchMedia.bind(window);
  vi.stubGlobal('matchMedia', (query: string) => real(query.includes('prefers-reduced-motion') ? 'all' : query));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const delivery = { kind: 'delivery', destination: { kind: 'place', place: 'Al fons' } } as const;
const METHODS: readonly PayMethod[] = ['bizum', 'card', 'cash', 'terminal'];
/** Stands in for the page's PayOrder: says which way it pays. */
const online = createRawSnippet((method: () => PayMethod) => ({ render: () => `<p>Pagar ara: ${method()}</p>` }));

function show(props: Partial<Parameters<typeof order>[0]> = {}, tried?: PayMethod) {
  const shown = order({ handover: delivery, ...props });
  render(HowToPay, { order: shown, methods: METHODS, comesToYou: true, tried, online });
  return shown;
}

describe('HowToPay', () => {
  it('shows every way, in two groups, with nothing picked when they never said', () => {
    show();
    const radios = screen.getAllByRole<HTMLInputElement>('radio');
    expect(radios.map((radio) => radio.value)).toEqual(['bizum', 'card', 'cash', 'terminal']);
    expect(radios.some((radio) => radio.checked)).toBe(false);
    expect(screen.getByText('Ara, amb el mòbil')).toBeTruthy();
    expect(screen.getByText('Quan te la portem')).toBeTruthy();
  });

  it('picks what they said, and saves another way as it’s tapped', async () => {
    const say = vi.spyOn(customer, 'sayHowToPay').mockResolvedValue(undefined);
    const shown = show({ handoverPayment: { method: 'cash', cashCents: cents(2000) } });
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Efectiu/u }).checked).toBe(true);
    expect(screen.getByRole('button', { name: /^20\s€, 1/u })).toBeTruthy();
    await fireEvent.click(screen.getByRole('radio', { name: /Datàfon/u }));
    expect(say).toHaveBeenCalledWith(shown, { method: 'card' });
    expect(screen.getByText('Et portem el datàfon.')).toBeTruthy();
    // The next order starts on it.
    expect(lastMethod()).toBe('terminal');
  });

  it('with cash, saves the notes and coins once they stop tapping', async () => {
    vi.useFakeTimers();
    const say = vi.spyOn(customer, 'sayHowToPay').mockResolvedValue(undefined);
    const shown = show({ handoverPayment: { method: 'cash' } });
    expect(screen.getByText('Opcional')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: /^20\s€, cap/u }));
    await fireEvent.click(screen.getByRole('button', { name: /^20\s€, 1/u }));
    expect(say).not.toHaveBeenCalled();
    vi.advanceTimersByTime(800);
    expect(say).toHaveBeenCalledWith(shown, { method: 'cash', cashCents: 4000 });
  });

  it('pays it now with Bizum or the card, saving nothing', async () => {
    const say = vi.spyOn(customer, 'sayHowToPay').mockResolvedValue(undefined);
    show({ handoverPayment: { method: 'card' } });
    await fireEvent.click(screen.getByRole('radio', { name: /Bizum/u }));
    expect(screen.getByText('Pagar ara: bizum')).toBeTruthy();
    expect(say).not.toHaveBeenCalled();
  });

  it('picks again a way tried from here that didn’t go', () => {
    show({ handoverPayment: { method: 'cash' } }, 'bizum');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Bizum/u }).checked).toBe(true);
  });

  it('offers only paying now on an order that was to be paid now', () => {
    show({ paymentChoice: 'payNow' });
    expect(screen.getAllByRole<HTMLInputElement>('radio').map((radio) => radio.value)).toEqual(['bizum', 'card']);
  });
});
