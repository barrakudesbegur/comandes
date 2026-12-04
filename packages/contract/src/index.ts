/**
 * @comandes/contract: the comandes API as Zod 4 schemas and an oRPC contract. `npm run build` writes openapi.json
 * (OpenAPI 3.1) and openapi-3.2.json (the same, with SSE event schemas as `itemSchema`).
 *
 * One source of truth: enums, id formats and branded primitives are defined once, in @comandes/domain, as `const`
 * arrays, patterns and type guards. This package builds its Zod schemas from them (`z.enum(ORDER_STATUSES)`, an id's
 * regex plus a `refine` with the domain's type guard), so a parsed value has the domain's branded type and can go
 * straight into a domain rule. Not the reverse, because the domain must stay free of any validation library: it runs
 * in the Durable Object's hot path and in the apps on data that is already trusted. `test/types.test.ts` checks that
 * the schemas' types and the domain's types agree.
 *
 * - `contract`: every operation, for `implement(contract)` in the Worker and for typed clients.
 * - The resource, request and response schemas, named as in openapi.json's components.
 * - The SSE events (`PublicStreamEvent`, `CustomerStreamEvent`), the member WebSocket messages and the webhook
 *   payloads (`WebhookPayload`, Standard Webhooks).
 * - Problems: `PROBLEMS` (status, title, extension members per code), `problemType()` and `toProblemBody()` for the
 *   Worker's error encoder.
 * - Customer proofs: `customerProof()` and `verifyCustomerProof()`, so an API client's server can tell which customer
 *   a phone is without its customer token.
 */
export * from './base.ts';
export * from './contract.ts';
export * from './customer-proof.ts';
export * from './http.ts';
export * from './primitives.ts';
export * from './problems.ts';
export * from './realtime/live.ts';
export * from './realtime/streams.ts';
export * from './realtime/webhooks.ts';
export * from './registry.ts';
export * from './resources/admin.ts';
export * from './resources/collaborator.ts';
export * from './resources/customer.ts';
export * from './resources/event.ts';
export * from './resources/legal.ts';
export * from './resources/member.ts';
export * from './resources/menu.ts';
export * from './resources/operations.ts';
export * from './resources/order.ts';
export * from './resources/payment.ts';
export * from './resources/stock.ts';
export * from './resources/venue.ts';
