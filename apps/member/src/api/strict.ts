import { z } from 'zod';

import type { ComandesClient, Contract } from '@comandes/client';
import {
  contract,
  Event as EventSchema,
  MemberSocketMessage as MemberSocketMessageSchema,
  Menu as MenuSchema,
  Order as OrderSchema,
  StockItem as StockItemSchema,
  Collaborator as CollaboratorSchema,
} from '@comandes/contract';

import { ApiError } from './errors.ts';
import { noteUnreadableOrder } from './outdated.ts';
import type { Collaborator, Event, MemberSocketMessage, Menu, Order, StockItem } from './types.ts';

/**
 * The member app reads the API strictly (decided with the lead, 30 Nov). `@comandes/client` returns `Lenient<…>`
 * values, so an API newer than an install never breaks it; the member app parses each of them once more, here, with
 * the contract's own schema, so features and the domain's rules only ever see `z.output` types: a member must never
 * hand over or refund an order the app only half understands.
 *
 * - A response that doesn't parse throws `ApiError('outdated')` («Actualitza l'app»).
 * - A page of a list keeps the items that parse; an order that doesn't is noted as unreadable (outdated.ts) and shown
 *   read-only.
 * - Socket messages go through `strictSocketMessage`: the parts that parse are applied, the rest noted.
 *
 * Free of React Native, so it's unit tested (test/strict.test.ts).
 */

/** oRPC types a procedure's `outputSchema` as optional; every procedure of the contract has one. */
type OutputSchemaOf<P> = P extends { readonly '~orpc': { readonly outputSchema?: infer S } } ? NonNullable<S> : never;
type StrictOutput<P> = OutputSchemaOf<P> extends z.ZodType ? z.output<OutputSchemaOf<P>> : never;
type ContractProcedureAt<G, P> = G extends keyof Contract
  ? P extends keyof Contract[G]
    ? Contract[G][P]
    : never
  : never;

/** The typed client, with every output as the contract's schema parses it (`z.output`), not widened. */
export type StrictClient = {
  readonly [G in keyof ComandesClient]: {
    readonly [P in keyof ComandesClient[G]]: ComandesClient[G][P] extends (...args: infer A) => Promise<unknown>
      ? (...args: A) => Promise<StrictOutput<ContractProcedureAt<G, P>>>
      : never;
  };
};

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A list's item schema, when the output is a page (`{ items: T[], nextCursor? }`). */
function pageItemSchema(schema: z.ZodType): z.ZodType | undefined {
  if (!(schema instanceof z.ZodObject)) return undefined;
  const items: unknown = schema.shape['items'];
  if (!(items instanceof z.ZodArray)) return undefined;
  const element: unknown = items.element;
  return element instanceof z.ZodType ? element : undefined;
}

/** Orders inside an output: `{ order }` (line commands), `{ orders }` (take), or the order itself. */
function noteOrdersIn(value: unknown): void {
  if (!isRecord(value)) return;
  if (noteUnreadableOrder(value) !== undefined) return;
  if (isRecord(value['order']) && !OrderSchema.safeParse(value['order']).success) noteUnreadableOrder(value['order']);
  const orders = value['orders'];
  if (Array.isArray(orders)) {
    for (const order of orders) if (!OrderSchema.safeParse(order).success) noteUnreadableOrder(order);
  }
}

/** One output, parsed strictly. A page keeps the items that parse. Anything else that doesn't parse is `outdated`. */
export function strictOutput(source: string, schema: z.ZodType, value: unknown): unknown {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const element = pageItemSchema(schema);
  if (element !== undefined && isRecord(value) && Array.isArray(value['items'])) {
    const items: unknown[] = [];
    for (const item of value['items']) {
      const one = element.safeParse(item);
      if (one.success) items.push(one.data);
      else noteUnreadableOrder(item);
    }
    const page = schema.safeParse({ ...value, items });
    if (page.success) return page.data;
  }
  noteOrdersIn(value);
  throw new ApiError('outdated', `${source}: the API sent something this version can't read`, {
    cause: parsed.error,
  });
}

/** A contract procedure's output schema (`procedure['~orpc'].outputSchema`). */
function outputSchemaOf(procedure: unknown): z.ZodType | undefined {
  if (typeof procedure !== 'object' || procedure === null || !('~orpc' in procedure)) return undefined;
  const definition = procedure['~orpc'];
  if (!isRecord(definition)) return undefined;
  const schema = definition['outputSchema'];
  return schema instanceof z.ZodType ? schema : undefined;
}

