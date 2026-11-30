/**
 * @comandes/client: the typed client of the comandes API, for the member app, the customer app, quina-musical and
 * anyone else. Framework-free: browsers, React Native (with `expo/fetch`), Workers and Node.
 *
 * - `createComandesClient()`: every operation of the contract, typed, with idempotency keys, retries, `If-Match`
 *   and problem+json errors (`ComandesError`).
 * - `subscribeEvents()`: the SSE streams, with reconnect and catch-up by `seq`.
 * - `connectMemberSocket()`: the member WebSocket, with resume, gap detection and an online signal.
 * - `verifyWebhook()`: Standard Webhooks verification for receivers.
 */
import type { InferContractRouterInputs, InferContractRouterOutputs } from '@orpc/contract';
import type { z } from 'zod';

import type {
  Contract,
  CustomerStreamEvent,
  IssuedCustomer as IssuedCustomerSchema,
  Menu as MenuSchema,
  MenuEntry as MenuEntrySchema,
  OnlinePayment as OnlinePaymentSchema,
  Order as OrderSchema,
  OrderCreated as OrderCreatedSchema,
  OrderSummary as OrderSummarySchema,
  PublicEvent as PublicEventSchema,
  Tables as TablesSchema,
} from '@comandes/contract';

export {
  type CallInput,
  type CallOptions,
  type ComandesClient,
  type ComandesClientOptions,
  type ComandesProcedure,
  type ComandesProcedures,
  createComandesClient,
} from './client.ts';
export {
  type AnyProblem,
  ComandesError,
  type ComandesErrorOf,
  ComandesNetworkError,
  ComandesResponseError,
  isComandesError,
  type ProblemCodeOrUnknown,
  type ProblemOf,
  type UnknownProblem,
} from './errors.ts';
export { ifMatch, newIdempotencyKey, type VersionLike } from './idempotency.ts';
export type { ConnectionState, ConnectionStatus, ReconnectOptions } from './live.ts';
export type { RetryOptions } from './retry.ts';
export {
  connectMemberSocket,
  type MemberSocket,
  type MemberSocketOptions,
  type MemberSocketStatus,
  SeqGapError,
  SocketRefusedError,
} from './socket.ts';
export {
  type EventSourceConstructor,
  type EventSourceLike,
  type EventSubscription,
  HeartbeatTimeoutError,
  type SseMessage,
  SseParser,
  StreamFailedError,
  type StreamEvent,
  type StreamName,
  StreamUnsupportedError,
  subscribeEvents,
  type SubscribeOptions,
} from './sse.ts';
export type { ComandesAuth, FetchLike, MemberTokens, MemberTokenStore, TokenSource } from './transport.ts';
export {
  signWebhook,
  type SignedWebhook,
  type VerifiedWebhook,
  verifyWebhook,
  verifyWebhookSignature,
  type WebhookFailure,
  WebhookVerificationError,
  type WebhookVerifyOptions,
} from './webhooks.ts';

// The contract, for apps that want its schemas or its types --------------------------------------------------------

export { contract, PROBLEM_TYPE_BASE, problemType } from '@comandes/contract';
export type {
  Contract,
  CustomerStreamEvent,
  MemberSocketMessage,
  Problem,
  PublicStreamEvent,
  WebhookPayload,
} from '@comandes/contract';

/** Every operation's input, by path: `ComandesInputs['orders']['create']`. */
export type ComandesInputs = InferContractRouterInputs<Contract>;
/** Every operation's output, by path: `ComandesOutputs['orders']['get']` is an `Order`. */
export type ComandesOutputs = InferContractRouterOutputs<Contract>;

export type Order = z.output<typeof OrderSchema>;
export type OrderSummary = z.output<typeof OrderSummarySchema>;
export type OrderCreated = z.output<typeof OrderCreatedSchema>;
export type IssuedCustomer = z.output<typeof IssuedCustomerSchema>;
export type OnlinePayment = z.output<typeof OnlinePaymentSchema>;
export type PublicEvent = z.output<typeof PublicEventSchema>;
export type Menu = z.output<typeof MenuSchema>;
export type MenuEntry = z.output<typeof MenuEntrySchema>;
export type Tables = z.output<typeof TablesSchema>;
/** The `order` of a `customerOrders` event. */
export type CustomerOrderEvent = Extract<CustomerStreamEvent, { readonly order: unknown }>;
