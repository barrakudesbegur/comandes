import { describe, expect, it } from 'vitest';

import { cents } from '@comandes/domain';
import { light } from '@comandes/theme';

import { ApiProblem } from '../src/lib/api/index.ts';
import { formRefusal } from '../src/lib/card-form.svelte.ts';
import { cardFormHere, cardFormNext, errorText, frameSrc, frameWord, hex } from '../src/lib/card-form.ts';
import { id } from './fixtures.ts';

const FORM = {
  frameUrl: 'https://sis.redsys.es/sis/getInputNC',
  merchantCode: '999008881',
  terminal: '1',
  order: '0412ABCDEFGH',
  form: 'v1.a.b',
};

function unhex(text: string | null): string {
  return (text ?? '').replaceAll(/../gu, (pair) => String.fromCodePoint(Number.parseInt(pair, 16)));
}

describe('the card form', () => {
  it('is only on Redsys with `cardForm`, and not once the checkout fell back to Stripe', () => {
    expect(cardFormHere({ redsys: { livemode: false, cardForm: true } }, false)).toBe(true);
    expect(cardFormHere({ redsys: { livemode: false, cardForm: true } }, true)).toBe(false);
    expect(cardFormHere({ redsys: { livemode: false } }, false)).toBe(false);
    expect(cardFormHere(undefined, false)).toBe(false);
  });

  it('asks Redsys for its compact form, painted as our box, with its button and logo off', () => {
    const url = new URL(frameSrc(FORM, { background: light.colors.cardFace, ink: light.colors.onCardFace }));
    expect(url.origin + url.pathname).toBe(FORM.frameUrl);
    const query = url.searchParams;
    expect(unhex(query.get('fuc'))).toBe('999008881');
    expect(unhex(query.get('terminal'))).toBe('1');
    expect(unhex(query.get('order'))).toBe('0412ABCDEFGH');
    expect(Object.fromEntries(query)).toMatchObject({
      frame: 'inSite',
      estiloInsite: 'inline',
      idioma: 'CA',
      mostrarLogo: 'false',
      ocultarBoton: 'true',
    });
    expect(unhex(query.get('styleBox'))).toContain('grid-template-rows:52px 52px');
    expect(unhex(query.get('styleBox'))).toContain(`background:${light.colors.cardFace}`);
    // Redsys's stylesheet forces its own font.
    expect(unhex(query.get('styleBoxText'))).toMatch(/font-family:ui-rounded.*!important/u);
    expect(hex('1')).toBe('31');
  });

  it('reads the frame’s words, and nothing else', () => {
    expect(frameWord('merchantValidation')).toEqual({ kind: 'asks' });
    const operationId = 'a998ca443f05c8ffc79b4c59f7bbb2ceec7e2646';
    expect(frameWord({ idOper: operationId })).toEqual({ kind: 'card', operationId });
    expect(frameWord({ idOper: '-1' })).toEqual({ kind: 'used' });
    expect(frameWord({ error: 'msg18' })).toEqual({ kind: 'notHere' });
    expect(frameWord({ error: 'msg16' })).toEqual({ kind: 'error', text: 'Repassa el número de la targeta.' });
    for (const other of ['domain', undefined, null, 5, {}, { idOper: 5 }, { idOper: '<b>' }]) {
      expect(frameWord(other)).toBeUndefined();
    }
  });

  it('says what to look at for each of Redsys’s errors', () => {
    expect(errorText('msg1')).toBe('Omple les dades de la targeta.');
    expect(errorText('msg8')).toBe('Repassa la caducitat.');
    expect(errorText('msg11')).toBe('Repassa el CVV.');
    expect(errorText('msg99')).toBe('Repassa les dades de la targeta.');
  });

  it('does what each answer asks', () => {
    const payment = { paymentId: id('payment', 1), amountCents: cents(300), currency: 'eur' as const };
    expect(cardFormNext({ outcome: 'paid', ...payment })).toEqual({ kind: 'paid' });
    expect(cardFormNext({ outcome: 'pending', ...payment })).toEqual({ kind: 'wait' });
    expect(cardFormNext({ outcome: 'refused' })).toEqual({ kind: 'refused' });
    const url = 'https://comandes.test/v1/redsys/pay/RDS';
    const redirect = { ...payment, provider: 'redsys' as const, url, expiresAt: '2026-12-27T20:15:00.000Z' };
    expect(cardFormNext({ outcome: 'confirm', redirect })).toEqual({ kind: 'leave', url });
  });

  it('tells a used form from what the order owes having changed', () => {
    const problem = (code: string) => new ApiProblem({ code, status: 409, title: 'x' });
    expect(formRefusal(problem('validation'))).toBe('again');
    expect(formRefusal(problem('amountChanged'))).toBe('changed');
    // Waited for before it gets here (test/charging.test.ts).
    expect(formRefusal(problem('conflict'))).toBeUndefined();
    expect(formRefusal(problem('featureDisabled'))).toBe('off');
    expect(formRefusal(problem('paymentProviderChanged'))).toBeUndefined();
    expect(formRefusal(new Error('x'))).toBeUndefined();
  });
});
