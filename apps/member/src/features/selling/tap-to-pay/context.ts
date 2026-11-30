import { createContext, use } from 'react';

import type { TapToPayAvailability } from '../charge/charge-machine.ts';
import { s } from '../strings.ts';
import type { TapErrorInfo } from './tap-errors.ts';

/**
 * Tap to Pay as the rest of selling sees it, whatever the platform. On the web, and in native builds without the
 * `TAP_TO_PAY` switch, it's simply `off` (TapToPayProvider.tsx); native builds with it run Stripe Terminal
 * (TapToPayProvider.native.tsx). The charge sheet asks `availability`, then `prepare`, `collect` and `cancel`; the
 * settings screen shows `status`, the education and the terms.
 */
export type TapStatus =
  /** Not in this build or on this platform. */
  | { readonly kind: 'off' }
  /** The event or the API switched it off for this platform or app version. */
  | { readonly kind: 'disabled'; readonly reason: string }
  /** This phone can't (too old, no NFC, rooted…). */
  | { readonly kind: 'unsupported'; readonly info: TapErrorInfo }
  | { readonly kind: 'idle' }
  | { readonly kind: 'connecting' }
  | { readonly kind: 'ready' }
  /** Apple's terms aren't accepted yet; only an admin may accept them. */
  | { readonly kind: 'needsTerms'; readonly canAccept: boolean; readonly info: TapErrorInfo }
  | { readonly kind: 'failed'; readonly info: TapErrorInfo };

export class TapError extends Error {
  override readonly name = 'TapError';
  readonly code: string;
  readonly info: TapErrorInfo;
  constructor(code: string, info: TapErrorInfo) {
    super(info.message);
    this.code = code;
    this.info = info;
  }
}

export interface TapToPay {
  readonly status: TapStatus;
  /** Connects the reader if it isn't (it warms up at launch, so usually it already is). */
  readonly prepare: () => Promise<void>;
  /** Collects and processes the `card_present` PaymentIntent the API created. Resolves once the card is charged. */
  readonly collect: (clientSecret: string) => Promise<void>;
  /** Stops collecting, when the customer walks away. */
  readonly cancel: () => Promise<void>;
  /** Admins: connect allowing Apple's terms sheet, so they can accept it. */
  readonly acceptTerms: () => Promise<void>;
  /** Apple's «How to Tap» screens (iOS 18+). False when they can't show here: show our own steps instead. */
  readonly showEducation: () => Promise<boolean>;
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
  cancel: () => Promise.resolve(),
  acceptTerms: unavailable,
  showEducation: () => Promise.resolve(false),
};

export const TapToPayContext = createContext<TapToPay>(TAP_TO_PAY_OFF);

export function useTapToPay(): TapToPay {
  return use(TapToPayContext);
}

/** What the charge sheet's method list makes of the status: hidden, blocked with a reason, warming up, or ready. */
export function tapAvailability(status: TapStatus): TapToPayAvailability {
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
      return { kind: 'blocked', hint: s.tapSettings.status.needsTerms };
    case 'failed':
      return status.info.kind === 'unsupported' ? { kind: 'hidden' } : { kind: 'warming' };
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
