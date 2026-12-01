import { z } from 'zod';

import {
  MemberId as MemberIdSchema,
  OrderId as OrderIdSchema,
  PaymentId as PaymentIdSchema,
  PositiveCents,
  Timestamp,
} from '@comandes/contract';
import { cents, type OrderId, type PaymentId, STRIPE_MINIMUM_CENTS } from '@comandes/domain';

import { ApiProblem, toApiProblem } from '../../http/problem.ts';
import { type AlarmHost, alarmTasks } from '../../room/alarms.ts';
import { type CommandContext, defineCommand } from '../../room/framework.ts';
import { docColumn } from '../../room/sql.ts';
import type { RoomState } from '../../room/state.ts';
import { findOrder } from '../orders/store.ts';
import { opt } from '../orders/util.ts';
import { paymentsGateway } from './gateway.ts';
import { OUTBOX_RETRY_DELAYS_MS } from './outbox-delays.ts';
import { recordUnmatched } from './unmatched.ts';

/**
 * Tap to Pay card intents prepared before the press (Apple's review guide, 5.6: Tap to Pay's screen within a second).
 * While the charge sheet shows the methods, the member app prepares a `card_present` PaymentIntent for the amount
 * (`payments.prepareCardIntent`) and the Terminal SDK retrieves it. The press then attaches it to its payment
 * (`payments.create` with `paymentIntentId`) while the SDK already shows Apple's screen: nothing waits for us.
 *
 * Each one is a row (`card_intents`), by its PaymentIntent id:
 * - `prepared`: made, for this member and amount, for no order yet. Not attached within 15 minutes, it's cancelled.
 * - `attached`: a payment uses it. Its metadata at Stripe is then set like any other intent's (the alarm, `stripe`).
 * - `cancelled`: the member closed the sheet, picked another method or changed the amount, or it expired. Cancelled at
 *   Stripe by the alarm.
 * - `unmatched`: a customer paid it but it never reached a payment (an attach that failed): kept as an unmatched
 *   card payment for a manager to attach, so no money is ever lost.
 *
 * Stripe's webhook can beat the attach (the customer taps before it lands): what it says is kept on the row
 * (`early`), and the attach applies it, so a payment can be created already succeeded.
 */

export const CARD_INTENT_TTL_MS = 15 * 60_000;

const EarlyOutcome = z.object({
  status: z.enum(['succeeded', 'failed', 'canceled']),
  amountCents: z.int().min(0),
  failureReason: z.string().max(500).exactOptional(),
});

export const CardIntentDoc = z.object({
  /** The PaymentIntent id, `pi_…`. */
  id: z.string().min(1),
  memberId: MemberIdSchema,
  amountCents: PositiveCents,
  clientSecret: z.string().min(1),
  createdAt: Timestamp,
  createdAtMs: z.int(),
  status: z.enum(['prepared', 'attached', 'cancelled', 'unmatched']),
  orderId: OrderIdSchema.exactOptional(),
  paymentId: PaymentIdSchema.exactOptional(),
  /** What Stripe said while it was still prepared (the webhook beat the attach). */
  early: EarlyOutcome.exactOptional(),
  /** Work left at Stripe: cancel the intent, or set the attached one's metadata. */
  stripe: z.enum(['cancel', 'attach']).exactOptional(),
  /** Failed attempts at that work, and when to try again (ms). */
  attempts: z.int().min(0).exactOptional(),
  retryAt: z.int().exactOptional(),
});
export type CardIntentDoc = z.output<typeof CardIntentDoc>;

const CardIntentRow = z.object({ doc: docColumn(CardIntentDoc) });

function cardIntents(room: RoomState): Map<string, CardIntentDoc> {
  return room.memo('cardIntents', () => {
    const rows = room.sql.all(CardIntentRow, 'SELECT doc FROM card_intents');
    return new Map(rows.map((row) => [row.doc.id, row.doc]));
  });
}

function putCardIntent(room: RoomState, doc: CardIntentDoc): void {
  room.sql.exec(
    'INSERT INTO card_intents (id, doc) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc',
    doc.id,
    JSON.stringify(doc),
  );
  cardIntents(room).set(doc.id, doc);
}

/** Without the outbox's bookkeeping, for the next piece of work. */
function settled(doc: CardIntentDoc): CardIntentDoc {
  const { stripe: _stripe, attempts: _attempts, retryAt: _retryAt, ...rest } = doc;
  return rest;
}

