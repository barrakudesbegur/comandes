import { z } from 'zod';

import type { Cents } from '@comandes/domain';

import type { Config, PaycometConfig } from '../../env.ts';
import { PAYCOMET_ERRORS, PaycometApiError, PaycometClient } from './client.ts';
import { fakePaycometPayments } from './fake.ts';

/**
 * The PAYCOMET calls the payments make (ADR 0015): a page for one attempt (`/v1/form`, operation 1, in a command's
 * `prepare`), its state (`/info`: the return, the alarm's polling, the outbox before a retry) and refunds (from the
 * payments outbox). PAYCOMET has no idempotency key, so every attempt gets a fresh reference (`order`), and nothing
 * that may already have happened is done again without asking `/info` first.
 */

export interface FormInput {
  /** The attempt's reference: PAYCOMET's `order`, letters and digits, at most 20. */
  readonly ref: string;
  readonly amountCents: Cents;
  /** What PAYCOMET's page and panel show: the event and the order. */
  readonly description: string;
  /** What the customer's bank statement shows: at most 25 plain characters (`merchantDescriptor`). */
  readonly merchantDescriptor: string;
  /** The customer's IP (`CF-Connecting-IP`), for PAYCOMET's fraud checks. */
  readonly originalIp: string;
  /** Our return route for this attempt; PAYCOMET's `urlOk`/`urlKo` add `?r=ok|ko`. */
  readonly returnUrl: string;
}

export interface FormResult {
  /** PAYCOMET's page for this attempt (`challengeUrl`). */
  readonly url: string;
}

export interface PaycometStatus {
  /** `succeeded`: authorized (operation 1, `OK`). `failed`: refused. `pending`: unfinished, or not started yet. */
  readonly state: 'succeeded' | 'failed' | 'pending';
  readonly amountCents?: number;
  /** ISO 4217, as PAYCOMET sends it (`EUR`). */
  readonly currency?: string;
  /** The bank's authorization code: refunds need it. */
  readonly authCode?: string;
  readonly failureReason?: string;
  /** The amounts of the refunds of it that went through, from its history. */
  readonly refundedCents: readonly number[];
}

export interface RefundInput {
  readonly ref: string;
  readonly amountCents: Cents;
  readonly authCode: string;
}

export interface PaycometPayments {
  createForm: (input: FormInput) => Promise<FormResult>;
  /** The attempt's state. Unknown to PAYCOMET (nobody opened the page yet) is `pending`. */
  info: (ref: string, options?: { readonly timeoutMs?: number }) => Promise<PaycometStatus>;
  /** A full or partial refund. It went through when this returns; a `PaycometApiError` says why not. */
  refund: (input: RefundInput) => Promise<void>;
}

/** The PAYCOMET calls for this config, the local fake's when it's on, or `undefined` while PAYCOMET is off. */
export function paycometPayments(config: Config): PaycometPayments | undefined {
  const paycomet = config.paycomet;
  if (paycomet === undefined) return undefined;
  return paycomet.fake ? fakePaycometPayments(config) : paycometWith(new PaycometClient(paycomet.apiToken), paycomet);
}

/** PAYCOMET's language codes: Catalan for comandes' customers (an open question for the sandbox). */
const LANGUAGE = 'ca';
/** The IP PAYCOMET's refund asks for, «of the application of the business»: a Worker has none of its own. */
const SERVER_IP = '127.0.0.1';
const MAX_DESCRIPTION = 200;

/** PAYCOMET's descriptor: plain letters, digits and spaces, at most 25 (`merchantDescriptor`). */
export function merchantDescriptor(name: string): string {
  const plain = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9 ]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 25)
    .trim();
  return plain === '' ? 'Barrakudes' : plain;
}

const Amount = z.union([z.string().regex(/^\d+$/u), z.int().min(0)]).transform((value) => Number(value));

const FormResponse = z.object({ challengeUrl: z.url({ protocol: /^https$/u }) });

const Operation = z.object({
  operationType: z.coerce.number().int().optional(),
  state: z.coerce.number().int().optional(),
  response: z.string().optional(),
  amount: Amount.optional(),
  currency: z.string().optional(),
  authCode: z.string().optional(),
  errorCode: z.coerce.number().int().optional(),
  errorDescription: z.string().optional(),
});
type Operation = z.output<typeof Operation>;

const InfoResponse = z.object({
  payment: Operation.extend({ history: z.array(Operation).optional() }),
});

const RefundResponse = z.object({ errorCode: z.literal(0) });

