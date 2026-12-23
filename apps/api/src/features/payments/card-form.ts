import { z } from 'zod';

import { type CardForm, OrderId as OrderIdSchema, ReturnUrl } from '@comandes/contract';
import { type EventId, type RefusedCard, typedCardAllowed } from '@comandes/domain';

import { seal, unseal } from '../../auth/sealed.ts';
import type { Config } from '../../env.ts';
import { ApiProblem } from '../../http/problem.ts';
import { keptCardOf, RedsysResult } from '../../integrations/redsys/notification.ts';
import {
  forgetExpiredChecks,
  keepCheck,
  newRedsysOrder,
  REDSYS_ORDER_PATTERN,
} from '../../integrations/redsys/refs.ts';
import { alarmTasks } from '../../room/alarms.ts';
import { type CommandContext, defineCommand, type PrepareContext } from '../../room/framework.ts';
import { requireCustomer } from '../../room/handlers/customers.ts';
import type { RoomState } from '../../room/state.ts';
import { findOrder, type OrderDoc, orders, type PaymentDoc } from '../orders/store.ts';
import { ms } from '../orders/util.ts';
import {
  ChargeInput,
  type Charged,
  chargeOnce,
  onRedsysPage,
  prepareStart,
  recordStart,
  settleCharge,
} from './charge.ts';
import { isUnresolved } from './charging.ts';
import { KeptCard } from './kept-cards.ts';
import { customersOrder, extendPayLink, onlineAmount, payLinkOrder } from './online.ts';
import { attemptExpiry, orderPageUrl } from './page.ts';
import { type RedsysAttempt, requireRedsys } from './redsys.ts';

/**
 * A card typed on our own page (Redsys's inSite, ADR 0021): the page shows Redsys's frame, which hands it an operation id
 * for the card, and comandes pays with that over REST (`integrations/redsys/cards.ts` › `payWithForm`).
 *
 * The frame needs Redsys's order number before there's an order to pay (it shows in the cart), so `newCardForm` hands one
 * out, sealed with its event: only our own numbers come back, each good for one payment (`redsys_refs.redsys_order` is
 * UNIQUE).
 *
 * Paying is two commands (`charge.ts`): `payments.startCardForm` records the payment, and only then
 * `payments.chargeCardForm` asks Redsys.
 *
 * The customer's bank may want its check. Redsys's page would ask for the card again, so comandes runs it: its page
 * (`/v1/redsys/pay/{ref}`) posts the customer to their bank, the bank posts its answer to `/v1/redsys/check/{ref}`
 * (`integrations/redsys/check.ts`), and that ends the payment.
 */

const formPurpose = (eventId: EventId): string => `card-form:${eventId}`;

/** `POST /events/{eventId}/card-form`. Nothing is stored: the number is only taken when it pays. */
export async function newCardForm(config: Config, eventId: EventId): Promise<z.output<typeof CardForm>> {
  const { redsys } = config;
  if (redsys?.cardForm !== true) throw new ApiProblem('featureDisabled', { feature: 'cardForm' });
  const order = newRedsysOrder();
  return {
    frameUrl: redsys.hosts.cardForm,
    merchantCode: redsys.merchantCode,
    // As it's sent everywhere else, without leading zeros: the frame takes `1` for terminal 001.
    terminal: String(Number(redsys.terminal)),
    order,
    form: await seal(config.sessionPepper, formPurpose(eventId), order),
  };
}

async function orderOfForm(config: Config, eventId: EventId, form: string): Promise<string> {
  const order = await unseal(config.sessionPepper, formPurpose(eventId), form);
  if (order === undefined || !REDSYS_ORDER_PATTERN.test(order)) {
    throw new ApiProblem('validation', {
      issues: [{ path: ['body', 'form'], message: 'Not a card form of this event' }],
    });
  }
  return order;
}