const UNMATCHED_NOTE = 'Tap to Pay de Comandes, sense comanda';

/** A customer paid it, and it isn't attached: an unmatched card payment, never lost money. */
function toUnmatched(ctx: CommandContext<unknown>, doc: CardIntentDoc, amountCents: number): void {
  recordUnmatched(ctx, {
    paymentIntentId: doc.id,
    amountCents: cents(amountCents),
    takenAt: ctx.now,
    note: UNMATCHED_NOTE,
  });
  putCardIntent(ctx.room, { ...settled(doc), status: 'unmatched' });
}

/** Drops a prepared intent: cancelled (at Stripe by the alarm), or unmatched if a customer already paid it. */
function drop(ctx: CommandContext<unknown>, doc: CardIntentDoc): void {
  if (doc.early?.status === 'succeeded') {
    toUnmatched(ctx, doc, doc.early.amountCents);
    return;
  }
  putCardIntent(ctx.room, {
    ...settled(doc),
    status: 'cancelled',
    ...(doc.early?.status === 'canceled' ? {} : { stripe: 'cancel' as const }),
  });
}

function memberOf(ctx: CommandContext<unknown>) {
  if (ctx.actor.kind !== 'member') throw new ApiProblem('forbidden');
  return ctx.actor;
}

// Commands -------------------------------------------------------------------------------------------------------------

export const prepareCardIntent = defineCommand({
  input: z.object({ amountCents: PositiveCents }),
  access: { callers: ['member'], action: 'payment.take' },
  idempotent: true,
  async prepare(ctx, input) {
    if (input.amountCents < STRIPE_MINIMUM_CENTS) {
      throw new ApiProblem('amountTooLow', { minimumCents: STRIPE_MINIMUM_CENTS });
    }
    const gateway = paymentsGateway(ctx.env, ctx.config);
    if (gateway === undefined) throw new ApiProblem('featureDisabled', { feature: 'tapToPay' });
    // A replay with the same Idempotency-Key gets the first answer before `prepare` runs, so a fresh key is right.
    const intent = await gateway.createPreparedIntent({
      eventId: ctx.room.eventId,
      amountCents: input.amountCents,
      description: `${ctx.room.event.name} · Tap to Pay`,
      idempotencyKey: `prepare:${crypto.randomUUID()}`,
    });
    return { id: intent.id, clientSecret: intent.clientSecret };
  },
  run(ctx, input) {
    const member = memberOf(ctx);
    const doc: CardIntentDoc = {
      id: ctx.prepared.id,
      memberId: member.memberId,
      amountCents: input.amountCents,
      clientSecret: ctx.prepared.clientSecret,
      createdAt: ctx.now,
      createdAtMs: ctx.nowMs,
      status: 'prepared',
    };
    putCardIntent(ctx.room, doc);
    return {
      paymentIntentId: doc.id,
      clientSecret: doc.clientSecret,
      amountCents: doc.amountCents,
      expiresAt: new Date(ctx.nowMs + CARD_INTENT_TTL_MS).toISOString(),
    };
  },
});

export const cancelCardIntent = defineCommand({
  input: z.object({ paymentIntentId: z.string().min(1) }),
  access: { callers: ['member'], action: 'payment.take' },
  run(ctx, input) {
    const member = memberOf(ctx);
    const doc = cardIntents(ctx.room).get(input.paymentIntentId);
    if (doc?.memberId !== member.memberId) throw new ApiProblem('notFound');
    if (doc.status !== 'prepared') return { cancelled: doc.status === 'cancelled' };
    drop(ctx, doc);
    return { cancelled: true };
  },
});

