import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { siAmericanexpress } from 'simple-icons';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { cents } from '@comandes/domain';

import CardArt from '../src/components/payment/CardArt.svelte';
import SavedCardPay from '../src/components/payment/SavedCardPay.svelte';
import { ApiProblem } from '../src/lib/api/index.ts';
import { readCheckout, writeCheckout } from '../src/lib/checkout.ts';
import {
  browserInfo,
  cardTitle,
  cardWords,
  expiryShown,
  keptTitle,
  savedCardMessage,
  savedCardNext,
  savedCardRefusal,
  savedCardsHere,
} from '../src/lib/saved-card.ts';
import { id } from './fixtures.ts';

/** A card kept for later payments (Redsys's pay-by-reference): «Pagar 3,00 € amb ···1234» in one tap. */

// Reduced motion, before Svelte reads it: transitions take no time, so none is cut short by `cleanup()`.
vi.hoisted(() => {
  const real = window.matchMedia.bind(window);
  vi.stubGlobal('matchMedia', (query: string) => real(query.includes('prefers-reduced-motion') ? 'all' : query));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const problem = (code: string, extra: Record<string, unknown> = {}) =>
  new ApiProblem({ code, status: 400, title: 'x', ...extra });

describe('where cards are kept', () => {
  it('is only on Redsys with `savedCards`, and not once the checkout fell back to Stripe', () => {
    expect(savedCardsHere({ redsys: { livemode: false, savedCards: true } }, false)).toBe(true);
    expect(savedCardsHere({ redsys: { livemode: false, savedCards: true } }, true)).toBe(false);
    expect(savedCardsHere({ redsys: { livemode: false } }, false)).toBe(false);
    expect(savedCardsHere({}, false)).toBe(false);
    expect(savedCardsHere(undefined, false)).toBe(false);
  });
});

describe('a kept card’s words', () => {
  it('on the button: its last digits, else its brand with its article, else «la targeta guardada»', () => {
    expect(cardWords({ brand: 'visa', last4: '1234' })).toEqual({
      shown: '···1234',
      spoken: 'la targeta acabada en 1234',
    });
    expect(cardWords({ last4: '0042' }).shown).toBe('···0042');
    expect(cardWords({ brand: 'visa' })).toEqual({ shown: 'la Visa', spoken: 'la Visa' });
    expect(cardWords({ brand: 'mastercard' }).shown).toBe('la Mastercard');
    expect(cardWords({ brand: 'amex' }).shown).toBe("l'American Express");
    expect(cardWords({}).shown).toBe('la targeta guardada');
  });

  it('on its line: brand and last digits, spoken without the dots', () => {
    expect(cardTitle({ brand: 'visa', last4: '4242' })).toEqual({
      shown: 'Visa ···4242',
      spoken: 'Visa acabada en 4242',
    });
    expect(cardTitle({ last4: '4242' }).shown).toBe('Targeta ···4242');
    expect(cardTitle({ brand: 'jcb' }).shown).toBe('JCB');
    expect(cardTitle({}).shown).toBe('Targeta guardada');
  });

  it('on its row, next to its brand’s picture: the digits alone, the brand spoken', () => {
    expect(keptTitle({ brand: 'visa', last4: '4242' })).toEqual({ shown: '···4242', spoken: 'Visa acabada en 4242' });
    expect(keptTitle({ brand: 'jcb' })).toEqual({ shown: 'JCB', spoken: 'JCB' });
    expect(keptTitle({}).shown).toBe('Targeta guardada');
  });

  it('its last month as the card shows it', () => {
    expect(expiryShown('2029-12')).toBe('12/29');
    expect(expiryShown('2031-03')).toBe('03/31');
  });
});

describe('the browser’s details for 3-D Secure', () => {
  it('are what the browser says', () => {
    const now = new Date('2026-12-27T21:00:00+01:00');
    const info = browserInfo({
      navigator: { language: 'ca-ES' },
      screen: { colorDepth: 24, width: 390, height: 844 },
      now,
    });
    expect(info).toEqual({
      language: 'ca-ES',
      colorDepth: 24,
      screenWidth: 390,
      screenHeight: 844,
      timeZoneOffset: now.getTimezoneOffset(),
      javaEnabled: false,
    });
  });

  it('stay within the contract’s bounds when a browser says nothing useful', () => {
    const info = browserInfo({
      navigator: { language: '' },
      screen: { colorDepth: 0, width: 0, height: Number.NaN },
      now: new Date(),
    });
    expect(info.language).toBe('ca-ES');
    expect(info.colorDepth).toBe(1);
    expect(info.screenWidth).toBe(1);
    expect(info.screenHeight).toBe(1);
    expect(
      browserInfo({ navigator: { language: 'x'.repeat(50) }, screen: window.screen, now: new Date() }).language,
    ).toHaveLength(35);
  });
});

describe('what a payment with the kept card leads to', () => {
  const money = { paymentId: id('payment', 3), amountCents: cents(300), currency: 'eur' } as const;

  it('paid, the bank’s check on Redsys’s page, waiting, or refused', () => {
    expect(savedCardNext({ outcome: 'paid', ...money })).toEqual({ kind: 'paid' });
    expect(savedCardNext({ outcome: 'pending', ...money })).toEqual({ kind: 'wait' });
    expect(
      savedCardNext({
        outcome: 'confirm',
        redirect: {
          provider: 'redsys',
          url: 'https://comandes.test/v1/redsys/pay/RDS0',
          expiresAt: '2026-12-27T21:15:00.000Z',
          ...money,
        },
      }),
    ).toEqual({ kind: 'leave', url: 'https://comandes.test/v1/redsys/pay/RDS0' });
    expect(savedCardNext({ outcome: 'refused', forgotten: true })).toEqual({ kind: 'refused', forgotten: true });
  });

  it('is gone when the API has no card any more, or kept cards are off; anything else is the caller’s', () => {
    expect(savedCardRefusal(problem('notFound'))).toEqual({ kind: 'gone', off: false });
    expect(savedCardRefusal(problem('featureDisabled', { feature: 'savedCards' }))).toEqual({
      kind: 'gone',
      off: true,
    });
    expect(savedCardRefusal(problem('paymentProviderChanged'))).toBeUndefined();
    expect(savedCardRefusal(new Error('offline'))).toBeUndefined();
  });

  it('says so in a few words', () => {
    expect(savedCardMessage({ kind: 'refused', forgotten: false })).toBe('La targeta no ha funcionat');
    expect(savedCardMessage({ kind: 'gone', off: false })).toBe('La targeta ja no està guardada');
    expect(savedCardMessage({ kind: 'gone', off: true })).toBe('Ara no es pot pagar amb la targeta guardada');
  });
});

describe('the cart’s checkout', () => {
  it('remembers that its placing asked to keep the card, so the same key says the same', () => {
    writeCheckout('quina-2026', { signature: 's', key: 'k', saveCard: true });
    expect(readCheckout('quina-2026')).toEqual({ signature: 's', key: 'k', saveCard: true });
    writeCheckout('quina-2026', { signature: 's', key: 'k' });
    expect(readCheckout('quina-2026')?.saveCard).toBeUndefined();
    writeCheckout('quina-2026', undefined);
  });
});

describe('SavedCardPay', () => {
  const card = { brand: 'visa', last4: '4242', expiry: '2029-12' } as const;

  it('shows only the amount, and says the card ending in 4242 to screen readers', () => {
    render(SavedCardPay, { card, amountCents: 300, start: () => Promise.resolve(undefined) });
    const button = screen.getByRole('button', { name: /Pagar 3,00\s€ amb la targeta acabada en 4242/u });
    expect(button.textContent).not.toContain('···4242');
  });

  it('goes to Redsys’s page only when the bank wants them to confirm', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    let resolve: (url: string | undefined) => void = () => undefined;
    const start = vi.fn(
      () =>
        new Promise<string | undefined>((done) => {
          resolve = done;
        }),
    );
    const busy: boolean[] = [];
    render(SavedCardPay, { card, amountCents: 300, start, onbusy: (value: boolean) => busy.push(value) });

    const button = screen.getByRole('button', { name: /amb la targeta acabada en 4242/u });
    await fireEvent.click(button);
    expect(start).toHaveBeenCalledOnce();
    expect(busy).toEqual([true]);
    expect(screen.getByRole('button', { name: /Pagant/u }).getAttribute('aria-disabled')).toBe('true');
    // A second tap while it pays does nothing.
    await fireEvent.click(button);
    expect(start).toHaveBeenCalledOnce();

    resolve('https://sis.redsys.es/sis/realizarPago');
    await vi.waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://sis.redsys.es/sis/realizarPago');
    });
    expect(busy).toEqual([true]);
  });

  it('wakes up when it’s done here (paid, waiting, or refused): the page says the rest', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    const busy: boolean[] = [];
    render(SavedCardPay, {
      card,
      amountCents: 300,
      start: () => Promise.resolve(undefined),
      onbusy: (value: boolean) => busy.push(value),
    });
    await fireEvent.click(screen.getByRole('button', { name: /amb la targeta acabada en 4242/u }));
    await vi.waitFor(() => {
      expect(busy).toEqual([true, false]);
    });
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /amb la targeta acabada en 4242/u }).getAttribute('aria-disabled')).toBe(
      'false',
    );
  });

  it('only says why when it can’t pay now', async () => {
    const start = vi.fn(() => Promise.resolve(undefined));
    const onblocked = vi.fn();
    render(SavedCardPay, { card, amountCents: 300, label: 'Ara no es pot demanar', disabled: true, start, onblocked });
    await fireEvent.click(screen.getByRole('button', { name: 'Ara no es pot demanar' }));
    expect(onblocked).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
  });
});

describe('the kept card’s little face', () => {
  it('is American Express’s blue, its box as tall as the face, so no light bars show round it', () => {
    const { container } = render(CardArt, { brand: 'amex' });
    const face = container.querySelector('.art');

    expect(face?.getAttribute('style')).toContain(`background-color: #${siAmericanexpress.hex}`);
    expect(container.querySelector('svg')?.getAttribute('height')).toBe('30');
    // The white behind the letters.
    expect(container.querySelector('svg rect')).not.toBeNull();
  });

  it('stays light for the other brands', () => {
    const { container } = render(CardArt, { brand: 'visa' });

    expect(container.querySelector('.art')?.getAttribute('style') ?? '').not.toContain('background');
  });
});
