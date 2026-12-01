import {
  calculateChange,
  cents,
  formatEur,
  minCents,
  STRIPE_MINIMUM_CENTS,
  ZERO_CENTS,
  type Cents,
  type ChangePiece,
  type GiveAwayReason,
  type PaymentId,
} from '@comandes/domain';

import { moneyEntryCents, nextMoneyEntry, type KeypadKey } from '@/ui/money-entry';

import { s } from '../strings.ts';
import { EMPTY_GIVE_AWAY, giveAwayReducer, type GiveAwayDraft, type GiveAwayEvent } from './give-away.ts';

/**
 * The charge sheet's state machine (screens.md › Charge sheet; Main mockup › CHARGE … DONE). Pure: the sheet
 * dispatches what the member taps and what the payment layers report, and draws the state. Unit tested in
 * test/selling-charge.test.ts.
 *
 * - `methods`: the amount and the methods, in the spec's order. «Cobrar una part» picks a smaller amount (split).
 * - `cash`: what the customer hands over (quick notes add up, or the keypad), the change shown big.
 * - `terminal`: Datàfon, a confirm.
 * - `tapToPay`: honest phases, from preparing the reader to the card being processed, then how it ended (Apple's
 *   review guide, 5.7–5.9). When it can't charge now (offline, under the minimum, Apple's terms an admin must accept,
 *   an iOS to update), the button still works and this view says why (5.3): `blocked`.
 * - `stripeApp`: where Tap to Pay can't be used, Stripe's own Terminal app (stripe-app.ts): a sale's order is sent
 *   first («Cobrar després»), then the amount and the order number for its note, until the order's balance drops.
 * - `qr`: the pay QR until the order's balance drops.
 * - `giveAway`: «A qui?» (give-away.ts): a collaborator, a member, a customer, or a note.
 * - `success`: what was taken, the change, and what's still owed (then «Cobrar la resta»).
 */
export type ChargeMethod = 'tapToPay' | 'stripeApp' | 'cash' | 'externalTerminal' | 'payLink' | 'giveAway';

/** The methods in the order the spec lists them; Stripe's app takes Tap to Pay's place where it can't be used. */
export const CHARGE_METHODS: readonly ChargeMethod[] = [
  'tapToPay',
  'stripeApp',
  'cash',
  'externalTerminal',
  'payLink',
  'giveAway',
];

export type TapPhase = 'blocked' | 'preparing' | 'creating' | 'waiting' | 'processing' | 'failed';

/** How a Tap to Pay payment that didn't go through ended (Apple 5.9: declined or timed out, or another failure). */
export type TapFailure = 'declined' | 'timedOut' | 'failed';

export type ChargeView =
  | { readonly view: 'methods' }
  | { readonly view: 'part'; readonly entry: string }
  | { readonly view: 'cash'; readonly amountCents: Cents; readonly entry: string; readonly tenderedCents: Cents }
  | { readonly view: 'terminal'; readonly amountCents: Cents }
  | {
      readonly view: 'tapToPay';
      readonly amountCents: Cents;
      readonly phase: TapPhase;
      readonly message?: string;
      readonly paymentId?: PaymentId;
      /** A card was read (the phase reached `processing`): a failure then has a receipt to give (Apple 5.10). */
      readonly read?: boolean;
      readonly failure?: TapFailure;
    }
  | {
      readonly view: 'stripeApp';
      readonly amountCents: Cents;
      /** The balance when it was picked: when it drops, the payment taken in Stripe's app reached the order. */
      readonly startBalanceCents: Cents;
      /** `placing`: a sale's order is being sent, for its number. */
      readonly phase: 'placing' | 'ready' | 'failed';
      readonly message?: string;
    }
  | {
      readonly view: 'qr';
      readonly amountCents: Cents;
      /** The balance when the QR was asked for: when it drops, the customer paid. */
      readonly startBalanceCents: Cents;
      readonly phase: 'creating' | 'showing' | 'failed';
      readonly url?: string;
      readonly expiresAt?: string;
    }
  | ({ readonly view: 'giveAway' } & GiveAwayDraft)
  | {
      readonly view: 'success';
      readonly method: ChargeMethod;
      readonly amountCents: Cents;
      readonly changeCents?: Cents;
      readonly pieces?: readonly ChangePiece[];
      /** Still owed after this payment. */
      readonly leftCents: Cents;
      /** Taken offline: it goes when the connection comes back. */
      readonly queued: boolean;
      readonly reason?: GiveAwayReason;
      /** A give-away's «A qui?»: «DJ Pau», «Membre: Laia», «Client». */
      readonly givenTo?: string;
    };

