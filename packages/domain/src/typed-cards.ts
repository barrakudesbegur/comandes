/**
 * How many refused cards typed on our own page (ADR 0021) are too many. A form that says yes or no at once is what
 * someone with a list of stolen numbers looks for, so past these bounds only the bank's page takes a card. That page has
 * its own defences, and an honest customer still pays there.
 */
export const TYPED_CARD_LIMITS = {
  /** One customer, whatever the order: cancelling and ordering again doesn't start over. */
  perCustomer: { count: 5, windowMs: 60 * 60_000 },
  /**
   * The whole event, for whoever makes a new customer each time. Never by address: everyone at the venue shares one. A
   * busy night has a few refusals in ten minutes, far from this.
   */
  perEvent: { count: 40, windowMs: 10 * 60_000, pauseMs: 10 * 60_000 },
} as const;

/** A typed card the bank refused. */
export interface RefusedCard {
  /** Whose order it was: the customer's id, or the order's for one without a customer (a member's, paid by QR). */
  readonly customerKey: string;
  readonly atMs: number;
}

/** Whether `customerKey` may pay with another card typed here, given the event's refusals (any order). */
export function typedCardAllowed(refused: readonly RefusedCard[], customerKey: string, nowMs: number): boolean {
  const { perCustomer } = TYPED_CARD_LIMITS;
  const theirs = refused.filter((card) => card.customerKey === customerKey && nowMs - card.atMs < perCustomer.windowMs);
  return theirs.length < perCustomer.count && !typedCardsPaused(refused, nowMs);
}

/** Whether nobody at the event may type a card here for now: paused from the refusal that made too many. */
export function typedCardsPaused(refused: readonly RefusedCard[], nowMs: number): boolean {
  const { perEvent } = TYPED_CARD_LIMITS;
  const times = refused
    .map((card) => card.atMs)
    .filter((at) => nowMs - at < perEvent.windowMs + perEvent.pauseMs)
    .sort((a, b) => a - b);
  return times.some((at, index) => {
    const first = times[index - perEvent.count + 1];
    return first !== undefined && at - first < perEvent.windowMs && nowMs - at < perEvent.pauseMs;
  });
}
