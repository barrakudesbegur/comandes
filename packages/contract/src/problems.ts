import { z } from 'zod';

import {
  type DomainProblem,
  EVENT_STATUSES,
  ORDER_STATUSES,
  PROBLEM_CODES,
  type ProblemCode,
  SELECTION_ISSUES,
} from '@comandes/domain';

import {
  Cents,
  LineId,
  MenuEntryId,
  NonNegativeCents,
  OptionGroupId,
  OptionId,
  OrderId,
  PaymentId,
  RequestId,
  StockItemId,
  TableId,
  VariantId,
  exampleId,
} from './primitives.ts';
import { component } from './registry.ts';

/**
 * Errors are problem+json (RFC 9457): `type` is a stable URI per code, `title` a short summary, `status` the HTTP
 * status, `detail` a human explanation, and `code` the stable code clients switch on. The fields a code needs (such as
 * `remaining` for `soldOut`) are extension members next to them.
 */
export const PROBLEM_TYPE_BASE = 'https://comandes.barrakudesbegur.org/problems/';

export function problemType(code: ProblemCode): string {
  return PROBLEM_TYPE_BASE + code.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);
}

interface ProblemDefinition {
  readonly status: number;
  readonly title: string;
  readonly extra: z.ZodRawShape;
}

const ValidationIssue = component(
  'ValidationIssue',
  z.object({
    path: z
      .array(z.union([z.string(), z.int()]))
      .meta({ description: 'Where in the request: `["lines", 0, "quantity"]`.' }),
    message: z.string(),
  }),
);

const opt = <T extends z.ZodType>(schema: T) => schema.exactOptional();

const PriceChangedLine = component(
  'PriceChangedLine',
  z.object({
    lineIndex: z.int().min(0).meta({ description: 'Which of the request’s `lines`.' }),
    menuEntryId: MenuEntryId,
    unitPriceCents: NonNegativeCents.meta({ description: 'One unit’s price now, its picks included.' }),
    priceLabel: z
      .string()
      .exactOptional()
      .meta({ description: 'The entry’s price label now. Absent: it has none now.' }),
  }),
  {
    description:
      'A line whose price label changed since it was shown (ADR 0013): put these values on it and ask again.',
    examples: [
      { lineIndex: 0, menuEntryId: exampleId('menuEntry'), unitPriceCents: 450, priceLabel: 'Des de la Quina 3' },
    ],
  },
);