const AUTHORIZATION = 1;
const REFUND = 2;
const STATE_FAILED = 0;
const STATE_DONE = 1;

function authorized(operation: Operation): boolean {
  return (
    (operation.operationType === undefined || operation.operationType === AUTHORIZATION) &&
    operation.state === STATE_DONE
  );
}

/** What `/info` says about an attempt. An authorization anywhere in its history wins (a card refused, then one paid). */
export function statusOf(payment: z.output<typeof InfoResponse>['payment']): PaycometStatus {
  const operations = [payment, ...(payment.history ?? [])];
  const refundedCents = operations
    .filter((operation) => operation.operationType === REFUND && operation.state === STATE_DONE)
    .flatMap((operation) => (operation.amount === undefined ? [] : [operation.amount]));
  const paid = operations.find(authorized);
  if (paid !== undefined) {
    const authCode = paid.authCode ?? payment.authCode;
    return {
      state: 'succeeded',
      ...(paid.amount === undefined ? {} : { amountCents: paid.amount }),
      ...(paid.currency === undefined ? {} : { currency: paid.currency }),
      ...(authCode === undefined || authCode === '' ? {} : { authCode }),
      refundedCents,
    };
  }
  if (payment.state === STATE_FAILED) {
    const reason =
      payment.errorDescription ?? (payment.errorCode === undefined ? undefined : String(payment.errorCode));
    return {
      state: 'failed',
      ...(reason === undefined ? {} : { failureReason: `PAYCOMET: ${reason}` }),
      refundedCents,
    };
  }
  return { state: 'pending', refundedCents };
}

/** A final state, as the room command's `outcome` (`payments.paycometUpdated`). */
export interface StatusOutcome {
  readonly response: 'OK' | 'KO';
  readonly amountCents?: number;
  readonly currency?: string;
  readonly authCode?: string;
  readonly failureReason?: string;
}

/** A final state from `/info` as an outcome, or `undefined` while it's unfinished (or says no amount). */
export function outcomeOf(status: PaycometStatus): StatusOutcome | undefined {
  switch (status.state) {
    case 'succeeded':
      return status.amountCents === undefined
        ? undefined
        : {
            response: 'OK',
            amountCents: status.amountCents,
            ...(status.currency === undefined ? {} : { currency: status.currency }),
            ...(status.authCode === undefined ? {} : { authCode: status.authCode }),
          };
    case 'failed':
      return { response: 'KO', ...(status.failureReason === undefined ? {} : { failureReason: status.failureReason }) };
    case 'pending':
      return undefined;
  }
}

export function paycometWith(client: PaycometClient, paycomet: PaycometConfig): PaycometPayments {
  return {
    async createForm(input) {
      checkAmount(input.amountCents);
      const form = await client.post(FormResponse, '/v1/form', {
        operationType: AUTHORIZATION,
        language: LANGUAGE,
        terminal: paycomet.terminal,
        payment: {
          terminal: paycomet.terminal,
          order: input.ref,
          amount: String(input.amountCents),
          currency: 'EUR',
          originalIp: input.originalIp,
          secure: 1,
          userInteraction: 1,
          productDescription: input.description.slice(0, MAX_DESCRIPTION),
          merchantDescriptor: merchantDescriptor(input.merchantDescriptor),
          urlOk: `${input.returnUrl}?r=ok`,
          urlKo: `${input.returnUrl}?r=ko`,
        },
      });
      return { url: form.challengeUrl };
    },

    async info(ref, options = {}) {
      try {
        const info = await client.post(
          InfoResponse,
          `/v1/payments/${encodeURIComponent(ref)}/info`,
          { payment: { terminal: paycomet.terminal, order: ref } },
          options,
        );
        return statusOf(info.payment);
      } catch (error) {
        if (error instanceof PaycometApiError && error.is(PAYCOMET_ERRORS.notFound)) {
          return { state: 'pending', refundedCents: [] };
        }
        throw error;
      }
    },

    async refund(input) {
      checkAmount(input.amountCents);
      await client.post(RefundResponse, `/v1/payments/${encodeURIComponent(input.ref)}/refund`, {
        payment: {
          terminal: paycomet.terminal,
          amount: String(input.amountCents),
          currency: 'EUR',
          authCode: input.authCode,
          originalIp: SERVER_IP,
          // Notified like any other operation (TransactionType 2): the room matches it to this refund.
          notifyDirectPayment: 1,
        },
      });
    },
  };
}

function checkAmount(amountCents: number): void {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new RangeError(`A PAYCOMET amount must be a positive whole number of cents, got ${String(amountCents)}`);
  }
}
