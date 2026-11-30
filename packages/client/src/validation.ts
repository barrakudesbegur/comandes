import { z } from 'zod';

import { isRecord } from './util.ts';

/**
 * Checking what the API sends against the contract, so that an API that grows doesn't break the apps already on
 * people's phones (comandes adds enum values, union members and fields within /v1).
 *
 * - **`lenient`** (the default): something that doesn't match is still returned, parsed wherever it can be, and the
 *   mismatch goes to `onValidationIssue` (and to the console in dev builds). Nothing throws.
 *   - A value of a `z.enum` that this version doesn't know comes through as it is, typed `OrderStatus |
 *     UnknownString`: compare it with the known values, and handle the rest as "something newer".
 *   - A member of a discriminated union that it doesn't know comes through as `{ type: 'unknown', raw }` (with that
 *     union's own discriminator: `{ kind: 'unknown', raw }` for a handover), typed `UnknownMember<'type'>`. `raw` is
 *     the value as it came. Because `'unknown'` is a literal, `switch (event.type)` still narrows every known
 *     member to its own fields.
 *   - Anything else that doesn't match (a malformed id, a missing field) is kept as it came. Its type isn't widened:
 *     only enums and discriminated unions are, as they're what the API grows.
 * - **`strict`**: a response that doesn't match throws `ComandesResponseError`, as before. For tests and CI.
 *
 * `Lenient<typeof Schema>` is the type of what a lenient check returns for a schema. The public types (`Order`,
 * `StreamEvent`, `ComandesOutputs`…) are built with it.
 */

export type ValidationMode = 'lenient' | 'strict';

/** One place where a value doesn't match its schema. */
export interface ContractIssue {
  readonly message: string;
  /** Where in the value: `['lines', 0, 'kind']`. Empty for the value itself. */
  readonly path: readonly PropertyKey[];
}

/** What `onValidationIssue` gets: something the API sent doesn't match this version's contract. */
export interface ValidationIssue {
  /**
   * What it was: a procedure (`orders.get`), a stream (`streams.customerOrders`), the member socket (`live`), an error
   * response (`problem`) or a webhook (`webhook`).
   */
  readonly source: string;
  readonly issues: readonly ContractIssue[];
  /** The value as it came, before anything was repaired. */
  readonly received: unknown;
}

export interface ValidationSettings {
  readonly mode: ValidationMode;
  /** Tells the app: the hook, and the console in dev builds. */
  readonly report: (issue: ValidationIssue) => void;
}

/**
 * A string this version doesn't know yet: a newer API added it. `OrderStatus | UnknownString` still autocompletes
 * the known values and narrows on them; it just admits that others may come.
 */
export type UnknownString = string & Record<never, never>;

/**
 * A member of a discriminated union that this version doesn't know (a newer API added it): `{ type: 'unknown', raw }`,
 * with the union's own discriminator. `raw` is the value as it came.
 */
export type UnknownMember<D extends string> = Readonly<Record<D, 'unknown'>> & { readonly raw: unknown };

/**
 * What the schema `S` parses to exactly: `z.output<S>`. To go from a lenient value to it, parse it again with the
 * contract's schema (`@comandes/client/contract`): `Order.safeParse(order)` succeeds for everything this version
 * knows, and fails for an unknown value or member, which the app then handles as "something newer".
 */
export type Strict<S extends z.ZodType> = z.output<S>;

/** What a lenient check returns for a Zod schema `S`: its output, with enums and discriminated unions widened. */
export type Lenient<S> = S extends z.ZodEnum
  ? z.output<S> | UnknownString
  : S extends z.ZodDiscriminatedUnion<infer Options, infer Disc>
    ? LenientMembers<Options, Disc> | UnknownMember<Disc>
    : S extends z.ZodUnion<infer Options>
      ? Lenient<Options[number]>
      : S extends z.ZodObject
        ? LenientObject<S, never>
        : S extends z.ZodArray<infer Element>
          ? Lenient<Element>[]
          : S extends z.ZodExactOptional<infer Inner>
            ? Lenient<Inner>
            : S extends z.ZodOptional<infer Inner>
              ? Lenient<Inner> | undefined
              : S extends z.ZodNullable<infer Inner>
                ? Lenient<Inner> | null
                : S extends z.ZodDefault<infer Inner>
                  ? Exclude<Lenient<Inner>, undefined>
                  : S extends z.ZodReadonly<infer Inner>
                    ? Readonly<Lenient<Inner>>
                    : S extends z.ZodLazy<infer Inner>
                      ? Lenient<Inner>
                      : S extends z.ZodRecord<infer _Key, infer Value>
                        ? { [K in keyof z.output<S>]: Lenient<Value> }
                        : z.output<S>;

/**
 * An object's output, field by field. Mapped over `z.output<S>`, so optional and exact-optional fields stay as they
 * are. `Keep` is a discriminated union's discriminator, which stays exactly as declared so that it narrows. The shape
 * is read from `S['shape']`: inferring it from `ZodObject<infer Shape>` goes wrong for shapes built by intersection.
 */
type LenientObject<S, Keep extends PropertyKey> = {
  [K in keyof z.output<S>]: K extends Keep
    ? z.output<S>[K]
    : K extends keyof ShapeOf<S>
      ? Lenient<ShapeOf<S>[K]>
      : z.output<S>[K];
};

type ShapeOf<S> = S extends { readonly shape: infer Shape } ? Shape : never;

/** Each member on its own (distributed: `Options` may be typed as an array of a union, as `Problem`'s is). */
type LenientMembers<Options extends readonly unknown[], Disc extends string> = LenientMember<Options[number], Disc>;

type LenientMember<Option, Disc extends string> = Option extends z.ZodObject
  ? LenientObject<Option, Disc>
  : Lenient<Option>;