/** The event's refused typed cards, for the limits. A pay QR's order may have no customer: then it counts by itself. */
function refusedCards(room: RoomState): RefusedCard[] {
  return [...orders(room).values()].flatMap((doc) =>
    doc.payments.flatMap((payment) =>
      payment.refusedAt === undefined ? [] : [{ customerKey: doc.customerId ?? doc.id, atMs: ms(payment.refusedAt) }],
    ),
  );
}

/** After too many refused cards (the domain's `TYPED_CARD_LIMITS`), only Redsys's page takes one. */
function refuseTooMany(room: RoomState, doc: OrderDoc, nowMs: number): void {
  if (!typedCardAllowed(refusedCards(room), doc.customerId ?? doc.id, nowMs)) {
    throw new ApiProblem('featureDisabled', { feature: 'cardForm' }, 'Too many refused cards: use Redsys’s page.');
  }
}

// Starting: the payment, before any money ---------------------------------------------------------------------------

interface StartInput {
  readonly form: string;
  readonly returnUrl: string;
  readonly saveCard: boolean;
}

async function prepare(ctx: PrepareContext, doc: OrderDoc, input: StartInput): Promise<RedsysAttempt> {
  const amountCents = onlineAmount(ctx.room, doc, 'payment.cardForm');
  const gateway = await requireRedsys(ctx);
  if (ctx.config.redsys?.cardForm !== true) throw new ApiProblem('featureDisabled', { feature: 'cardForm' });
  refuseTooMany(ctx.room, doc, Date.parse(ctx.now));
  return prepareStart(ctx, gateway, doc, {
    amountCents,
    returnUrl: input.returnUrl,
    redsysOrder: await orderOfForm(ctx.config, ctx.room.eventId, input.form),
    ...(input.saveCard && ctx.config.redsys.savedCards ? { card: { kind: 'save' } } : {}),
  });
}

function record(ctx: CommandContext<RedsysAttempt>, doc: OrderDoc, viaPayLink: boolean) {
  refuseTooMany(ctx.room, doc, ctx.nowMs);
  return recordStart(ctx, doc, { action: 'payment.cardForm', viaPayLink, typedCard: true });
}

export const startCardForm = defineCommand({
  input: z.object({
    orderId: OrderIdSchema,
    form: z.string(),
    saveCard: z.boolean(),
    /** Already checked against the caller's app's origins by the Worker. */
    returnUrl: ReturnUrl.exactOptional(),
  }),
  access: { callers: ['customer'] },
  idempotent: true,
  prepare(ctx, input) {
    if (ctx.caller.kind !== 'customer') throw new ApiProblem('unauthorized');
    const doc = customersOrder(ctx.room, ctx.caller.tokenHash, input.orderId);
    const returnUrl = input.returnUrl ?? orderPageUrl(ctx.config.publicOrigin, ctx.room.event.slug, doc.id);
    return prepare(ctx, doc, { form: input.form, saveCard: input.saveCard, returnUrl });
  },
  run(ctx, input) {
    const customer = requireCustomer(ctx);
    const doc = findOrder(ctx.room, input.orderId);
    if (doc?.customerId !== customer.id) throw new ApiProblem('notFound');
    return record(ctx, doc, false);
  },
});

/** The same for a member's pay QR: back to the pay page, and the card is never kept. */
export const payLinkStartCardForm = defineCommand({
  input: z.object({
    form: z.string(),
    /** The pay page of this pay token, made by the Worker (it alone has the token). */
    returnUrl: z.url({ protocol: /^https?$/u }).max(2000),
  }),
  access: { callers: ['pay'] },
  idempotent: true,
  prepare(ctx, input) {
    if (ctx.caller.kind !== 'pay') throw new ApiProblem('unauthorized');
    const { doc } = payLinkOrder(ctx.room, ctx.caller.tokenHash, Date.parse(ctx.now));
    return prepare(ctx, doc, { ...input, saveCard: false });
  },
  run(ctx) {
    if (ctx.caller.kind !== 'pay') throw new ApiProblem('unauthorized');
    const { doc } = payLinkOrder(ctx.room, ctx.caller.tokenHash, ctx.nowMs);
    const started = record(ctx, doc, true);
    // The customer may come back from their bank's screen after the token's time.
    extendPayLink(ctx, ctx.caller.tokenHash, attemptExpiry(doc, ctx.nowMs));
    return started;
  },
});