/** Wraps the lenient client: the same procedures, each output parsed by `strictOutput` with its contract schema. */
export function strictClient(lenient: ComandesClient): StrictClient {
  const groups: Record<string, Record<string, (...args: never[]) => Promise<unknown>>> = {};
  const lenientGroups: Readonly<Record<string, unknown>> = lenient;
  for (const [group, procedures] of Object.entries(contract)) {
    const calls = lenientGroups[group];
    if (!isRecord(calls)) continue;
    const wrapped: Record<string, (...args: never[]) => Promise<unknown>> = {};
    for (const [name, procedure] of Object.entries<unknown>(procedures)) {
      const call = calls[name];
      const schema = outputSchemaOf(procedure);
      if (typeof call !== 'function' || schema === undefined) continue;
      wrapped[name] = async (...args: never[]) => {
        const output: unknown = await Reflect.apply(call, calls, args);
        return strictOutput(`${group}.${name}`, schema, output);
      };
    }
    groups[group] = Object.freeze(wrapped);
  }
  // Built just above from the contract itself: every procedure of `lenient`, under the same group and name, with
  // its output parsed by that procedure's own output schema, which is exactly what `StrictClient` spells out.
  return Object.freeze(groups) as unknown as StrictClient;
}

// The member socket ---------------------------------------------------------------------------------------------------

/** What a socket message brings, once read strictly. */
export type StrictSocketMessage =
  /** It parsed: apply it as it is. */
  | { readonly kind: 'message'; readonly message: MemberSocketMessage }
  /** A snapshot with parts this version can't read: apply the rest; leave out what's missing. */
  | {
      readonly kind: 'partialSnapshot';
      readonly seq: number;
      readonly event: Event | undefined;
      readonly menu: Menu | undefined;
      readonly orders: readonly Order[];
      readonly stockItems: readonly StockItem[] | undefined;
      readonly collaborators: readonly Collaborator[] | undefined;
    }
  /** An order changed into something this version can't read: drop it from the caches (it's noted as unreadable). */
  | { readonly kind: 'unreadableOrder'; readonly seq: number; readonly orderId: string }
  /** Something else this version doesn't know (a new message type, a newer menu entry): only follow its `seq`. */
  | {
      readonly kind: 'skip';
      readonly seq: number | undefined;
      readonly refetch: 'menu' | 'event' | 'stockItems' | 'collaborators' | undefined;
    };

const StockItemList = z.array(StockItemSchema);
const CollaboratorList = z.array(CollaboratorSchema);

function seqOf(value: Readonly<Record<string, unknown>>): number | undefined {
  const seq = value['seq'];
  return typeof seq === 'number' && Number.isInteger(seq) && seq >= 0 ? seq : undefined;
}

export function strictSocketMessage(raw: unknown): StrictSocketMessage {
  const parsed = MemberSocketMessageSchema.safeParse(raw);
  if (parsed.success) return { kind: 'message', message: parsed.data };
  if (!isRecord(raw)) return { kind: 'skip', seq: undefined, refetch: undefined };
  const seq = seqOf(raw);
  switch (raw['type']) {
    case 'snapshot': {
      const event = EventSchema.safeParse(raw['event']);
      const menu = MenuSchema.safeParse(raw['menu']);
      // Only items that parse: one this version can't read is left out, and the screen reads the list again.
      const stockItems = raw['stockItems'] === undefined ? undefined : StockItemList.safeParse(raw['stockItems']);
      const collaborators =
        raw['collaborators'] === undefined ? undefined : CollaboratorList.safeParse(raw['collaborators']);
      const orders: Order[] = [];
      for (const order of Array.isArray(raw['orders']) ? raw['orders'] : []) {
        const one = OrderSchema.safeParse(order);
        if (one.success) orders.push(one.data);
        else noteUnreadableOrder(order);
      }
      if (seq === undefined) return { kind: 'skip', seq, refetch: undefined };
      return {
        kind: 'partialSnapshot',
        seq,
        event: event.success ? event.data : undefined,
        menu: menu.success ? menu.data : undefined,
        orders,
        stockItems: stockItems?.success === true ? stockItems.data : undefined,
        collaborators: collaborators?.success === true ? collaborators.data : undefined,
      };
    }
    case 'order.upserted': {
      const order = noteUnreadableOrder(raw['order']);
      if (order === undefined || seq === undefined) return { kind: 'skip', seq, refetch: undefined };
      return { kind: 'unreadableOrder', seq, orderId: order.id };
    }
    case 'menu.board_updated':
    case 'menu.entry_updated':
    case 'menu.entry_removed':
    case 'menu.category_updated':
      return { kind: 'skip', seq, refetch: 'menu' };
    case 'event.updated':
      return { kind: 'skip', seq, refetch: 'event' };
    case 'stock_item.updated':
      return { kind: 'skip', seq, refetch: 'stockItems' };
    case 'collaborator.updated':
    case 'collaborator.removed':
      return { kind: 'skip', seq, refetch: 'collaborators' };
    default:
      return { kind: 'skip', seq, refetch: undefined };
  }
}
