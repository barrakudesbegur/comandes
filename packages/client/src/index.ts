/**
 * @comandes/client: the typed client of the comandes API, for the member app, the customer app, quina-musical and
 * anyone else. Framework-free: browsers, React Native (with `expo/fetch`), Workers and Node.
 *
 * - `createComandesClient()`: every operation of the contract, typed, with idempotency keys, retries, `If-Match`
 *   and problem+json errors (`ComandesError`).
 * - `subscribeEvents()`: the SSE streams, with reconnect and catch-up by `seq`.
 * - `connectMemberSocket()`: the member WebSocket, with resume, gap detection and an online signal.
 * - `verifyWebhook()`: Standard Webhooks verification for receivers.
 * - `verifyCustomerProof()`: for an API client's server, whether a phone's `customerId` and `customerProof` go
 *   together, checked with the client's `cpr_…` proof key. The phone never has to send its customer token.
 *
 * What the API sends is checked against the contract leniently by default, so a newer API doesn't break apps already
 * installed: see validation.ts, and `Lenient` for how that shows in the types. The contract's schemas and the
 * domain's rules, as values, are in `@comandes/client/contract`.
 */
import type { InferContractRouterInputs } from '@orpc/contract';

import type {
  Contract,
  CustomerIdentity as CustomerIdentitySchema,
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

import type { ComandesOutputsOf } from './client.ts';
import type { StreamEvent } from './sse.ts';
import type { Lenient } from './validation.ts';

export {
  CALL_DEFAULTS,
  type CallInput,
  type CallOptions,
  type ComandesClient,
  type ComandesClientOptions,
  type ComandesOutputsOf,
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
  type KnownProblem,
  type KnownProblem as Problem,
  type ProblemCodeOrUnknown,
  type ProblemOf,
  type UnknownProblem,
} from './errors.ts';
export { ifMatch, newIdempotencyKey, type VersionLike } from './idempotency.ts';
export type { CloseReason, ConnectionState, ConnectionStatus, ReconnectOptions } from './live.ts';
export type { RetryOptions } from './retry.ts';
export {
  connectMemberSocket,
  type MemberSocket,
  type MemberSocketMessage,
  type MemberSocketOptions,
  type MemberSocketStatus,
  SeqGapError,
  SOCKET_CLOSE_CODES,
  type SocketRefusal,
  SocketRefusedError,
} from './socket.ts';
export {
  type EventSourceConstructor,
  type EventSourceLike,
  type EventSubscription,
  HeartbeatTimeoutError,
  type SseMessage,
  SseParser,
  type SseParserHandlers,
  StreamFailedError,
  type StreamEvent,
  type StreamName,
  StreamResyncError,
  type StreamSchemas,
  StreamUnsupportedError,
  subscribeEvents,
  type SubscribeOptions,
} from './sse.ts';
export type { ComandesAuth, FetchLike, MemberTokens, MemberTokenStore, TokenSource } from './transport.ts';
export type {
  ContractIssue,
  Lenient,
  Strict,
  UnknownMember,
  UnknownString,
  ValidationIssue,
  ValidationMode,
} from './validation.ts';
export {
  signWebhook,
  type SignedWebhook,
  type VerifiedWebhook,
  verifyWebhook,
  verifyWebhookSignature,
  type WebhookFailure,
  type WebhookPayload,
  WebhookVerificationError,
  type WebhookVerifyOptions,
} from './webhooks.ts';

// The contract: what the client needs anyway. Its schemas and the domain's rules are in @comandes/client/contract. --

export { contract, PROBLEM_TYPE_BASE, problemType } from '@comandes/contract';
/**
 * Customer proofs (contract › customer-proof.ts): `verifyCustomerProof(proofKey, eventId, customerId, proof)` checks
 * one in constant time (WebCrypto's HMAC verify); `customerProof()` makes one, as the API does.
 */
export { customerProof, verifyCustomerProof } from '@comandes/contract';
export type { Contract } from '@comandes/contract';

// What the API returns, as the client returns it: enums and unions widened (`Lenient`, validation.ts) -------------

/** Every operation's input, by path: `ComandesInputs['orders']['create']`. */
export type ComandesInputs = InferContractRouterInputs<Contract>;
/** Every operation's output, by path: `ComandesOutputs['orders']['get']` is an `Order`. */
export type ComandesOutputs = ComandesOutputsOf<Contract>;

export type Order = Lenient<typeof OrderSchema>;
export type OrderSummary = Lenient<typeof OrderSummarySchema>;
export type OrderCreated = Lenient<typeof OrderCreatedSchema>;
export type IssuedCustomer = Lenient<typeof IssuedCustomerSchema>;
export type CustomerIdentity = Lenient<typeof CustomerIdentitySchema>;
export type OnlinePayment = Lenient<typeof OnlinePaymentSchema>;
export type PublicEvent = Lenient<typeof PublicEventSchema>;
export type Menu = Lenient<typeof MenuSchema>;
export type MenuEntry = Lenient<typeof MenuEntrySchema>;
export type Tables = Lenient<typeof TablesSchema>;
/** An event of the public stream (`stream: 'event'`). */
export type PublicStreamEvent = StreamEvent<'event'>;
/** An event of a customer's stream (`stream: 'customerOrders'`). */
export type CustomerStreamEvent = StreamEvent<'customerOrders'>;
/** The `order` of a `customerOrders` event. */
export type CustomerOrderEvent = Extract<CustomerStreamEvent, { readonly order: unknown }>;
