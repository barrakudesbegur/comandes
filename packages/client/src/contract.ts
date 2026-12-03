/**
 * `@comandes/client/contract`: the contract and the domain's rules as values, for mocks, tests and apps that check
 * or price things themselves. It's an entry of its own so that `@comandes/client` stays lean: an app that only calls
 * the API never loads the schemas it doesn't use.
 *
 * - Everything `@comandes/contract` exports: every Zod schema (`Order`, `PublicStreamEvent`, `WebhookPayload`…),
 *   `PROBLEMS` and `PROBLEM_SCHEMAS`, `toProblemBody()` (to answer like the Worker does), `exampleId()`, the `contract`
 *   itself, and the types parsed by those schemas exactly (`z.output`, not widened like the client's own types).
 * - From `@comandes/domain`: `resolveIllustration()` (which illustration a picked variant and options show), the line
 *   name rules (`resolveLineName()` for what a pick is called, `orderLineName()` and `countedLineName()` for «2
 *   Estrelles», ADR 0011) and the
 *   pricing rules (`priceOrder()` and its parts, and the limits they check), so a cart shows the total the API will
 *   charge, and `relabelledLines()`, the price label check (ADR 0013); and the problem codes.
 *
 * ```ts
 * import { Order, PROBLEMS, toProblemBody, exampleId } from '@comandes/client/contract';
 *
 * http.get('/v1/events/:eventId/orders/:orderId', () => HttpResponse.json(Order.parse(fixture)));
 * ```
 */
export * from '@comandes/contract';

export {
  type CustomAmountLineInput,
  type CustomAmountLineSnapshot,
  countedLineName,
  type IllustratedEntry,
  type IllustrationPick,
  type LineInput,
  type LineNameLevel,
  lineNameFor,
  type LineSnapshot,
  MAX_CUSTOM_AMOUNT_CENTS,
  MAX_LINE_QUANTITY,
  MAX_LINES_PER_ORDER,
  MAX_NOTE_LENGTH,
  MAX_PRICE_LABEL_LENGTH,
  type MenuEntryLineInput,
  type MenuEntryLineSnapshot,
  type NameableLine,
  type NamedEntry,
  orderLineName,
  type PickName,
  priceCustomAmountLine,
  type PriceChangedLine,
  type PricedOrder,
  priceMenuEntryLine,
  priceOrder,
  type PriceOrderOptions,
  type PricingContext,
  PROBLEM_CODES,
  type ProblemCode,
  relabelledLines,
  resolveIllustration,
  resolveLineName,
  type ResolvedIllustration,
} from '@comandes/domain';
