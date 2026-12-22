import { api, isRetryable, newIdempotencyKey, type SavedCard, type SavedCardPayment } from './api/index.ts';
import { backoffDelay } from './api/sse.ts';
import { session } from './event.svelte.ts';
import { haptics } from './feedback.ts';
import { browserInfo, savedCardMessage, type SavedCardNext } from './saved-card.ts';
import { toast } from './toasts.svelte.ts';

/**
 * The card this phone's customer kept at the event (lib/saved-card.ts), as the API describes it: read whenever a page
 * offers it, again once a payment that asked to keep it is paid, and forgotten at once on «Oblida-la» (it comes back
 * if the API refuses). One per event and customer token, so another event's never shows.
 */
class SavedCards {
  #owner = $state<string>();
  #card = $state<SavedCard | null>();
  /** Bumped by every change made here: an answer to an older read can't bring back a card forgotten meanwhile. */
  #epoch = 0;

  /** The card kept here: `null` with none (or no customer yet), `undefined` until it's read. */
  card(eventId: string | undefined, token: string | undefined): SavedCard | null | undefined {
    if (eventId === undefined) return undefined;
    if (token === undefined) return null;
    return this.#owner === owner(eventId, token) ? this.#card : undefined;
  }

  /** Reads it again. A failure keeps what shows: the bank's page is always there. */
  async refresh(eventId: string, token: string | undefined): Promise<void> {
    if (token === undefined) return;
    const epoch = this.#epoch;
    try {
      const { card } = await api.savedCard(eventId, token);
      if (epoch !== this.#epoch) return;
      this.#set(eventId, token, card);
    } catch {
      // Kept as it was.
    }
  }

  /** The API says there's none any more (the bank refused it, or it's gone): it goes from the page. */
  drop(eventId: string, token: string): void {
    this.#epoch += 1;
    this.#set(eventId, token, null);
  }

  /** «Oblida-la»: gone at once, back with the error if the API refuses (the caller says so). */
  async forget(eventId: string, token: string): Promise<void> {
    const before = this.card(eventId, token);
    this.drop(eventId, token);
    const epoch = this.#epoch;
    try {
      await api.forgetSavedCard(eventId, token);
      // Reopening the panel during DELETE can start a read before the server has removed the card.
      if (epoch === this.#epoch) this.drop(eventId, token);
    } catch (error) {
      if (epoch === this.#epoch && before !== undefined) this.#set(eventId, token, before);
      throw error;
    }
  }

  /**
   * Pays what the order owes with it. One key for the tap: a brief drop asks again with the same key, so the card is
   * never charged twice.
   */
  async pay(eventId: string, orderId: string, token: string): Promise<SavedCardPayment> {
    const key = newIdempotencyKey();
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await api.paySavedCard(eventId, orderId, { browser: browserInfo() }, key, token);
      } catch (error) {
        if (!isRetryable(error) || attempt >= 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, backoffDelay(attempt)));
      }
    }
  }

  #set(eventId: string, token: string, card: SavedCard | null): void {
    this.#owner = owner(eventId, token);
    this.#card = card;
  }
}

const owner = (eventId: string, token: string) => `${eventId} ${token}`;

export const savedCards = new SavedCards();

/**
 * The kept card couldn't pay (lib/saved-card.ts › `savedCardRefusal`, or `refused`): said with a warning, and gone from
 * the page if it's gone. The caller offers the bank's page instead.
 */
export function keptCardFailed(
  next: Extract<SavedCardNext, { kind: 'refused' | 'gone' }>,
  eventId: string,
  token: string,
): void {
  haptics.warning();
  toast(savedCardMessage(next));
  if (next.kind === 'gone' || next.forgotten) savedCards.drop(eventId, token);
  // Kept cards switched off: the event says so now, so the page stops offering them.
  if (next.kind === 'gone' && next.off) void session.refresh();
}