// Unknown members ---------------------------------------------------------------------------------------------------

const unknownMembers = new WeakSet<object>();

/** `{ [discriminator]: 'unknown', raw }`, remembered so `isUnknownMember` can tell it from a real member. */
export function unknownMember<D extends string>(discriminator: D, raw: unknown): UnknownMember<D> {
  const member = Object.freeze({ [discriminator]: 'unknown', raw });
  unknownMembers.add(member);
  // Built just above with exactly these two keys: the discriminator, set to 'unknown', and raw.
  return member as UnknownMember<D>;
}

/** Whether a value is a member the check didn't know (see `unknownMember`), rather than one that came that way. */
export function isUnknownMember(value: unknown): boolean {
  return typeof value === 'object' && value !== null && unknownMembers.has(value);
}

// Checking ----------------------------------------------------------------------------------------------------------

export interface Checked {
  /** The parsed value; where it doesn't match, repaired as described above. */
  readonly value: unknown;
  /** Empty when it matched. */
  readonly issues: readonly ContractIssue[];
}

/**
 * Parses `value` with `schema`. When it doesn't match, returns the issues and the value repaired: parsed wherever it
 * matches, enums and union members it doesn't know kept (see above), the rest as it came. It never throws.
 */
export function checkValue(schema: z.core.$ZodType, value: unknown): Checked {
  const result = z.safeParse(schema, value);
  if (result.success) return { value: result.data, issues: [] };
  return {
    value: repairFailed(schema, value),
    issues: result.error.issues.map((issue) => ({ message: issue.message, path: issue.path })),
  };
}

function repair(schema: z.core.$ZodType, value: unknown): unknown {
  const result = z.safeParse(schema, value);
  return result.success ? result.data : repairFailed(schema, value);
}

/** The repair of a value already known not to match `schema`. */
function repairFailed(schema: z.core.$ZodType, value: unknown): unknown {
  if (schema instanceof z.core.$ZodDiscriminatedUnion) {
    const { discriminator, options } = schema._zod.def;
    const tag: unknown = isRecord(value) ? value[discriminator] : undefined;
    const option = options.find(
      (candidate) => candidate._zod.propValues?.[discriminator]?.has(primitive(tag)) === true,
    );
    return option === undefined ? unknownMember(discriminator, value) : repair(option, value);
  }
  if (schema instanceof z.core.$ZodObject) {
    if (!isRecord(value)) return value;
    const { shape, catchall } = schema._zod.def;
    const repaired: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(shape)) {
      if (Object.hasOwn(value, key)) {
        repaired[key] = repair(field, value[key]);
      } else {
        // Absent: a default fills it in; an optional field stays absent, and so does a required one (reported).
        const absent = z.safeParse(field, undefined);
        if (absent.success && absent.data !== undefined) repaired[key] = absent.data;
      }
    }
    if (catchall !== undefined && !(catchall instanceof z.core.$ZodNever)) {
      for (const [key, extra] of Object.entries(value)) {
        if (!Object.hasOwn(shape, key)) repaired[key] = repair(catchall, extra);
      }
    }
    return repaired;
  }
  if (schema instanceof z.core.$ZodArray) {
    const { element } = schema._zod.def;
    return Array.isArray(value) ? value.map((item: unknown) => repair(element, item)) : value;
  }
  if (schema instanceof z.core.$ZodRecord) {
    if (!isRecord(value)) return value;
    const { valueType } = schema._zod.def;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, repair(valueType, item)]));
  }
  if (
    schema instanceof z.core.$ZodOptional ||
    schema instanceof z.core.$ZodNullable ||
    schema instanceof z.core.$ZodDefault ||
    schema instanceof z.core.$ZodPrefault ||
    schema instanceof z.core.$ZodReadonly
  ) {
    return value === undefined || value === null ? value : repairFailed(schema._zod.def.innerType, value);
  }
  if (schema instanceof z.core.$ZodLazy) return repairFailed(schema._zod.def.getter(), value);
  if (schema instanceof z.core.$ZodPipe) return repair(schema._zod.def.in, value);
  // An enum value it doesn't know, a union none of whose options fit, a malformed id or timestamp: as it came.
  return value;
}

function primitive(value: unknown): string | number | boolean | bigint | symbol | null | undefined {
  switch (typeof value) {
    case 'string':
    case 'number':
    case 'boolean':
    case 'bigint':
    case 'symbol':
    case 'undefined':
      return value;
    default:
      return value === null ? null : undefined;
  }
}

// Reporting ---------------------------------------------------------------------------------------------------------

export interface ValidationOptions {
  readonly mode?: ValidationMode;
  readonly onIssue?: (issue: ValidationIssue) => void;
  /** Also `console.warn` each issue. */
  readonly warn?: boolean;
}

/** React Native and Expo (Metro, on native and web) set `__DEV__`. Elsewhere the app says so with `devWarnings`. */
export function isDevBuild(): boolean {
  return Reflect.get(globalThis, '__DEV__') === true;
}

export function validationSettings(options: ValidationOptions = {}): ValidationSettings {
  const warn = options.warn ?? isDevBuild();
  return {
    mode: options.mode ?? 'lenient',
    report: (issue) => {
      if (warn) {
        // eslint-disable-next-line no-console -- dev builds only: the app is behind the API, and someone should know.
        console.warn(`[@comandes/client] ${issue.source} doesn’t match the contract`, issue.issues, issue.received);
      }
      if (options.onIssue === undefined) return;
      try {
        options.onIssue(issue);
      } catch (error) {
        // The app's hook failed: that's its own bug, and it mustn't fail the response it was told about.
        queueMicrotask(() => {
          throw error;
        });
      }
    },
  };
}