// Charging ----------------------------------------------------------------------------------------------------------

/** The card Redsys kept, from its answer to a payment that asked for it. */
export function keptCardIn(fields: Readonly<Record<string, string>>): KeptCard | undefined {
  const parsed = RedsysResult.safeParse(fields);
  return parsed.success ? KeptCard.safeParse(keptCardOf(parsed.data)).data : undefined;
}

export const chargeCardForm = defineCommand({
  input: ChargeInput.extend({ operationId: z.string().max(64) }),
  access: { callers: ['customer', 'pay'] },
  idempotent: true,
  prepare: (ctx, input) =>
    chargeOnce(ctx, input, async (charge): Promise<Charged> => {
      const { found, gateway, base } = charge;
      const saveCard = found.card?.kind === 'save';
      const result = await gateway.formPayment({
        ...base,
        operationId: input.operationId,
        saveCard,
        notificationUrl: `${ctx.config.publicOrigin}/v1/redsys/check/${found.ref}`,
      });
      switch (result.kind) {
        case 'paid': {
          const { amountCents, authCode } = result;
          // Only a payment that asked to keep the card keeps it. Redsys's notification says it too.
          const card = saveCard ? keptCardIn(result.fields) : undefined;
          return {
            kind: 'paid',
            amountCents,
            ...(authCode === undefined ? {} : { authCode }),
            ...(card === undefined ? {} : { card }),
          };
        }
        case 'check':
          try {
            const check = { ...result.check, operationId: input.operationId };
            await keepCheck(ctx.env.DB, ctx.config.sessionPepper, found.ref, check);
            return { kind: 'check' };
          } catch (error) {
            // Nothing is charged until the check ends it, and it can't without this.
            console.error('Couldn’t keep a bank’s check', { ref: found.ref, error });
            return { kind: 'failed' };
          }
        case 'bankPage':
          console.info('A typed card has to go to Redsys’s page', { why: result.why });
          return onRedsysPage(ctx, charge, found.card);
        case 'refused':
          console.warn('Redsys refused a typed card', { code: result.code });
          return result;
      }
    }),
  run(ctx, input) {
    if (ctx.caller.kind === 'customer') requireCustomer(ctx);
    return settleCharge(ctx, input, ctx.prepared);
  },
});

// Checks nobody came back from ---------------------------------------------------------------------------------------

/** The payments whose bank's check is over by now, or will be: until their try expires. */
function checks(room: RoomState): { readonly doc: OrderDoc; readonly payment: PaymentDoc; readonly until: number }[] {
  return [...orders(room).values()].flatMap((doc) =>
    doc.payments.flatMap((payment) =>
      payment.checking === true && payment.expiresAt !== undefined && !isUnresolved(payment)
        ? [{ doc, payment, until: ms(payment.expiresAt) }]
        : [],
    ),
  );
}

alarmTasks.cardChecks = {
  name: 'cardChecks',
  nextAt(host) {
    const times = checks(host.room).map((check) => check.until);
    return times.length === 0 ? undefined : Math.min(...times);
  },
  async run(host, nowMs) {
    // What the checks kept in D1, any event's: one that fails here goes with the next.
    await forgetExpiredChecks(host.env.DB, new Date(nowMs).toISOString()).catch((error: unknown) => {
      console.warn('Couldn’t clear the checks of expired card payments', { error });
    });
    for (const { doc, payment, until } of checks(host.room)) {
      if (until <= nowMs) await host.system('payments.checkExpired', { orderId: doc.id, paymentId: payment.id });
    }
  },
};
