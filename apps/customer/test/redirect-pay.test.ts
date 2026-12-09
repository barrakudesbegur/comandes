import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

import RedirectPay from '../src/components/payment/RedirectPay.svelte';

/** The «Pagar» button for the bank's page (ADR 0015, 0017): it places the order, then leaves in the same tab. */

// Reduced motion, before Svelte reads it: transitions take no time, so none is cut short by `cleanup()`.
vi.hoisted(() => {
  const real = window.matchMedia.bind(window);
  vi.stubGlobal('matchMedia', (query: string) => real(query.includes('prefers-reduced-motion') ? 'all' : query));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const METHODS = 'Targeta, Apple Pay, Google Pay o Bizum, a la pàgina segura del Banc Sabadell.';

describe('RedirectPay', () => {
  it('says the amount and where it leads, and goes to the bank’s page in the same tab', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    let resolve: (url: string) => void = () => undefined;
    const start = vi.fn(
      () =>
        new Promise<string>((done) => {
          resolve = done;
        }),
    );
    const busy: boolean[] = [];
    render(RedirectPay, { bank: 'paycomet', amountCents: 1250, start, onbusy: (value: boolean) => busy.push(value) });

    const button = screen.getByRole('button', { name: /Pagar 12,50/u });
    expect(button.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText(METHODS)).toBeTruthy();

    await fireEvent.click(button);
    expect(start).toHaveBeenCalledOnce();
    expect(busy).toEqual([true]);
    expect(screen.getByRole('button', { name: /Obrint el banc/u }).getAttribute('aria-disabled')).toBe('true');
    // A second tap while it's busy does nothing.
    await fireEvent.click(button);
    expect(start).toHaveBeenCalledOnce();

    resolve('https://api.paycomet.com/gateway/form/abc');
    await vi.waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://api.paycomet.com/gateway/form/abc');
    });
    // Still busy: the bank's page is loading.
    expect(busy).toEqual([true]);
  });

  it('wakes up again when placing didn’t lead anywhere (refused, or Stripe takes over)', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    const busy: boolean[] = [];
    render(RedirectPay, {
      bank: 'paycomet',
      amountCents: 900,
      label: 'Tornar-ho a provar',
      start: () => Promise.resolve(undefined),
      onbusy: (value: boolean) => busy.push(value),
    });
    await fireEvent.click(screen.getByRole('button', { name: /Tornar-ho a provar/u }));
    await vi.waitFor(() => {
      expect(busy).toEqual([true, false]);
    });
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Tornar-ho a provar/u }).getAttribute('aria-disabled')).toBe('false');
  });

  it('names what Redsys’s page takes: card and Bizum, on the bank’s page', () => {
    render(RedirectPay, { bank: 'redsys', amountCents: 900, start: () => Promise.resolve(undefined) });
    expect(screen.getByText('Targeta o Bizum, a la pàgina segura del Banc Sabadell.')).toBeTruthy();
  });

  it('says why it can’t pay yet instead of starting', async () => {
    const start = vi.fn(() => Promise.resolve('https://x.test'));
    const onblocked = vi.fn();
    render(RedirectPay, { bank: 'paycomet', amountCents: 900, disabled: true, start, onblocked });
    await fireEvent.click(screen.getByRole('button', { name: /Pagar 9,00/u }));
    expect(onblocked).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
  });
});