export interface ChargeState {
  readonly screen: ChargeView;
  /** A part of the balance picked with «Cobrar una part»; without it, the whole balance. */
  readonly partCents?: Cents;
}

export const INITIAL_CHARGE: ChargeState = { screen: { view: 'methods' } };

export type ChargeEvent =
  | { readonly type: 'choose'; readonly method: ChargeMethod }
  | { readonly type: 'back' }
  | { readonly type: 'editPart' }
  | { readonly type: 'partKey'; readonly key: KeypadKey }
  | { readonly type: 'partConfirm' }
  | { readonly type: 'wholeBalance' }
  | { readonly type: 'cashKey'; readonly key: KeypadKey }
  | { readonly type: 'cashAdd'; readonly cents: Cents }
  | { readonly type: 'cashExact' }
  | { readonly type: 'cashClear' }
  | {
      readonly type: 'tap';
      readonly phase: TapPhase;
      readonly message?: string;
      readonly paymentId?: PaymentId;
      readonly failure?: TapFailure;
    }
  /** The Tap to Pay button, pressed when it can't charge now: the view says why (Apple 5.3). */
  | { readonly type: 'tapBlocked'; readonly message: string }
  | { readonly type: 'qrIssued'; readonly url: string; readonly expiresAt: string }
  | { readonly type: 'qrFailed' }
  /** The order is there (a sale's was sent): its number can go in the note. */
  | { readonly type: 'stripeAppReady' }
  | { readonly type: 'stripeAppFailed'; readonly message: string }
  | GiveAwayEvent
  | {
      readonly type: 'paid';
      readonly method: ChargeMethod;
      readonly amountCents: Cents;
      readonly changeCents?: Cents;
      readonly pieces?: readonly ChangePiece[];
      readonly queued?: boolean;
      readonly reason?: GiveAwayReason;
      readonly givenTo?: string;
    }
  /** The order's balance as the cache has it now (after a socket update, or an optimistic patch). */
  | { readonly type: 'balance' }
  | { readonly type: 'chargeRest' };

export interface ChargeContext {
  /** What the order (or the sale) still owes now. */
  readonly balanceCents: Cents;
}

/** What this payment charges: the part picked, or the whole balance, never more than the balance. */
export function chargeAmount(state: ChargeState, context: ChargeContext): Cents {
  return state.partCents === undefined ? context.balanceCents : minCents(state.partCents, context.balanceCents);
}

/** The keypad text for an amount: 1500 → «15», 1550 → «15,50». */
export function entryFor(amount: Cents): string {
  const euros = Math.floor(amount / 100);
  const rest = amount % 100;
  return rest === 0 ? String(euros) : `${String(euros)},${String(rest).padStart(2, '0')}`;
}

/** The most a keypad entry can say (4 euro digits): quick notes stop adding past it. */
const MAX_TENDER = cents(999_999);

function choose(state: ChargeState, method: ChargeMethod, amount: Cents, context: ChargeContext): ChargeState {
  switch (method) {
    case 'cash':
      return { ...state, screen: { view: 'cash', amountCents: amount, entry: '', tenderedCents: ZERO_CENTS } };
    case 'externalTerminal':
      return { ...state, screen: { view: 'terminal', amountCents: amount } };
    case 'tapToPay':
      return { ...state, screen: { view: 'tapToPay', amountCents: amount, phase: 'preparing' } };
    case 'stripeApp':
      return {
        ...state,
        screen: { view: 'stripeApp', amountCents: amount, startBalanceCents: context.balanceCents, phase: 'placing' },
      };
    case 'payLink':
      return {
        ...state,
        screen: { view: 'qr', amountCents: amount, startBalanceCents: context.balanceCents, phase: 'creating' },
      };
    case 'giveAway':
      return { ...state, screen: { view: 'giveAway', ...EMPTY_GIVE_AWAY } };
  }
}

