import {
  api,
  ApiProblem,
  type CardFormPayment,
  isRetryable,
  newIdempotencyKey,
  type PayLinkCardFormInput,
} from './api/index.ts';
import { backoffDelay } from './api/sse.ts';
import { browserInfo } from './saved-card.ts';

/** What CardForm.svelte gives its page to call. */
export interface CardFormRef {
  /** The card typed, to pay with once. `undefined`: the box says what's wrong. `bank`: the bank's page takes the card. */
  readonly typed: () => Promise<TypedCard | 'bank' | undefined>;
  /** Another form, after one that paid nothing: the card has to be typed again. */
  readonly renew: (why?: string) => void;
  /** The frame can't take cards here any more. */
  readonly fail: () => void;
}

/** A card typed in the form, ready to pay once: the form it was typed in, and Redsys's id for it. */
export interface TypedCard {
  readonly form: string;
  readonly operationId: string;
}

/**
 * Pays with it. One key for the tap: a brief drop asks again with the same key, so the card is never charged twice. The
 * API may take a moment to answer the first one (`idempotencyKeyInUse`): that's waited for too.
 */
async function pay(send: (body: PayLinkCardFormInput, key: string) => Promise<CardFormPayment>, card: TypedCard) {
  const key = newIdempotencyKey();
  const body = { ...card, browser: browserInfo() };
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await send(body, key);
    } catch (error) {
      if (formRefusal(error) !== undefined || !isRetryable(error) || attempt >= 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, backoffDelay(attempt)));
    }
  }
}

export function payOrderWithCard(
  eventId: string,
  orderId: string,
  card: TypedCard,
  saveCard: boolean,
  token: string,
): Promise<CardFormPayment> {
  return pay(
    (body, key) => api.payCardForm(eventId, orderId, { ...body, ...(saveCard ? { saveCard: true } : {}) }, key, token),
    card,
  );
}

export function payLinkWithCard(eventId: string, payToken: string, card: TypedCard): Promise<CardFormPayment> {
  return pay((body, key) => api.payLinkCardForm(eventId, payToken, body, key), card);
}

/**
 * A refusal the card form answers for itself:
 * - `again`: this form can't pay any more (it was used), so a new one, and the card again;
 * - `wait`: the order is being paid with a card right now (another tab, or a tap whose answer was lost);
 * - `off`: cards aren't typed here any more, so the bank's page takes them.
 */
export function formRefusal(error: unknown): 'again' | 'wait' | 'off' | undefined {
  if (!(error instanceof ApiProblem)) return undefined;
  switch (error.code) {
    case 'validation':
      return 'again';
    case 'conflict':
      return 'wait';
    case 'featureDisabled':
      return 'off';
    default:
      return undefined;
  }
}

/** The frame was refused here on this visit: the next pages go straight to the bank's, without trying it again. */
class FrameHere {
  refused = $state(false);
}
export const frameHere = new FrameHere();
