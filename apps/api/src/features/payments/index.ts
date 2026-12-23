import type { AnyCommand, AnyQuery } from '../../room/framework.ts';
import * as bizum from './bizum.ts';
import * as cardForm from './card-form.ts';
import * as cardIntents from './card-intents.ts';
import * as charge from './charge.ts';
import * as commands from './commands.ts';
import * as online from './online.ts';
import { outboxResult } from './outbox.ts';
import * as paycomet from './paycomet.ts';
import * as redsys from './redsys.ts';
import * as savedCards from './saved-cards.ts';
import * as stripe from './stripe.ts';

/**
 * W2a's payment commands and queries, by room name. Registered in src/features/index.ts. W3's Stripe webhook calls
 * `payments.stripeIntentUpdated`, `payments.stripeRefundUpdated` and `payments.terminalAppPayment` as the system;
 * PAYCOMET's notification, return and polling call `payments.paycometUpdated` (ADR 0015), and Redsys's call
 * `payments.redsysUpdated` (ADR 0017).
 */
export const PAYMENT_COMMANDS = {
  'payments.create': commands.create,
  'payments.cancel': commands.cancel,
  'payments.refund': commands.refund,
  'payments.createOnline': online.createOnline,
  'payments.createPayLink': online.createPayLink,
  'payments.payPayLink': online.payPayLink,
  'payments.createRedirect': online.createRedirect,
  'payments.payLinkRedirect': online.payLinkRedirect,
  'payments.requestBizum': bizum.requestBizum,
  'payments.payLinkBizum': bizum.payLinkBizum,
  'payments.startSavedCard': savedCards.startSavedCard,
  'payments.chargeSavedCard': savedCards.chargeSavedCard,
  'payments.forgetSavedCard': savedCards.forgetSavedCard,
  'payments.startCardForm': cardForm.startCardForm,
  'payments.payLinkStartCardForm': cardForm.payLinkStartCardForm,
  'payments.chargeCardForm': cardForm.chargeCardForm,
  'payments.releaseCharge': charge.releaseCharge,
  'payments.checkAnswered': charge.checkAnswered,
  'payments.checkExpired': charge.checkExpired,
  'payments.paycometUpdated': paycomet.paycometUpdated,
  'payments.redsysUpdated': redsys.redsysUpdated,
  'payments.stripeIntentUpdated': stripe.stripeIntentUpdated,
  'payments.stripeRefundUpdated': stripe.stripeRefundUpdated,
  'payments.terminalAppPayment': stripe.terminalAppPayment,
  'payments.attachUnmatched': stripe.attachUnmatched,
  'payments.outboxResult': outboxResult,
  'payments.prepareCardIntent': cardIntents.prepareCardIntent,
  'payments.cancelCardIntent': cardIntents.cancelCardIntent,
  'payments.cardIntentOutbox': cardIntents.cardIntentOutbox,
} satisfies Record<string, AnyCommand>;

export const PAYMENT_QUERIES = {
  'payments.getPayLink': online.getPayLink,
  'payments.redsysTryCurrent': redsys.redsysTryCurrent,
  'payments.redsysTryState': redsys.redsysTryState,
  'payments.cardFormOpen': cardForm.cardFormOpen,
  'payments.savedCard': savedCards.getSavedCard,
  'payments.listUnmatched': stripe.listUnmatched,
} satisfies Record<string, AnyQuery>;