export function chargeReducer(state: ChargeState, event: ChargeEvent, context: ChargeContext): ChargeState {
  const screen = state.screen;
  const amount = chargeAmount(state, context);
  switch (event.type) {
    case 'choose':
      return screen.view === 'methods' ? choose(state, event.method, amount, context) : state;
    case 'back':
      if (screen.view === 'methods' || screen.view === 'success') return state;
      if (screen.view === 'tapToPay' && screen.phase === 'processing') return state;
      return { ...state, screen: { view: 'methods' } };
    case 'editPart':
      if (screen.view !== 'methods') return state;
      return {
        ...state,
        screen: { view: 'part', entry: state.partCents === undefined ? '' : entryFor(state.partCents) },
      };
    case 'partKey':
      if (screen.view !== 'part') return state;
      return { ...state, screen: { view: 'part', entry: nextMoneyEntry(screen.entry, event.key) } };
    case 'partConfirm': {
      if (screen.view !== 'part') return state;
      const part = moneyEntryCents(screen.entry);
      if (part <= 0 || part > context.balanceCents) return state;
      const { partCents: _dropped, ...rest } = state;
      return part === context.balanceCents
        ? { ...rest, screen: { view: 'methods' } }
        : { ...rest, partCents: part, screen: { view: 'methods' } };
    }
    case 'wholeBalance': {
      const { partCents: _dropped, ...rest } = state;
      return { ...rest, screen: screen.view === 'part' ? { view: 'methods' } : screen };
    }
    case 'cashKey': {
      if (screen.view !== 'cash') return state;
      const entry = nextMoneyEntry(screen.entry, event.key);
      return { ...state, screen: { ...screen, entry, tenderedCents: moneyEntryCents(entry) } };
    }
    case 'cashAdd': {
      if (screen.view !== 'cash') return state;
      const tendered = minCents(MAX_TENDER, cents(screen.tenderedCents + event.cents));
      return { ...state, screen: { ...screen, tenderedCents: tendered, entry: entryFor(tendered) } };
    }
    case 'cashExact':
      if (screen.view !== 'cash') return state;
      return {
        ...state,
        screen: { ...screen, tenderedCents: screen.amountCents, entry: entryFor(screen.amountCents) },
      };
    case 'cashClear':
      if (screen.view !== 'cash') return state;
      return { ...state, screen: { ...screen, tenderedCents: ZERO_CENTS, entry: '' } };
    case 'tap': {
      if (screen.view !== 'tapToPay') return state;
      const { message: _message, failure: _failure, ...kept } = screen;
      return {
        ...state,
        screen: {
          ...kept,
          phase: event.phase,
          ...(event.message === undefined ? {} : { message: event.message }),
          ...(event.paymentId === undefined ? {} : { paymentId: event.paymentId }),
          ...(event.phase === 'processing' ? { read: true } : {}),
          ...(event.phase === 'failed' ? { failure: event.failure ?? 'failed' } : {}),
        },
      };
    }
    case 'tapBlocked':
      if (screen.view !== 'methods') return state;
      return { ...state, screen: { view: 'tapToPay', amountCents: amount, phase: 'blocked', message: event.message } };
    case 'qrIssued':
      if (screen.view !== 'qr') return state;
      return { ...state, screen: { ...screen, phase: 'showing', url: event.url, expiresAt: event.expiresAt } };
    case 'qrFailed':
      if (screen.view !== 'qr') return state;
      return { ...state, screen: { ...screen, phase: 'failed' } };
    case 'stripeAppReady': {
      if (screen.view !== 'stripeApp') return state;
      const { message: _message, ...kept } = screen;
      return { ...state, screen: { ...kept, phase: 'ready' } };
    }
    case 'stripeAppFailed':
      if (screen.view !== 'stripeApp') return state;
      return { ...state, screen: { ...screen, phase: 'failed', message: event.message } };
    case 'giveAwayTo':
    case 'giveAwayCollaborator':
    case 'giveAwayAdd':
    case 'giveAwayAddName':
    case 'giveAwayAddKind':
    case 'giveAwayMember':
    case 'giveAwayNote': {
      if (screen.view !== 'giveAway') return state;
      const { view: _view, ...draft } = screen;
      return { ...state, screen: { view: 'giveAway', ...giveAwayReducer(draft, event) } };
    }
    case 'paid': {
      if (screen.view === 'success') return state;
      const left = cents(Math.max(0, context.balanceCents - event.amountCents));
      const { partCents: _dropped, ...rest } = state;
      return {
        ...rest,
        screen: {
          view: 'success',
          method: event.method,
          amountCents: event.amountCents,
          ...(event.changeCents === undefined ? {} : { changeCents: event.changeCents }),
          ...(event.pieces === undefined ? {} : { pieces: event.pieces }),
          leftCents: event.method === 'giveAway' ? ZERO_CENTS : left,
          queued: event.queued ?? false,
          ...(event.reason === undefined ? {} : { reason: event.reason }),
          ...(event.givenTo === undefined ? {} : { givenTo: event.givenTo }),
        },
      };
    }
    case 'balance': {
      // The customer paid the QR, or the card in Stripe's app (or a card payment settled), while the sheet waited.
      const waiting =
        screen.view === 'qr' || (screen.view === 'stripeApp' && screen.phase === 'ready') ? screen : undefined;
      if (waiting !== undefined && context.balanceCents < waiting.startBalanceCents) {
        const paid = cents(waiting.startBalanceCents - context.balanceCents);
        const { partCents: _dropped, ...rest } = state;
        return {
          ...rest,
          screen: {
            view: 'success',
            method: waiting.view === 'qr' ? 'payLink' : 'stripeApp',
            amountCents: paid,
            leftCents: context.balanceCents,
            queued: false,
          },
        };
      }
      return state;
    }
    case 'chargeRest':
      if (screen.view !== 'success' || screen.leftCents <= 0) return state;
      return { screen: { view: 'methods' } };
  }
}

