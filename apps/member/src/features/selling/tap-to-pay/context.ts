import { createContext, use } from 'react';

import type { TapToPayAvailability } from '../charge/charge-machine.ts';
import { s } from '../strings.ts';
import { TAP_TO_PAY_SHORT } from './naming.ts';
import type { TapErrorInfo } from './tap-errors.ts';

/**
 * Tap to Pay as the rest of selling sees it, whatever the platform. On the web, and in native builds without the
 * `TAP_TO_PAY` switch, it's simply `off` (TapToPayProvider.tsx); native builds with it run Stripe Terminal
 * (TapToPayProvider.native.tsx). The charge sheet asks `availability`, then `prepare`, `collect` and `cancel`; the
 * settings screen and the announcement show `status`, the education and the terms.
 *
 * Whether Apple's terms are accepted always comes from Apple, through the SDK's answer when it connects (Apple's
 * review guide, 1.6): nothing about them is stored on the phone.
 */
export type TapStatus =
  /** Not in this build or on this platform. */
  | { readonly kind: 'off' }
  /** The event or the API switched it off for this platform or app version. */
  | { readonly kind: 'disabled'; readonly reason: string }
  /** This phone can't (too old, no NFC, rooted…). */
  | { readonly kind: 'unsupported'; readonly info: TapErrorInfo }
  | { readonly kind: 'idle' }
  /**
   * Connecting. `progress` (0–1) while Apple configures the phone for Tap to Pay, from the SDK's reader-update
   * progress (Apple 3.9.1): the first time, and again whenever Apple asks.
   */
  | { readonly kind: 'connecting'; readonly progress?: number }
  | { readonly kind: 'ready' }
  /** Apple's terms aren't accepted yet; only an admin may accept them. */
  | { readonly kind: 'needsTerms'; readonly canAccept: boolean; readonly info: TapErrorInfo }
  | { readonly kind: 'failed'; readonly info: TapErrorInfo };

/** The card a payment was tried with, for the receipt: what the SDK tells, often both. */
export interface TapCard {
  readonly brand?: string;
  readonly last4?: string;
}

export class TapError extends Error {
  override readonly name = 'TapError';
  readonly code: string;
  readonly info: TapErrorInfo;
  /** The card, when one was read before it failed (a decline): its receipt names it. */
  readonly card: TapCard | undefined;
  constructor(code: string, info: TapErrorInfo, card?: TapCard) {
    super(info.message);
    this.code = code;
    this.info = info;
    this.card = card;
  }
}

export interface TapCollectHooks {
  /** Apple's screen read the card and closed: the payment is being processed now (Apple 5.8). */
  readonly onRead?: () => void;
}

export interface TapToPay {
  readonly status: TapStatus;
  /**
   * Connects the reader if it isn't (it warms up when the event opens, so usually it already is). For an admin it
   * shows Apple's terms if they're still to accept, as Apple's HIG asks of the checkout button. Resolves to whether
   * Apple's terms were accepted just now: the education follows them (Apple 4.2).
   */
  readonly prepare: () => Promise<boolean>;
  /**
   * Collects and processes the `card_present` PaymentIntent the API created, and resolves with the card once it's
   * charged. A decline rejects with a `TapError` carrying the card.
   */
  readonly collect: (clientSecret: string, hooks?: TapCollectHooks) => Promise<TapCard>;
  /**
   * Retrieves a card intent prepared ahead (the API's `prepareCardIntent`) and keeps it, so the press only has to
   * process it: Apple's screen at once (5.6). Resolves once it's held. Needs a ready reader.
   */
  readonly hold: (clientSecret: string) => Promise<void>;
  /** As `collect`, for an intent `hold` keeps: no fetch before Apple's screen. Rejects if it isn't held. */
  readonly collectHeld: (clientSecret: string, hooks?: TapCollectHooks) => Promise<TapCard>;
  /** Forgets a held intent (cancelled, or for another amount). */
  readonly release: (clientSecret: string) => void;
  /** Stops collecting, when the customer walks away. */
  readonly cancel: () => Promise<void>;
  /** Admins: connect allowing Apple's terms sheet, so they can accept it. Resolves to whether they were accepted now. */
  readonly acceptTerms: () => Promise<boolean>;
  /** Apple's «How to Tap» screens (iOS 18+). False when they can't show here: show our own steps instead. */
  readonly showEducation: () => Promise<boolean>;
  /**
   * Makes sure the reader is really connected, asking the SDK rather than trusting the last status, and reconnects in
   * the background if it isn't. The charge sheet calls it when it opens, so a reader the SDK dropped (a phone call,
   * the app in the background) is back before the member presses Tap to Pay (Apple 5.6: its screen within 1 s).
   */
  readonly warm: () => Promise<void>;
}