/** Every problem code: its HTTP status, its title, and its extension members. */
export const PROBLEMS = {
  validation: {
    status: 400,
    title: 'The request is not valid',
    extra: { issues: z.array(ValidationIssue).min(1) },
  },
  unauthorized: { status: 401, title: 'Not signed in, or the credentials are not valid', extra: {} },
  forbidden: {
    status: 403,
    title: 'Not allowed',
    extra: { action: opt(z.string().meta({ description: 'The action that was refused, e.g. `refund.create`.' })) },
  },
  approvalRequired: {
    status: 403,
    title: 'A manager’s approval is needed',
    extra: {
      action: z.string().meta({
        description:
          'The action to ask approval for: send it to `POST /approvals` with a manager’s PIN, then retry with `Comandes-Approval`.',
      }),
    },
  },
  notFound: { status: 404, title: 'Not found', extra: {} },
  versionConflict: {
    status: 412,
    title: 'Somebody changed it first',
    extra: { currentVersion: z.int().min(1).meta({ description: 'Fetch it again, or retry with this version.' }) },
  },
  preconditionRequired: { status: 428, title: '`If-Match` is required', extra: {} },
  idempotencyKeyMissing: { status: 400, title: '`Idempotency-Key` is missing', extra: {} },
  idempotencyKeyReused: {
    status: 422,
    title: '`Idempotency-Key` is already used for a different request',
    extra: {},
  },
  idempotencyKeyInUse: {
    status: 409,
    title: 'A request with this `Idempotency-Key` is still being processed',
    extra: { retryAfterSeconds: opt(z.int().min(1).meta({ description: 'Also sent as `Retry-After`.' })) },
  },
  rateLimited: {
    status: 429,
    title: 'Too many requests',
    extra: { retryAfterSeconds: z.int().min(1).meta({ description: 'Also sent as `Retry-After`.' }) },
  },
  eventNotOpen: { status: 409, title: 'The event is not open', extra: { eventStatus: z.enum(EVENT_STATUSES) } },
  orderingPaused: { status: 409, title: 'Customer ordering is paused', extra: {} },
  customerBlocked: { status: 403, title: 'This customer can’t order', extra: {} },
  unpaidLimitReached: {
    status: 409,
    title: 'Too much left to pay at handover',
    extra: {
      maxOpenOrders: z.int().min(0),
      maxTotalCents: NonNegativeCents,
      openOrders: z.int().min(0),
      openTotalCents: NonNegativeCents,
    },
  },
  soldOut: {
    status: 409,
    title: 'Sold out',
    extra: {
      menuEntryId: MenuEntryId,
      variantId: opt(VariantId.meta({ description: 'Sent when the variant’s stock item ran out.' })),
      stockItemId: opt(StockItemId),
      remaining: z.int().min(0).meta({ description: 'How many are left.' }),
      requested: z.int().min(1),
    },
  },
  optionSoldOut: {
    status: 409,
    title: 'An option is sold out',
    extra: {
      menuEntryId: MenuEntryId,
      optionId: OptionId,
      stockItemId: opt(StockItemId.meta({ description: 'Sent when the option’s stock item ran out.' })),
      remaining: opt(z.int().min(0).meta({ description: 'How many more with this option are left.' })),
      requested: opt(z.int().min(1)),
    },
  },
  unavailable: {
    status: 409,
    title: 'Not on sale right now',
    extra: { menuEntryId: MenuEntryId, reason: opt(z.string().meta({ description: 'E.g. «Durant la quina».' })) },
  },
  priceChanged: {
    status: 409,
    title: 'The price changed',
    extra: {
      totalCents: NonNegativeCents.meta({ description: 'The new total. Show it and ask again.' }),
      expectedTotalCents: NonNegativeCents.meta({
        description: 'The total sent, or `totalCents` when none was (only a price label changed).',
      }),
      lines: opt(
        z
          .array(PriceChangedLine)
          .min(1)
          .meta({
            description:
              'Sent when one or more lines’ `expectedPriceLabel` isn’t their entry’s price label now (ADR 0013): those ' +
              'lines, with what they cost and say now. A changed total alone doesn’t list lines.',
          }),
      ),
    },
  },
  invalidSelection: {
    status: 422,
    title: 'That pick doesn’t fit the menu entry',
    extra: {
      issue: z.enum(SELECTION_ISSUES),
      lineIndex: opt(z.int().min(0)),
      menuEntryId: opt(MenuEntryId),
      optionGroupId: opt(OptionGroupId),
      min: opt(z.int().min(0)),
      max: opt(z.int().min(0)),
    },
  },
  invalidTransition: {
    status: 409,
    title: 'The order can’t do that now',
    extra: {
      orderId: opt(OrderId),
      orderStatus: z.enum(ORDER_STATUSES).meta({ description: 'The order’s status now.' }),
      command: z.string().meta({ description: 'What was refused, e.g. `cancel`, `handOver`.' }),
      lineId: opt(LineId),
    },
  },
  cancelNeedsBar: {
    status: 409,
    title: 'Part of it was paid at the bar: ask there to cancel it',
    extra: { orderId: opt(OrderId) },
  },
  unknownTable: { status: 422, title: 'No such table at this event', extra: { tableId: TableId } },
  amountTooHigh: {
    status: 422,
    title: 'More than the order owes',
    extra: { balanceCents: NonNegativeCents.meta({ description: 'What the order still owes.' }) },
  },
  amountTooLow: { status: 422, title: 'Below the minimum for card payments', extra: { minimumCents: Cents } },
  amountChanged: { status: 409, title: 'What the order owes changed meanwhile', extra: {} },
  refundTooHigh: {
    status: 422,
    title: 'More than can be refunded',
    extra: { refundableCents: NonNegativeCents, paymentId: opt(PaymentId) },
  },
  paymentFailed: {
    status: 402,
    title: 'The payment failed',
    extra: { declineCode: opt(z.string().meta({ description: 'Stripe’s decline code, when there is one.' })) },
  },
  paymentProviderUnavailable: {
    status: 503,
    title: 'The payment provider can’t be reached right now',
    extra: { retryAfterSeconds: opt(z.int().min(1).meta({ description: 'Also sent as `Retry-After`.' })) },
  },
  paymentProviderChanged: {
    status: 409,
    title: 'Pay with the other provider',
    extra: {
      // Pinned, not PAYMENT_PROVIDERS: it's always `stripe`, and the problem's schema mustn't widen (ADR 0017), so
      // clients that copy it as a closed enum keep reading it.
      provider: z.enum(['stripe', 'paycomet']).meta({ description: 'Pay with this one instead. Always `stripe`.' }),
      reason: z.enum(['switched', 'unavailable']).meta({
        description:
          '`switched`: a manager changed the event’s provider (read the event again). `unavailable`: the bank’s page ' +
          '(PAYCOMET or Redsys) can’t start payments right now. Nothing was created either way.',
      }),
    },
  },
  pinIncorrect: { status: 403, title: 'Wrong PIN', extra: { attemptsLeft: z.int().min(0) } },
  pinLocked: {
    status: 423,
    title: 'PIN locked after five wrong tries',
    extra: {},
  },
  pinNotSet: { status: 409, title: 'That member has no PIN yet', extra: {} },
  featureDisabled: {
    status: 503,
    title: 'That feature is switched off',
    extra: {
      feature: z.string().meta({
        description: 'Which one, e.g. `tapToPay`, `webPush`, `onlinePayments`, `sheets`.',
        examples: ['tapToPay'],
      }),
    },
  },
  conflict: { status: 409, title: 'Conflict', extra: {} },
  internal: { status: 500, title: 'Something went wrong on our side', extra: {} },
} as const satisfies Record<ProblemCode, ProblemDefinition>;