/** The alarm's work on card intents, written back as the system. */
export const cardIntentOutbox = defineCommand({
  input: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('expire'), paymentIntentId: z.string().min(1) }),
    z.object({
      kind: z.literal('cancelled'),
      paymentIntentId: z.string().min(1),
      outcome: z.enum(['canceled', 'alreadySucceeded', 'gone']),
    }),
    z.object({ kind: z.literal('attached'), paymentIntentId: z.string().min(1) }),
    z.object({ kind: z.literal('retry'), paymentIntentId: z.string().min(1), error: z.string() }),
  ]),
  access: { callers: [] },
  run(ctx, input) {
    const doc = cardIntents(ctx.room).get(input.paymentIntentId);
    if (doc === undefined) return { changed: false };
    switch (input.kind) {
      case 'expire':
        if (doc.status !== 'prepared') return { changed: false };
        drop(ctx, doc);
        return { changed: true };
      case 'cancelled':
        if (doc.status !== 'cancelled' || doc.stripe !== 'cancel') return { changed: false };
        // The customer paid it before the cancel reached Stripe: the money is kept, for a manager to attach.
        if (input.outcome === 'alreadySucceeded') toUnmatched(ctx, doc, doc.amountCents);
        else putCardIntent(ctx.room, settled(doc));
        return { changed: true };
      case 'attached':
        if (doc.stripe !== 'attach') return { changed: false };
        putCardIntent(ctx.room, settled(doc));
        return { changed: true };
      case 'retry': {
        if (doc.stripe === undefined) return { changed: false };
        const attempts = (doc.attempts ?? 0) + 1;
        const delay = OUTBOX_RETRY_DELAYS_MS[attempts - 1];
        // Given up: a cancel that never landed leaves an intent nobody can pay (no app holds it any more), and
        // metadata that never landed only makes Stripe's dashboard less telling.
        if (delay === undefined) {
          console.error('A card intent’s Stripe work was given up', { paymentIntentId: doc.id, error: input.error });
          putCardIntent(ctx.room, settled(doc));
        } else {
          putCardIntent(ctx.room, { ...doc, attempts, retryAt: ctx.nowMs + delay });
        }
        return { changed: true };
      }
    }
  },
});

// For payments.create and the webhook ----------------------------------------------------------------------------------

/**
 * The press: this member's prepared intent, for exactly this amount, now this payment's. Answers what Stripe said
 * meanwhile (`early`), which the payment starts from. Refuses another member's (`notFound`), and one that's no
 * longer prepared or is for another amount (`conflict`: the app prepares another).
 */
export function attachCardIntent(
  ctx: CommandContext<unknown>,
  attach: {
    readonly paymentIntentId: string;
    readonly amountCents: number;
    readonly orderId: OrderId;
    readonly paymentId: PaymentId;
  },
): CardIntentDoc {
  const member = memberOf(ctx);
  const doc = cardIntents(ctx.room).get(attach.paymentIntentId);
  if (doc?.memberId !== member.memberId) throw new ApiProblem('notFound');
  if (doc.status !== 'prepared' || doc.early?.status === 'canceled') {
    throw new ApiProblem('conflict', {}, `Card intent ${doc.id} is ${doc.status}: prepare another.`);
  }
  if (doc.amountCents !== attach.amountCents) {
    throw new ApiProblem(
      'conflict',
      {},
      `Card intent ${doc.id} is for ${String(doc.amountCents)}, not ${String(attach.amountCents)}: prepare another.`,
    );
  }
  putCardIntent(ctx.room, {
    ...settled(doc),
    status: 'attached',
    orderId: attach.orderId,
    paymentId: attach.paymentId,
    stripe: 'attach',
  });
  return doc;
}

/**
 * `payments.stripeIntentUpdated` for an intent no payment holds yet: one of the card intents prepared here. While
 * it's prepared, what Stripe said waits for the attach; once dropped, a payment that still went through becomes an
 * unmatched card payment. Undefined when it isn't one of them.
 */
export function cardIntentUpdated(
  ctx: CommandContext<unknown>,
  update: {
    readonly paymentIntentId: string;
    readonly status: string;
    readonly amountCents: number;
    readonly failureReason?: string | undefined;
  },
): { readonly changed: boolean } | undefined {
  const doc = cardIntents(ctx.room).get(update.paymentIntentId);
  if (doc === undefined || doc.status === 'attached') return undefined;
  const status =
    update.status === 'succeeded'
      ? 'succeeded'
      : update.status === 'canceled'
        ? 'canceled'
        : update.status === 'failed' ||
            (update.status === 'requires_payment_method' && update.failureReason !== undefined)
          ? 'failed'
          : undefined;
  if (status === undefined || doc.status === 'unmatched') return { changed: false };
  if (doc.status === 'cancelled') {
    if (status === 'succeeded') {
      toUnmatched(ctx, doc, update.amountCents);
      return { changed: true };
    }
    if (status === 'canceled' && doc.stripe === 'cancel') {
      putCardIntent(ctx.room, settled(doc));
      return { changed: true };
    }
    return { changed: false };
  }
  // Prepared: kept for the attach. A success is never overwritten by a later, out-of-order event.
  if (doc.early?.status === 'succeeded') return { changed: false };
  putCardIntent(ctx.room, {
    ...doc,
    early: {
      status,
      amountCents: update.amountCents,
      ...opt('failureReason', status === 'failed' ? update.failureReason : undefined),
    },
  });
  return { changed: true };
}