function unavailable(): Promise<never> {
  return Promise.reject(
    new TapError('UNSUPPORTED_OPERATION', { kind: 'unsupported', message: s.tap.unavailable, fallback: true }),
  );
}

export const TAP_TO_PAY_OFF: TapToPay = {
  status: { kind: 'off' },
  prepare: unavailable,
  collect: unavailable,
  hold: unavailable,
  collectHeld: unavailable,
  release: () => undefined,
  cancel: () => Promise.resolve(),
  acceptTerms: unavailable,
  showEducation: () => Promise.resolve(false),
  warm: () => Promise.resolve(),
};

export const TapToPayContext = createContext<TapToPay>(TAP_TO_PAY_OFF);

export function useTapToPay(): TapToPay {
  return use(TapToPayContext);
}

/** Whether this status can offer Tap to Pay at all: what the announcement and the settings' actions need. */
export function tapOffered(status: TapStatus): boolean {
  switch (status.kind) {
    case 'off':
    case 'disabled':
    case 'unsupported':
      return false;
    case 'failed':
      return status.info.kind !== 'unsupported';
    case 'idle':
    case 'connecting':
    case 'ready':
    case 'needsTerms':
      return true;
  }
}

/**
 * What the charge sheet's method list makes of the status: hidden, shown with a reason it can't charge now, warming
 * up, or ready. Apple's review guide (5.3) wants the button never greyed out or hidden because Tap to Pay isn't
 * enabled yet, so those cases stay shown: an admin's tap opens Apple's terms (`warming`), anyone else's says to ask
 * an admin (`blocked`). `name` is what the platform calls it (tap-name.ts).
 */
export function tapAvailability(status: TapStatus, name: string = TAP_TO_PAY_SHORT): TapToPayAvailability {
  switch (status.kind) {
    case 'off':
    case 'disabled':
    case 'unsupported':
      return { kind: 'hidden' };
    case 'ready':
      return { kind: 'ready' };
    case 'idle':
    case 'connecting':
      return { kind: 'warming' };
    case 'needsTerms':
      return status.canAccept
        ? { kind: 'warming', hint: s.tapSettings.status.needsTerms }
        : { kind: 'blocked', hint: s.tap.askAdmin(name) };
    case 'failed':
      switch (status.info.kind) {
        case 'unsupported':
          return { kind: 'hidden' };
        case 'update':
          return { kind: 'blocked', hint: status.info.message };
        case 'setup':
        case 'terms':
        case 'transient':
        case 'declined':
        case 'timedOut':
        case 'cancelled':
          return { kind: 'warming', hint: status.info.message };
      }
  }
}

/**
 * Whether the charge sheet offers Stripe's own Terminal app instead (charge/stripe-app.ts): whenever Tap to Pay is
 * hidden here, as long as the API would hear of those payments. Not when the API has no Stripe (`switchedOff`: no
 * webhook) or the event has no Location (`noLocation`: a payment's Location is how the API finds its event). A phone
 * that fails Stripe's own checks (rooted, Android before 13, no NFC) fails them in Stripe's app too; it's offered
 * anyway, and the app says so itself.
 */
export function stripeAppFallback(status: TapStatus): boolean {
  switch (status.kind) {
    case 'off':
    case 'unsupported':
      return true;
    case 'disabled':
      return status.reason !== 'switchedOff' && status.reason !== 'noLocation';
    case 'failed':
      return status.info.kind === 'unsupported';
    case 'idle':
    case 'connecting':
    case 'ready':
    case 'needsTerms':
      return false;
  }
}

/** The configuration's progress as a whole percentage, or undefined while it isn't known (Apple 3.9.1). */
export function progressPercent(status: TapStatus): number | undefined {
  if (status.kind !== 'connecting' || status.progress === undefined) return undefined;
  return Math.round(Math.min(1, Math.max(0, status.progress)) * 100);
}