type Problems = typeof PROBLEMS;

function pascal(code: string): string {
  return code.charAt(0).toUpperCase() + code.slice(1);
}

/** The members every problem+json body has. A code's extension members may not reuse their names. */
export const PROBLEM_BASE_MEMBERS = ['type', 'title', 'status', 'detail', 'instance', 'requestId', 'code'] as const;

/** Throws if extension members would overwrite a base member (as `status` once did for `invalidTransition`). */
export function assertProblemExtra(code: string, extra: z.ZodRawShape): void {
  const clashes = PROBLEM_BASE_MEMBERS.filter((member) => Object.hasOwn(extra, member));
  if (clashes.length > 0) {
    throw new Error(`Problem ${code} redefines base members: ${clashes.join(', ')}`);
  }
}

function problemSchema(code: ProblemCode) {
  const definition: ProblemDefinition = PROBLEMS[code];
  assertProblemExtra(code, definition.extra);
  return component(
    `${pascal(code)}Problem`,
    z.object({
      type: z.literal(problemType(code)),
      title: z.string(),
      status: z.literal(definition.status),
      detail: z.string().exactOptional(),
      instance: z.string().exactOptional().meta({ description: 'The request path.' }),
      requestId: RequestId.exactOptional(),
      code: z.literal(code),
      ...definition.extra,
    }),
    { description: `${definition.title}. \`type\` is ${problemType(code)}.` },
  );
}

/** The fields every problem has, for one code. */
interface ProblemBaseShape<C extends ProblemCode> {
  type: z.ZodLiteral<string>;
  title: z.ZodString;
  status: z.ZodLiteral<Problems[C]['status']>;
  detail: z.ZodExactOptional<z.ZodString>;
  instance: z.ZodExactOptional<z.ZodString>;
  requestId: z.ZodExactOptional<typeof RequestId>;
  code: z.ZodLiteral<C>;
}

/** One code's problem schema: the common fields plus that code's extension members, so `code` narrows the rest. */
export type ProblemSchema<C extends ProblemCode> = z.ZodObject<
  ProblemBaseShape<C> & Extract<Problems[C]['extra'], z.ZodRawShape>
>;

export type ProblemSchemas = { readonly [C in ProblemCode]: ProblemSchema<C> };

