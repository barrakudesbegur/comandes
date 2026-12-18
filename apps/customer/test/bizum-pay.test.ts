import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import BizumPay from '../src/components/payment/BizumPay.svelte';
import { type BizumNext, forgetPhone, rememberedPhone, rememberPhone } from '../src/lib/bizum.ts';

/** «Pagar amb Bizum» (docs/plan-bizum-rtp.md): the mobile, one button, and what Bizum said. */

// Reduced motion, before Svelte reads it: transitions take no time, so none is cut short by `cleanup()`.
vi.hoisted(() => {
  const real = window.matchMedia.bind(window);
  vi.stubGlobal('matchMedia', (query: string) => real(query.includes('prefers-reduced-motion') ? 'all' : query));
});

beforeEach(() => {
  forgetPhone();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('BizumPay', () => {
  it('asks for the mobile, sends it as +34, and keeps it for next time once Bizum has it', async () => {
    const start = vi.fn((_phone: string) => Promise.resolve<BizumNext>({ kind: 'wait' }));
    render(BizumPay, { amountCents: 1250, start });
    const field = screen.getByLabelText('El teu mòbil');
    expect(field.getAttribute('type')).toBe('tel');
    expect(field.getAttribute('autocomplete')).toBe('tel');
    // An example in the field's own format, as the label stays above it; no notice about keeping it (lib/bizum.ts).
    expect(field.getAttribute('placeholder')).toBe('600 00 00 00');
    expect(screen.queryByText(/recordarem/u)).toBeNull();
    await fireEvent.input(field, { target: { value: '600 00 00 01' } });
    await fireEvent.click(screen.getByRole('button', { name: /Pagar 12,50\s€ amb Bizum/u }));
    await vi.waitFor(() => {
      expect(start).toHaveBeenCalledWith('+34600000001');
    });
    await vi.waitFor(() => {
      expect(rememberedPhone()).toBe('+34600000001');
    });
    expect(await screen.findByText('600 00 00 01')).toBeTruthy();
  });

  it('says a number that isn’t a mobile, in place, and sends nothing', async () => {
    const start = vi.fn((_phone: string) => Promise.resolve<BizumNext>({ kind: 'wait' }));
    render(BizumPay, { amountCents: 1250, start });
    await fireEvent.input(screen.getByLabelText('El teu mòbil'), { target: { value: '972 12 34 56' } });
    await fireEvent.click(screen.getByRole('button', { name: /amb Bizum/u }));
    expect(start).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Revisa el número');
    expect(screen.getByLabelText('El teu mòbil').getAttribute('aria-invalid')).toBe('true');
  });

  it('says a number has no Bizum, and doesn’t keep it', async () => {
    const start = vi.fn((_phone: string) => Promise.resolve<BizumNext>({ kind: 'notBizum' }));
    render(BizumPay, { amountCents: 1250, start });
    await fireEvent.input(screen.getByLabelText('El teu mòbil'), { target: { value: '600000099' } });
    await fireEvent.click(screen.getByRole('button', { name: /amb Bizum/u }));
    expect((await screen.findByRole('alert')).textContent).toContain('no té Bizum');
    expect(rememberedPhone()).toBeUndefined();
  });

  it('pays in one tap with the number it kept, which can be changed or forgotten', async () => {
    rememberPhone('+34700000000', undefined);
    const start = vi.fn((_phone: string) => Promise.resolve<BizumNext>({ kind: 'wait' }));
    render(BizumPay, { amountCents: 300, start });
    expect(screen.queryByLabelText('El teu mòbil')).toBeNull();
    expect(screen.getByText('700 00 00 00')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: /Pagar 3,00\s€ amb Bizum/u }));
    await vi.waitFor(() => {
      expect(start).toHaveBeenCalledWith('+34700000000');
    });
    await fireEvent.click(screen.getByRole('button', { name: /Canviar/u }));
    expect(screen.getByLabelText('El teu mòbil')).toBeTruthy();
    cleanup();
    render(BizumPay, { amountCents: 300, start });
    await fireEvent.click(screen.getByRole('button', { name: 'Oblida el número' }));
    expect(rememberedPhone()).toBeUndefined();
    expect(screen.getByLabelText('El teu mòbil')).toBeTruthy();
  });

  it('goes to Redsys’s page in the same tab when Bizum sends it there', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    const start = vi.fn((_phone: string) =>
      Promise.resolve<BizumNext>({ kind: 'leave', url: 'https://comandes.test/v1/redsys/pay/RDS0' }),
    );
    const busy: boolean[] = [];
    render(BizumPay, { amountCents: 1250, start, onbusy: (value: boolean) => busy.push(value) });
    await fireEvent.input(screen.getByLabelText('El teu mòbil'), { target: { value: '600000001' } });
    await fireEvent.click(screen.getByRole('button', { name: /amb Bizum/u }));
    await vi.waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://comandes.test/v1/redsys/pay/RDS0');
    });
    expect(busy).toEqual([true]);
  });

  it('in the cart’s list is just the number: the cart’s button pays, and the card is one tap away', async () => {
    const start = vi.fn((_phone: string) => Promise.resolve<BizumNext>({ kind: 'notBizum' }));
    const oncard = vi.fn();
    const { component }: { component: { pay: () => Promise<void> } } = render(BizumPay, {
      amountCents: 1250,
      start,
      bare: true,
      oncard,
    });
    expect(screen.queryByRole('button', { name: /Pagar/u })).toBeNull();
    const field = screen.getByLabelText('El teu mòbil');
    await fireEvent.input(field, { target: { value: '600000099' } });
    // The keyboard's key orders nothing.
    await fireEvent.submit(screen.getByRole('form', { name: 'Bizum' }));
    expect(start).not.toHaveBeenCalled();
    await component.pay();
    expect((await screen.findByRole('alert')).textContent).toContain('no té Bizum');
    await fireEvent.click(screen.getByRole('button', { name: 'Pagar amb targeta' }));
    expect(oncard).toHaveBeenCalledOnce();
  });

  it('only says why when paying isn’t possible yet', async () => {
    const start = vi.fn((_phone: string) => Promise.resolve<BizumNext>({ kind: 'wait' }));
    const onblocked = vi.fn();
    render(BizumPay, { amountCents: 1250, start, disabled: true, onblocked });
    await fireEvent.click(screen.getByRole('button', { name: /amb Bizum/u }));
    expect(onblocked).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
  });
});