// The alarm ------------------------------------------------------------------------------------------------------------

interface CardJob {
  readonly doc: CardIntentDoc;
  readonly kind: 'expire' | 'cancel' | 'attach';
  readonly dueAt: number;
}

function cardJobs(room: RoomState, nowMs: number): CardJob[] {
  const found: CardJob[] = [];
  for (const doc of cardIntents(room).values()) {
    if (doc.status === 'prepared') found.push({ doc, kind: 'expire', dueAt: doc.createdAtMs + CARD_INTENT_TTL_MS });
    else if (doc.stripe !== undefined) found.push({ doc, kind: doc.stripe, dueAt: doc.retryAt ?? nowMs });
  }
  return found;
}

/** When each job was last tried, in memory, so a failure to record an outcome never spins the alarm. */
const lastTried = new WeakMap<RoomState, Map<string, number>>();
const MIN_RETRY_MS = 5_000;

function dueAt(room: RoomState, job: CardJob): number {
  const tried = lastTried.get(room)?.get(`${job.doc.id}:${job.kind}`);
  return tried === undefined ? job.dueAt : Math.max(job.dueAt, tried + MIN_RETRY_MS);
}

async function runCardJob(host: AlarmHost, job: CardJob): Promise<void> {
  const { doc } = job;
  if (job.kind === 'expire') {
    await host.system('payments.cardIntentOutbox', { kind: 'expire', paymentIntentId: doc.id });
    return;
  }
  const gateway = paymentsGateway(host.env, host.config);
  if (gateway === undefined) {
    await host.system('payments.cardIntentOutbox', { kind: 'retry', paymentIntentId: doc.id, error: 'Stripe is off' });
    return;
  }
  try {
    if (job.kind === 'cancel') {
      const outcome = await gateway.cancelIntent(doc.id, `${doc.id}:cancel`);
      await host.system('payments.cardIntentOutbox', { kind: 'cancelled', paymentIntentId: doc.id, outcome });
      return;
    }
    const order = doc.orderId === undefined ? undefined : findOrder(host.room, doc.orderId);
    if (order === undefined || doc.paymentId === undefined) {
      await host.system('payments.cardIntentOutbox', { kind: 'attached', paymentIntentId: doc.id });
      return;
    }
    await gateway.attachIntent({
      paymentIntentId: doc.id,
      eventId: host.room.eventId,
      orderId: order.id,
      paymentId: doc.paymentId,
      ...opt('orderNumber', order.number),
      description: `${host.room.event.name} · comanda${order.number === undefined ? '' : ` ${String(order.number)}`}`,
      idempotencyKey: `${doc.id}:attach`,
    });
    await host.system('payments.cardIntentOutbox', { kind: 'attached', paymentIntentId: doc.id });
  } catch (error) {
    const message = toApiProblem(error)?.message ?? (error instanceof Error ? error.message : 'Stripe call failed');
    await host.system('payments.cardIntentOutbox', { kind: 'retry', paymentIntentId: doc.id, error: message });
  }
}

alarmTasks.cardIntents = {
  name: 'cardIntents',
  nextAt(host, nowMs) {
    let next: number | undefined;
    for (const job of cardJobs(host.room, nowMs)) {
      const at = dueAt(host.room, job);
      if (next === undefined || at < next) next = at;
    }
    return next;
  },
  async run(host, nowMs) {
    let tried = lastTried.get(host.room);
    if (tried === undefined) {
      tried = new Map();
      lastTried.set(host.room, tried);
    }
    for (const job of cardJobs(host.room, nowMs)) {
      if (dueAt(host.room, job) > nowMs) continue;
      tried.set(`${job.doc.id}:${job.kind}`, nowMs);
      await runCardJob(host, job);
    }
  },
};
