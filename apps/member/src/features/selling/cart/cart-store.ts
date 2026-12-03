import { useSyncExternalStore } from 'react';
import { z } from 'zod';

import { Illustration, MenuEntryId, NonNegativeCents, OptionId, PositiveCents, VariantId } from '@comandes/contract';
import { MAX_LINE_QUANTITY, type Cents } from '@comandes/domain';

import { readJson, writeJson } from '@/platform/storage';

import { addLine, cartCount, decrementLine, incrementLine, removeLine, type CartLine } from './cart.ts';

/**
 * Carts by scope: the phone's Nova (`nova:<eventId>`), a bar tablet's Venda (`bar:<stationId>`), so they never mix.
 * Each is kept in MMKV as it changes, so a cart survives the app being killed mid-order, and read back through Zod
 * (storage is a boundary). Adding is synchronous: the cart bar bumps in the same frame as the tap.
 */
const StoredLine = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('menuEntry'),
    key: z.string(),
    menuEntryId: MenuEntryId,
    variantId: VariantId,
    optionIds: z.array(OptionId),
    quantity: z.int().min(1).max(MAX_LINE_QUANTITY),
    note: z.string().exactOptional(),
    lineName: z.object({ one: z.string(), other: z.string() }).exactOptional(),
    /** Carts kept before line names (ADR 0011) have only the product's name. */
    name: z.string().exactOptional(),
    detail: z.string(),
    unitCents: NonNegativeCents,
    /** Carts kept before price labels (ADR 0013) have none: the menu gives them theirs (`followMenu`). */
    priceLabel: z.string().exactOptional(),
    illustration: Illustration.exactOptional(),
    alcohol: z.boolean(),
  }),
  z.object({
    kind: z.literal('customAmount'),
    key: z.string(),
    description: z.string(),
    amountCents: PositiveCents,
    quantity: z.literal(1),
  }),
]);

/** A cart line as the app holds it: one kept before line names is called by its product's name until it's ordered. */
function fromStored(line: z.infer<typeof StoredLine>): CartLine | undefined {
  if (line.kind === 'customAmount') return line;
  const { name, lineName, ...rest } = line;
  const named = lineName ?? (name === undefined ? undefined : { one: name, other: name });
  return named === undefined ? undefined : { ...rest, lineName: named };
}

const StoredCart = z.array(StoredLine).transform((lines) => lines.flatMap((line) => fromStored(line) ?? []));

const EMPTY: readonly CartLine[] = [];
const carts = new Map<string, readonly CartLine[]>();
const listeners = new Map<string, Set<() => void>>();

function storageKey(scope: string): string {
  return `selling.cart.${scope}`;
}

function read(scope: string): readonly CartLine[] {
  const cached = carts.get(scope);
  if (cached !== undefined) return cached;
  const stored = readJson(storageKey(scope), StoredCart) ?? EMPTY;
  carts.set(scope, stored);
  return stored;
}

function write(scope: string, lines: readonly CartLine[]): void {
  carts.set(scope, lines);
  writeJson(storageKey(scope), lines);
  for (const listener of listeners.get(scope) ?? []) listener();
}

function subscribe(scope: string, listener: () => void): () => void {
  let set = listeners.get(scope);
  if (set === undefined) {
    set = new Set();
    listeners.set(scope, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

export interface Cart {
  readonly lines: readonly CartLine[];
  readonly count: number;
  readonly add: (line: CartLine) => void;
  readonly increment: (key: string) => void;
  readonly decrement: (key: string) => void;
  readonly remove: (key: string) => void;
  readonly clear: () => void;
  /** Puts lines back, e.g. after «Desfer» on a cleared cart. */
  readonly replace: (lines: readonly CartLine[]) => void;
}

/** The cart of one scope. The total comes from `priceCart` against the current menu (useSaleTotals). */
export function useCart(scope: string): Cart {
  const lines = useSyncExternalStore(
    (listener) => subscribe(scope, listener),
    () => read(scope),
    () => read(scope),
  );
  return {
    lines,
    count: cartCount(lines),
    add: (line) => {
      write(scope, addLine(read(scope), line));
    },
    increment: (key) => {
      write(scope, incrementLine(read(scope), key));
    },
    decrement: (key) => {
      write(scope, decrementLine(read(scope), key));
    },
    remove: (key) => {
      write(scope, removeLine(read(scope), key));
    },
    clear: () => {
      write(scope, EMPTY);
    },
    replace: (next) => {
      write(scope, next);
    },
  };
}

/** Totals in cents are recomputed from the menu; this is just the type the components pass around. */
export type CartTotal = Cents;