// What the cash view shows -------------------------------------------------------------------------------------------

export interface CashSummary {
  readonly enough: boolean;
  readonly changeCents: Cents | undefined;
  readonly pieces: readonly ChangePiece[];
  readonly missingCents: Cents;
}

export function cashSummary(screen: Extract<ChargeView, { view: 'cash' }>): CashSummary {
  const change = calculateChange(screen.amountCents, screen.tenderedCents);
  const enough = change !== undefined && screen.amountCents > 0;
  return {
    enough,
    changeCents: change?.changeCents,
    pieces: change?.pieces ?? [],
    missingCents: cents(Math.max(0, screen.amountCents - screen.tenderedCents)),
  };
}

/** The quick buttons: what each adds to what the customer handed over. */
export const QUICK_NOTES: readonly Cents[] = [cents(500), cents(1000), cents(2000), cents(5000)];

/** «2 × 5,00 €» for the change pills. */
export function pieceLabel(piece: ChangePiece): string {
  return s.cash.piece(piece.count, formatEur(piece.valueCents));
}

// Which methods can be used now ----------------------------------------------------------------------------------------

export type TapToPayAvailability =
  /** This build, platform, event or device can't: the method isn't shown at all. */
  | { readonly kind: 'hidden' }
  /** It can, but not this member right now (Apple's terms for an admin to accept, an iOS to update): pressing says so. */
  | { readonly kind: 'blocked'; readonly hint: string }
  | { readonly kind: 'ready' }
  /** Still connecting (or an admin's terms to accept, or a failure to retry): picking it waits for the reader. */
  | { readonly kind: 'warming'; readonly hint?: string };

export interface MethodContext {
  readonly amountCents: Cents;
  readonly balanceCents: Cents;
  readonly paidCents: Cents;
  readonly online: boolean;
  /** The event takes card payments (its `stripe` settings are there). */
  readonly cards: boolean;
  readonly tapToPay: TapToPayAvailability;
  /** A sale's order was sent but hasn't come back yet. */
  readonly orderPending: boolean;
  /**
   * Stripe's own Terminal app, where Tap to Pay is hidden: `absent` on this device or for this status, `noNumber` for
   * an order without a number (on the spot), whose payment it couldn't name.
   */
  readonly stripeApp: 'absent' | 'noNumber' | 'available';
  /** Methods the caller allows (the bar might leave some out). */
  readonly allowed?: readonly ChargeMethod[];
}

export interface MethodState {
  readonly method: ChargeMethod;
  readonly shown: boolean;
  readonly enabled: boolean;
  readonly hint?: string;
  /**
   * Tap to Pay only: it looks and works as always (Apple's review guide, 5.3: never greyed out), but pressing it
   * shows this instead of charging.
   */
  readonly blocked?: string;
}

/**
 * Each method in the spec's order, whether it's shown, whether it can be picked now, and why not. Tap to Pay is never
 * disabled once shown (Apple 5.3): a reason it can't charge now goes in `blocked`, which pressing shows.
 */
