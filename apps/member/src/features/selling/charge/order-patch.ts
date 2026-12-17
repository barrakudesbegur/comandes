import {
  cents,
  maxCents,
  paymentStateOf,
  sumCents,
  ZERO_CENTS,
  type Cents,
  type CollaboratorId,
  type GiveAwayReason,
  type MemberId,
} from '@comandes/domain';

import type { Order } from '@/api/types';
import { releasedOncePaid } from '@/features/orders/model';

/**
 * The optimistic side of a payment or a give-away (CLAUDE.md › Optimistic updates): the order as it'll be once the
 * server agrees, so the charge sheet, the order's detail and the lists show it at once. Pure, unit tested. The
 * server's answer (and the socket's `order.upserted`) replaces it; a failure restores the snapshot.
 */

type Payment = Order['payments'][number];

/** The money after `amountCents` more is paid. An order on hold that owes nothing now goes to its stations (ADR 0018). */
function withPaid(order: Order, paidCents: Cents): Order {
  const { dueCents } = order.money;
  return releasedOncePaid(
    {
      ...order,
      paymentState: paymentStateOf(dueCents, paidCents),
      money: { ...order.money, paidCents, balanceCents: maxCents(ZERO_CENTS, cents(dueCents - paidCents)) },
    },
    new Date().toISOString(),
  );
}

/** A payment that succeeded at once (cash, the datàfon): it counts as paid. */
export function applyPayment(order: Order, amountCents: Cents, payment?: Payment): Order {
  if (payment !== undefined && order.payments.some((candidate) => candidate.id === payment.id)) return order;
  const paid = withPaid(order, cents(order.money.paidCents + amountCents));
  return payment === undefined ? paid : { ...paid, payments: [...order.payments, payment] };
}

/** A card payment in progress: it counts as pending, not paid. */
export function applyPendingPayment(order: Order, payment: Payment): Order {
  if (order.payments.some((candidate) => candidate.id === payment.id)) return order;
  return {
    ...order,
    payments: [...order.payments, payment],
    money: { ...order.money, pendingCents: cents(order.money.pendingCents + payment.amountCents) },
  };
}

/** The lines a give-away would cover: still on the order, not given away already. */
export function giveAwayLines(order: Pick<Order, 'lines'>): Order['lines'] {
  return order.lines.filter((line) => line.removed === undefined && line.giveAway === undefined);
}

/** «Invitació» on the whole order: every line that still costs something is given away. */
export function applyGiveAway(
  order: Order,
  giveAway: {
    readonly reason: GiveAwayReason;
    readonly note?: string;
    readonly collaboratorId?: CollaboratorId;
    readonly collaboratorName?: string;
    readonly recipientMemberId?: MemberId;
    readonly memberId: MemberId;
    readonly at: string;
  },
): Order {
  const lines = giveAwayLines(order);
  if (lines.length === 0) return order;
  const ids = new Set(lines.map((line) => line.id));
  const mark = {
    reason: giveAway.reason,
    memberId: giveAway.memberId,
    at: giveAway.at,
    ...(giveAway.note === undefined || giveAway.note.trim() === '' ? {} : { note: giveAway.note.trim() }),
    ...(giveAway.collaboratorId === undefined ? {} : { collaboratorId: giveAway.collaboratorId }),
    ...(giveAway.collaboratorName === undefined ? {} : { collaboratorName: giveAway.collaboratorName }),
    ...(giveAway.recipientMemberId === undefined ? {} : { recipientMemberId: giveAway.recipientMemberId }),
  };
  const amount = sumCents(lines.map((line) => line.totalCents));
  const dueCents = maxCents(ZERO_CENTS, cents(order.money.dueCents - amount));
  const { paidCents } = order.money;
  const given: Order = {
    ...order,
    lines: order.lines.map((line) => (ids.has(line.id) ? { ...line, giveAway: mark } : line)),
    paymentState: paymentStateOf(dueCents, paidCents),
    money: {
      ...order.money,
      giveAwayCents: cents(order.money.giveAwayCents + amount),
      dueCents,
      balanceCents: maxCents(ZERO_CENTS, cents(dueCents - paidCents)),
      vat: dueCents === 0 ? [] : order.money.vat,
    },
  };
  return releasedOncePaid(given, giveAway.at);
}
