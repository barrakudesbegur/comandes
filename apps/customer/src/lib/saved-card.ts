import { ApiProblem, type BrowserInfo, type PublicEvent, type SavedCard, type SavedCardPayment } from './api/index.ts';
import type { Unresolved } from './charging.ts';

/**
 * A card kept for later payments at an event (Redsys's pay-by-reference): «Recorda-la per a la propera» next to a card
 * payment on Redsys's page, then «Pagar 3,00 € amb ···1234» in one tap on our own page. Redsys keeps the card; comandes
 * keeps only its reference, for this phone's customer at this event. Pure, so it's tested.
 */

/** Whether this event lets customers keep a card and pay with it: on Redsys, with `savedCards`, unless on Stripe now. */
export function savedCardsHere(event: Pick<PublicEvent, 'redsys'> | undefined, fellBack: boolean): boolean {
  return !fellBack && event?.redsys?.savedCards === true;
}

type Brand = NonNullable<SavedCard['brand']>;

/** Each brand as people say it. */
export const BRAND_NAMES: Readonly<Record<Brand, string>> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'American Express',
  diners: 'Diners Club',
  jcb: 'JCB',
  unionpay: 'UnionPay',
};

/** Words for a card: what's on screen, and what a screen reader says instead (never «punt punt punt»). */
export interface CardWords {
  readonly shown: string;
  readonly spoken: string;
}

/** «amb ···1234» on the pay button: its last digits, else «la Visa» («l'American Express»), else «la targeta guardada». */
export function cardWords(card: Pick<SavedCard, 'brand' | 'last4'>): CardWords {
  if (card.last4 !== undefined) return { shown: `···${card.last4}`, spoken: `la targeta acabada en ${card.last4}` };
  if (card.brand === undefined) return { shown: 'la targeta guardada', spoken: 'la targeta guardada' };
  const name = BRAND_NAMES[card.brand];
  const words = /^[AEIOU]/u.test(name) ? `l'${name}` : `la ${name}`;
  return { shown: words, spoken: words };
}

/** The kept card's own line: «Visa ···1234», «Targeta ···1234», «Visa», or «Targeta guardada». */
export function cardTitle(card: Pick<SavedCard, 'brand' | 'last4'>): CardWords {
  const name = card.brand === undefined ? undefined : BRAND_NAMES[card.brand];
  if (card.last4 === undefined) {
    const shown = name ?? 'Targeta guardada';
    return { shown, spoken: shown };
  }
  return { shown: `${name ?? 'Targeta'} ···${card.last4}`, spoken: `${name ?? 'Targeta'} acabada en ${card.last4}` };
}

/**
 * The kept card's row, next to its brand's picture: «···1234», so the brand isn't said twice, else the brand, else
 * «Targeta guardada». A screen reader hears the whole of it, «Visa acabada en 1234».
 */
export function keptTitle(card: Pick<SavedCard, 'brand' | 'last4'>): CardWords {
  const title = cardTitle(card);
  return card.last4 === undefined ? title : { shown: `···${card.last4}`, spoken: title.spoken };
}

/** Its last month as the card shows it: `2029-12` is «12/29». */
export function expiryShown(expiry: string): string {
  const [year = '', month = ''] = expiry.split('-');
  return `${month}/${year.slice(-2)}`;
}

/** What `browserInfo` reads: the browser's own objects, or a test's. */
export interface BrowserEnv {
  readonly navigator: Pick<Navigator, 'language'>;
  readonly screen: Pick<Screen, 'colorDepth' | 'width' | 'height'>;
  readonly now: Date;
}

const clamp = (value: number, min: number, max: number, fallback: number): number =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;

/**
 * What the browser says about itself, for the bank's 3-D Secure check (`BrowserInfo`): kept within the contract's
 * bounds, so a browser that reports nothing (a headless one, a screen of 0×0) still gets through.
 */
export function browserInfo(env: BrowserEnv = { navigator, screen, now: new Date() }): BrowserInfo {
  const language = env.navigator.language.trim().slice(0, 35);
  return {
    language: language === '' ? 'ca-ES' : language,
    colorDepth: clamp(env.screen.colorDepth, 1, 64, 24),
    screenWidth: clamp(env.screen.width, 1, 100_000, 1),
    screenHeight: clamp(env.screen.height, 1, 100_000, 1),
    timeZoneOffset: clamp(env.now.getTimezoneOffset(), -840, 840, 0),
    javaEnabled: false,
  };
}

/** What the app does next with a payment with the kept card, or with its refusal. */
export type SavedCardNext =
  /** Done: the order's page celebrates. */
  | { readonly kind: 'paid' }
  /** The bank wants them to confirm it: Redsys's page, and back as from any bank's page. */
  | { readonly kind: 'leave'; readonly url: string }
  /** Redsys didn't answer in time: wait for the order's stream, and never charge again meanwhile. */
  | { readonly kind: 'wait' }
  /** The bank refused the card: the bank's page instead. `forgotten`: the card is gone too. */
  | { readonly kind: 'refused'; readonly forgotten: boolean }
  /** No card kept any more (`notFound`), or kept cards are off now (`featureDisabled`): the bank's page instead. */
  | { readonly kind: 'gone'; readonly off: boolean };

export function savedCardNext(answer: SavedCardPayment | Unresolved): SavedCardNext {
  switch (answer.outcome) {
    case 'paid':
      return { kind: 'paid' };
    case 'confirm':
      return { kind: 'leave', url: answer.redirect.url };
    case 'pending':
      return { kind: 'wait' };
    case 'refused':
      return { kind: 'refused', forgotten: answer.forgotten };
  }
}

/** A refusal that only means the kept card can't pay, or `undefined` for one the caller handles (a toast, Stripe). */
export function savedCardRefusal(error: unknown): Extract<SavedCardNext, { kind: 'gone' }> | undefined {
  if (!(error instanceof ApiProblem)) return undefined;
  if (error.code === 'notFound') return { kind: 'gone', off: false };
  if (error.code === 'featureDisabled') return { kind: 'gone', off: true };
  return undefined;
}

/** The toast for a kept card that couldn't pay, before the bank's page takes over. */
export function savedCardMessage(next: Extract<SavedCardNext, { kind: 'refused' | 'gone' }>): string {
  if (next.kind === 'refused') return 'La targeta no ha funcionat';
  return next.off ? 'Ara no es pot pagar amb la targeta guardada' : 'La targeta ja no està guardada';
}
