import type { CardForm, CardFormPayment, PublicEvent } from './api/index.ts';
import type { Unresolved } from './charging.ts';

/**
 * The card typed on our own page, in Redsys's frame (its inSite, ADR 0021; docs/spec/api.md › The card form). One frame with
 * the three fields: iPhones fill a saved card only when they share one (docs/research/2026-12-23-card-form-on-our-page.md). The
 * box, the label, the ring, the errors and the button are ours. Pure, so it's tested; CardForm.svelte does the talking.
 *
 * The frame's words, by `postMessage` (Redsys's `redsysV3.js`, whose script we don't load):
 * - us: `domain`, once it loads, says which site this is; `{ payFromModule: true }` asks for the card typed;
 * - it: `merchantValidation` asks if the page agrees; us: `{ validation: 'OK' }`;
 * - it: `{ idOper }`, an id for the card typed, or `{ error: 'msgN' }`. A site the bank doesn't list gets `msg18`.
 */

/** Whether cards are typed on our page at this event: on Redsys, with `cardForm`, unless on Stripe now. */
export function cardFormHere(event: Pick<PublicEvent, 'redsys'> | undefined, fellBack: boolean): boolean {
  return !fellBack && event?.redsys?.cardForm === true;
}

/** The frame's two rows, and what's above them inside it (Redsys's empty header), which our box crops. */
export const FRAME_ROW_PX = 52;
export const FRAME_HEADER_PX = 20;
export const FRAME_ROWS_PX = 2 * FRAME_ROW_PX;

/** The box's own colours, as the browser computes them. */
export interface FrameLook {
  readonly background: string;
  readonly ink: string;
}

/** The parameters are the hex of each character's code, as Redsys's script sends them. ASCII only. */
export function hex(text: string): string {
  return Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The frame's address: Redsys's compact layout (`inline`, no logo, no button of its own), painted as our box. Redsys
 * forces its font with `!important`, so ours needs it too; its page loads no fonts, so it's the phone's (rounded on
 * iPhones, like ours).
 */
export function frameSrc(form: CardForm, look: FrameLook): string {
  const font = "ui-rounded,'SF Pro Rounded',system-ui,sans-serif";
  const query = {
    buttonValue: hex('Pagar'),
    styleButton: '',
    styleBody: hex(`margin:0;background:${look.background};color:${look.ink};`),
    styleBox: hex(
      'box-sizing:border-box;display:grid;grid-auto-flow:row;grid-template-columns:100%;' +
        `grid-template-rows:${String(FRAME_ROW_PX)}px ${String(FRAME_ROW_PX)}px;height:${String(FRAME_ROWS_PX)}px;` +
        `border:0;border-radius:0;box-shadow:none;background:${look.background};`,
    ),
    styleBoxText: hex(
      `height:100%;box-sizing:border-box;color:${look.ink};font:700 17px ${font};font-family:${font}!important;`,
    ),
    frame: 'inSite',
    fuc: hex(form.merchantCode),
    terminal: hex(form.terminal),
    order: hex(form.order),
    version: 'V3',
    idioma: 'CA',
    mostrarLogo: 'false',
    estiloInsite: 'inline',
    ocultarBoton: 'true',
  };
  return `${form.frameUrl}?${new URLSearchParams(query).toString()}`;
}

/** What the frame said. */
export type FrameWord =
  /** It's about to hand the card over: does the page agree? */
  | { readonly kind: 'asks' }
  | { readonly kind: 'card'; readonly operationId: string }
  /** This form's number gave its card already. */
  | { readonly kind: 'used' }
  /** This site isn't one the bank lists. */
  | { readonly kind: 'notHere' }
  | { readonly kind: 'error'; readonly text: string };

/** Redsys's error codes (inSite › Errores comunes), in a few words. */
export function errorText(code: string): string {
  switch (code) {
    case 'msg1':
      return 'Omple les dades de la targeta.';
    case 'msg2':
    case 'msg3':
    case 'msg4':
    case 'msg15':
    case 'msg16':
      return 'Repassa el número de la targeta.';
    case 'msg5':
    case 'msg6':
    case 'msg7':
    case 'msg8':
    case 'msg9':
    case 'msg10':
      return 'Repassa la caducitat.';
    case 'msg11':
    case 'msg12':
    case 'msg13':
    case 'msg14':
      return 'Repassa el CVV.';
    default:
      return 'Repassa les dades de la targeta.';
  }
}

/** A message from the frame, or `undefined` for anything else (Redsys's page may say more than we need). */
export function frameWord(data: unknown): FrameWord | undefined {
  if (data === 'merchantValidation') return { kind: 'asks' };
  if (typeof data !== 'object' || data === null) return undefined;
  if ('idOper' in data && typeof data.idOper === 'string') {
    if (data.idOper === '-1') return { kind: 'used' };
    return /^[0-9A-Za-z]{8,64}$/u.test(data.idOper) ? { kind: 'card', operationId: data.idOper } : undefined;
  }
  if ('error' in data && typeof data.error === 'string') {
    return data.error === 'msg18' ? { kind: 'notHere' } : { kind: 'error', text: errorText(data.error) };
  }
  return undefined;
}

/** What the app does next with a payment with the card typed. */
export type CardFormNext =
  | { readonly kind: 'paid' }
  /** To the customer's bank for its check, or to Redsys's page, and back as from any bank's page. */
  | { readonly kind: 'leave'; readonly url: string }
  /** Redsys didn't answer in time: wait for the order's stream, and never charge again meanwhile. */
  | { readonly kind: 'wait' }
  | { readonly kind: 'refused' };

export function cardFormNext(answer: CardFormPayment | Unresolved): CardFormNext {
  switch (answer.outcome) {
    case 'paid':
      return { kind: 'paid' };
    case 'confirm':
      return { kind: 'leave', url: answer.redirect.url };
    case 'pending':
      return { kind: 'wait' };
    case 'refused':
      return { kind: 'refused' };
  }
}

/** The toast for a card the bank refused. */
export const REFUSED_TEXT = 'La targeta no ha funcionat. Prova-ho amb una altra.';
