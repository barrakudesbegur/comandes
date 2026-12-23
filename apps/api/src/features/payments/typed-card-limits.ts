import { type RefusedCard, typedCardAllowed, typedCardsPaused } from '@comandes/domain';

import { ApiProblem } from '../../http/problem.ts';
import type { RoomState } from '../../room/state.ts';
import { orderViews } from '../../room/views.ts';
import { type OrderDoc, orders } from '../orders/store.ts';
import { ms } from '../orders/util.ts';

/** The limits on refused typed cards (the domain's `TYPED_CARD_LIMITS`), over the room's own payments. */

/** The event's refused typed cards. A pay QR's order may have no customer: then it counts by itself. */
function refusedCards(room: RoomState): RefusedCard[] {
  return [...orders(room).values()].flatMap((doc) =>
    doc.payments.flatMap((payment) =>
      payment.refusedAt === undefined ? [] : [{ customerKey: doc.customerId ?? doc.id, atMs: ms(payment.refusedAt) }],
    ),
  );
}

export function tooManyRefused(): ApiProblem {
  return new ApiProblem('featureDisabled', { feature: 'cardForm' }, 'Too many refused cards: use Redsys’s page.');
}

/** After too many refused cards, only Redsys's page takes one. */
export function refuseTooMany(room: RoomState, doc: OrderDoc, nowMs: number): void {
  if (!typedCardAllowed(refusedCards(room), doc.customerId ?? doc.id, nowMs)) throw tooManyRefused();
}

/** Whether the whole event's cards are typed on Redsys's page for now: the form isn't offered, nor handed out. */
export function cardFormPaused(room: RoomState, nowMs: number): boolean {
  return typedCardsPaused(refusedCards(room), nowMs);
}
orderViews.cardFormPaused = cardFormPaused;