export function methodStates(context: MethodContext): readonly MethodState[] {
  const nothing = context.amountCents <= 0;
  const belowCardMinimum = context.amountCents < STRIPE_MINIMUM_CENTS;
  const cardHint = !context.cards
    ? s.charge.cardsOff
    : !context.online
      ? s.charge.needsNetwork
      : belowCardMinimum
        ? s.charge.minimum(formatEur(STRIPE_MINIMUM_CENTS))
        : undefined;
  const stripeAppShown = context.stripeApp !== 'absent' && context.tapToPay.kind === 'hidden' && context.cards;
  return CHARGE_METHODS.map((method): MethodState => {
    const allowed = context.allowed === undefined || context.allowed.includes(method);
    if (!allowed) return { method, shown: false, enabled: false };
    if (method === 'tapToPay') {
      const tap = context.tapToPay;
      if (tap.kind === 'hidden' || !context.cards) return { method, shown: false, enabled: false };
      const why = nothing ? s.charge.nothingDue : (cardHint ?? (tap.kind === 'blocked' ? tap.hint : undefined));
      if (why !== undefined) return { method, shown: true, enabled: true, hint: why, blocked: why };
      return {
        method,
        shown: true,
        enabled: true,
        ...(tap.kind === 'warming' ? { hint: tap.hint ?? s.tap.connecting } : {}),
      };
    }
    if (nothing) {
      return {
        method,
        shown: method === 'stripeApp' ? stripeAppShown : true,
        enabled: false,
        hint: s.charge.nothingDue,
      };
    }
    switch (method) {
      case 'stripeApp':
        if (!stripeAppShown) return { method, shown: false, enabled: false };
        if (cardHint !== undefined) return { method, shown: true, enabled: false, hint: cardHint };
        if (context.orderPending) return { method, shown: true, enabled: false, hint: s.charge.sending };
        return context.stripeApp === 'noNumber'
          ? { method, shown: true, enabled: false, hint: s.stripeApp.noNumber }
          : { method, shown: true, enabled: true };
      case 'cash':
      case 'externalTerminal':
        return { method, shown: true, enabled: true };
      case 'payLink':
        return cardHint === undefined
          ? { method, shown: true, enabled: true }
          : { method, shown: true, enabled: false, hint: cardHint };
      case 'giveAway': {
        if (context.paidCents > 0) return { method, shown: true, enabled: false, hint: s.charge.alreadyPaid };
        if (context.orderPending) return { method, shown: true, enabled: false, hint: s.charge.sending };
        if (context.amountCents < context.balanceCents) {
          return { method, shown: true, enabled: false, hint: s.charge.giveAwayWhole };
        }
        return { method, shown: true, enabled: true };
      }
    }
  });
}

/**
 * Whether closing now would leave a half-done payment, so the sheet can't be closed. For Tap to Pay that's only a read
 * card with the bank (`processing`): before that, closing drops the attempt (`tapTeardown`), so the sheet always has a
 * way out, even when the SDK never started collecting.
 */
export function isBusy(screen: ChargeView): boolean {
  return (
    (screen.view === 'tapToPay' && screen.phase === 'processing') ||
    (screen.view === 'qr' && screen.phase !== 'failed') ||
    (screen.view === 'stripeApp' && screen.phase === 'placing')
  );
}

/**
 * What closing the sheet, «Cancel·lar el cobrament» or «Cobrar d'una altra manera» does to a Tap to Pay attempt:
 * - `wait`: a read card is with the bank. Never dropped half-way: the SDK answers, and the sheet says how it ended.
 * - `abandon`: before a card was read. The attempt is dropped at once: its run ends (late answers are ignored), the
 *   SDK is told to stop, and our pending payment is cancelled. It doesn't wait for the SDK, which may never have
 *   started collecting (it failed connecting, or fetching the PaymentIntent) and then would never answer a cancel.
 * - `none`: nothing is running (blocked, failed, or another view).
 */
export type TapTeardown = 'wait' | 'abandon' | 'none';

export function tapTeardown(screen: ChargeView): TapTeardown {
  if (screen.view !== 'tapToPay') return 'none';
  switch (screen.phase) {
    case 'processing':
      return 'wait';
    case 'preparing':
    case 'creating':
    case 'waiting':
      return 'abandon';
    case 'blocked':
    case 'failed':
      return 'none';
  }
}
