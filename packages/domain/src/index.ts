/**
 * @comandes/domain: the rules of comandes, in pure TypeScript. No I/O, no clock, no randomness of its own (they're
 * passed in), no dependencies, so it runs the same in the Worker, the Durable Object, the Expo app and the browser.
 *
 * One source of truth: this package defines every enum (as `const` arrays, see `enums.ts`), every id format and every
 * branded primitive (`Cents`, `VatRate`, `OrderId`, `TableId`…), together with the rules that use them.
 * `@comandes/contract` builds its Zod schemas from these arrays, patterns and type guards, never the reverse. The
 * direction is this way round because the rules need the values and types but not a validation library: the apps
 * and the Durable Object can run a rule on data they already trust without pulling in Zod, and a rule's tests never
 * depend on how the API spells a schema. The contract's schemas are checked to produce exactly these types.
 */
export * from './age-check.ts';
export * from './api-clients.ts';
export * from './audit.ts';
export * from './bizum.ts';
export type * from './brand.ts';
export * from './cash-box.ts';
export * from './collaborators.ts';
export * from './catalog.ts';
export * from './change.ts';
export * from './customers.ts';
export * from './enums.ts';
export * from './event.ts';
export * from './event-log.ts';
export * from './ids.ts';
export * from './illustration.ts';
export * from './illustration-key.ts';
export * from './legal.ts';
export * from './line-name.ts';
export * from './member-search.ts';
export * from './menu.ts';
export * from './money.ts';
export * from './order.ts';
export * from './order-machine.ts';
export * from './order-number.ts';
export * from './order-search.ts';
export * from './pay-first.ts';
export * from './payment.ts';
export * from './permissions.ts';
export * from './pricing.ts';
export * from './problems.ts';
export * from './quina-venue.ts';
export * from './saved-card.ts';
export * from './result.ts';
export * from './stock.ts';
export * from './stock-items.ts';
export * from './suggestions.ts';
export * from './typed-cards.ts';
export * from './vat.ts';
export * from './venue.ts';