function buildProblemSchemas(): ProblemSchemas {
  const schemas = Object.fromEntries(PROBLEM_CODES.map((code) => [code, problemSchema(code)]));
  const missing = PROBLEM_CODES.filter((code) => !(code in schemas));
  if (missing.length > 0 || Object.keys(schemas).length !== PROBLEM_CODES.length) {
    throw new Error(`Problem schemas don't match the codes: ${missing.join(', ')}`);
  }
  // Checked just above: one schema per code, each built by problemSchema from that code's PROBLEMS entry, which is
  // exactly what ProblemSchema<C> spells out (TypeScript can't follow the pairing through the generic spread).
  return schemas as unknown as ProblemSchemas;
}

/** The problem+json schema of each code. */
export const PROBLEM_SCHEMAS: ProblemSchemas = buildProblemSchemas();

const [firstProblem, ...otherProblems] = PROBLEM_CODES.map(
  (code): ProblemSchemas[ProblemCode] => PROBLEM_SCHEMAS[code],
);
if (firstProblem === undefined) throw new Error('No problem codes');

export const Problem = component('Problem', z.discriminatedUnion('code', [firstProblem, ...otherProblems]), {
  description: 'Any problem the API returns, by `code`.',
});
export type Problem = z.output<typeof Problem>;

/** The extension members of a code, which the API throws as the oRPC error's `data`. */
export type ProblemData<C extends ProblemCode> = z.output<z.ZodObject<Problems[C]['extra']>>;

/**
 * The oRPC error map for a set of codes: each code with its status, its title as the message and its extension
 * members as `data`. Procedures list the codes they can return; the common ones come from the base contract.
 */
export function problemErrors<const C extends readonly ProblemCode[]>(codes: C) {
  return Object.fromEntries(
    codes.map((code) => {
      const definition: ProblemDefinition = PROBLEMS[code];
      const keys = Object.keys(definition.extra);
      return [
        code,
        {
          status: definition.status,
          message: definition.title,
          ...(keys.length === 0 ? {} : { data: z.object(definition.extra) }),
        },
      ];
    }),
  ) as {
    // Built from PROBLEMS just above, one entry per code.
    [K in C[number]]: Problems[K]['extra'] extends Record<string, never>
      ? { status: Problems[K]['status']; message: string }
      : { status: Problems[K]['status']; message: string; data: z.ZodObject<Problems[K]['extra']> };
  };
}

/**
 * Turns an oRPC error into its problem+json body. The API Worker passes this as the OpenAPI handler's
 * `customErrorResponseBodyEncoder` and sends `Content-Type: application/problem+json`.
 */
export function toProblemBody(
  error: { readonly code: string; readonly status: number; readonly message: string; readonly data: unknown },
  context: { readonly instance?: string; readonly requestId?: string } = {},
): Record<string, unknown> {
  const code: ProblemCode = isProblemCode(error.code) ? error.code : 'internal';
  const definition: ProblemDefinition = PROBLEMS[code];
  const data = typeof error.data === 'object' && error.data !== null && !Array.isArray(error.data) ? error.data : {};
  const detail = error.message !== '' && error.message !== definition.title ? { detail: error.message } : {};
  return {
    type: problemType(code),
    title: definition.title,
    status: definition.status,
    ...detail,
    ...(context.instance === undefined ? {} : { instance: context.instance }),
    ...(context.requestId === undefined ? {} : { requestId: context.requestId }),
    code,
    ...data,
  };
}

/**
 * A domain rule's problem as the oRPC error to throw: `throw new ORPCError(e.code, e)`. Its fields become the
 * problem's extension members.
 */
export function problemFromDomain(problem: DomainProblem): {
  readonly code: ProblemCode;
  readonly status: number;
  readonly message: string;
  readonly data: Readonly<Record<string, unknown>>;
} {
  const { code, ...data } = problem;
  const definition: ProblemDefinition = PROBLEMS[code];
  return { code, status: definition.status, message: definition.title, data };
}

export function isProblemCode(value: string): value is ProblemCode {
  return (PROBLEM_CODES as readonly string[]).includes(value);
}
