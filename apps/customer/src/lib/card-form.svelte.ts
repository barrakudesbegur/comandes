import { api, ApiProblem, type CardFormPayment } from './api/index.ts';
import { orderStands } from './charging.svelte.ts';
import { sendCharge, type Unresolved } from './charging.ts';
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

type Answer = CardFormPayment | Unresolved;

export function payOrderWithCard(
  eventId: string,
  orderId: string,
  card: TypedCard,
  saveCard: boolean,
  token: string,
): Promise<Answer> {
  const body = { ...card, browser: browserInfo(), ...(saveCard ? { saveCard: true } : {}) };
  return sendCharge(
    (key) => api.payCardForm(eventId, orderId, body, key, token),
    () => orderStands(eventId, orderId, token),
  );
}

export function payLinkWithCard(eventId: string, payToken: string, card: TypedCard): Promise<Answer> {
  const body = { ...card, browser: browserInfo() };
  return sendCharge(
    (key) => api.payLinkCardForm(eventId, payToken, body, key),
    async () => {
      const link = await api.payLink(eventId, payToken);
      return link.confirming === true || link.balanceCents === 0;
    },
  );
}

/**
 * A refusal the card form answers for itself:
 * - `again`: this form can't pay any more (it was used), so a new one, and the card again;
 * - `changed`: what the order owes changed meanwhile, so nothing was charged: look at it again, and a new one;
 * - `off`: cards aren't typed here any more, so the bank's page takes them.
 */
export function formRefusal(error: unknown): 'again' | 'changed' | 'off' | undefined {
  if (!(error instanceof ApiProblem)) return undefined;
  switch (error.code) {
    case 'validation':
      return 'again';
    case 'amountChanged':
      return 'changed';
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
