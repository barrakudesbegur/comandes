import {
  adjustedCount,
  MAX_STOCK_COUNT,
  showsVariants,
  withStockAvailability,
  type MenuEntryId,
  type StockItemId,
} from '@comandes/domain';

import type { MenuEntry, StockItem } from '@/api';

/**
 * The «Estoc» screen's rules, free of React Native (unit tested in test/manage-stock.test.ts): where each stock item is
 * sold, how a change looks before the server answers, and how a burst of ± taps becomes one change.
 */

// Where an item is sold -------------------------------------------------------------------------------------------

export interface StockUse {
  readonly entryId: MenuEntryId;
  /** «Refresc · Nestea» for a variant (just «Aigua» when the entry has one), «Combinat · Nestea» for an option. */
  readonly label: string;
  readonly kind: 'variant' | 'option';
  /** Units of the item each one takes. Usually 1. */
  readonly quantity: number;
  /** Its drawing (the variant's or the option's, else the entry's): the item's sticker on «Estoc». */
  readonly illustration?: { readonly url: string };
}

/** Every variant and option linked to a stock item, per item, in the menu's order. */
export function stockUses(entries: readonly MenuEntry[]): ReadonlyMap<StockItemId, readonly StockUse[]> {
  const uses = new Map<StockItemId, StockUse[]>();
  const add = (stockItemId: StockItemId, use: StockUse): void => {
    const list = uses.get(stockItemId) ?? [];
    list.push(use);
    uses.set(stockItemId, list);
  };
  const ordered = [...entries].sort((a, b) => a.sortOrder - b.sortOrder);
  for (const entry of ordered) {
    for (const variant of entry.variants) {
      if (variant.stockLink === undefined) continue;
      const illustration = variant.illustration ?? entry.illustration;
      add(variant.stockLink.stockItemId, {
        entryId: entry.id,
        label: showsVariants(entry) ? `${entry.name} · ${variant.name}` : entry.name,
        kind: 'variant',
        quantity: variant.stockLink.quantity,
        ...(illustration === undefined ? {} : { illustration }),
      });
    }
    for (const group of entry.optionGroups) {
      for (const option of group.options) {
        if (option.stockLink === undefined) continue;
        const illustration = option.illustration ?? entry.illustration;
        add(option.stockLink.stockItemId, {
          entryId: entry.id,
          label: `${entry.name} · ${option.name}`,
          kind: 'option',
          quantity: option.stockLink.quantity,
          ...(illustration === undefined ? {} : { illustration }),
        });
      }
    }
  }
  return uses;
}

// Changes before the server answers --------------------------------------------------------------------------------

/**
 * Optimistic copies bump `version` by one, as the server will: a sale announced with that same version meanwhile
 * doesn't undo the change on screen (live-apply.ts › `mergeStockItem`), and the answer replaces it.
 */
function bumped(item: StockItem, at: string): Pick<StockItem, 'version' | 'updatedAt'> {
  return { version: item.version + 1, updatedAt: at };
}

/** ± on a counted item, never below 0 (the server's `adjustedCount`). An item with no count stays as it is. */
export function withAdjustedCount(item: StockItem, delta: number, at: string): StockItem {
  if (item.remaining === undefined || delta === 0) return item;
  return { ...item, remaining: adjustedCount(item.remaining, delta), ...bumped(item, at) };
}

/** A count set by hand (`null` stops counting). The first count it's given becomes `initial` («de 25»). */
export function withCount(item: StockItem, remaining: number | null, at: string): StockItem {
  const { remaining: _remaining, ...rest } = item;
  if (remaining === null) return { ...rest, ...bumped(item, at) };
  return { ...rest, remaining, ...(item.initial === undefined ? { initial: remaining } : {}), ...bumped(item, at) };
}

/** A new item as the server will make it, until it answers. */
export function newStockItem(
  id: StockItemId,
  input: { readonly name: string; readonly remaining?: number },
  at: string,
): StockItem {
  return {
    id,
    name: input.name,
    ...(input.remaining === undefined ? {} : { remaining: input.remaining, initial: input.remaining }),
    version: 1,
    updatedAt: at,
  };
}

/** The list with one item replaced (or added), by name as the API sorts it. */
export function putStockItem(items: readonly StockItem[], item: StockItem): StockItem[] {
  const next = [...items.filter((candidate) => candidate.id !== item.id), item];
  next.sort((a, b) => a.name.localeCompare(b.name, 'ca'));
  return next;
}

/**
 * The entries linked to the touched items, shown again with the domain's rule (`withStockAvailability`): what the
 * menu shows changes with the count at once («Queden 3», «Esgotat»). Entries not linked keep their identity.
 */
export function withStockOnEntries<E extends MenuEntry>(
  entries: readonly E[],
  items: readonly StockItem[],
  touched: ReadonlySet<StockItemId>,
): E[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return entries.map((entry) => {
    const linked =
      entry.variants.some((variant) => variant.stockLink !== undefined && touched.has(variant.stockLink.stockItemId)) ||
      entry.optionGroups.some((group) =>
        group.options.some((option) => option.stockLink !== undefined && touched.has(option.stockLink.stockItemId)),
      );
    return linked ? withStockAvailability(entry, (id) => byId.get(id)) : entry;
  });
}

// The count field ----------------------------------------------------------------------------------------------------

/** What the count field holds as a count: digits only, 0 to the maximum. Empty or anything else: undefined. */
export function parseCount(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^\d{1,6}$/u.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return value <= MAX_STOCK_COUNT ? value : undefined;
}

// A burst of ± taps --------------------------------------------------------------------------------------------------

/**
 * Taps on one item not sent yet. `delta` is still collecting; `sending` was handed over to be sent: while its PIN is
 * being asked (`guarding`) it always counts, and once sent it counts until the cache moves past `fromVersion`
 * (the change's optimistic copy, or anything newer, has the count then).
 */
export interface PendingTaps {
  readonly delta: number;
  readonly sending?:
    | { readonly phase: 'guarding'; readonly delta: number }
    | { readonly phase: 'sent'; readonly delta: number; readonly fromVersion: number };
}

/** The count the screen shows: the cached one plus the taps not in it yet. Undefined for an item with no count. */
export function shownCount(item: StockItem, pending: PendingTaps | undefined): number | undefined {
  if (item.remaining === undefined) return undefined;
  const sending = pending?.sending;
  const inFlight =
    sending === undefined
      ? 0
      : sending.phase === 'guarding' || sending.fromVersion === item.version
        ? sending.delta
        : 0;
  return adjustedCount(item.remaining, inFlight + (pending?.delta ?? 0));
}

/** How long after the last tap a burst is sent: a run of taps is one change, so a shared tablet asks one PIN. */
export const BURST_IDLE_MS = 1000;

/**
 * Gathers ± taps per item and hands each burst over once taps stop for `idleMs`: one `adjust` with the summed delta,
 * one Idempotency-Key, and on a shared tablet one PIN. The screen shows `shownCount` meanwhile.
 *
 *     const burst = new TapBurst({ onFlush: (id, delta) => void send(id, delta) });
 *     burst.tap(id, +1, shown);      // the count shown before the tap
 *     // …1 s later: onFlush(id, 3); then burst.sent(id, version) or burst.dropSending(id)
 */
export class TapBurst {
  private readonly idleMs: number;
  private readonly onFlush: (stockItemId: StockItemId, delta: number) => void;
  private readonly pending = new Map<StockItemId, PendingTaps>();
  private readonly handles = new Map<StockItemId, ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<() => void>();
  private snapshot: ReadonlyMap<StockItemId, PendingTaps> = new Map();

  constructor(options: {
    readonly onFlush: (stockItemId: StockItemId, delta: number) => void;
    readonly idleMs?: number;
  }) {
    this.onFlush = options.onFlush;
    this.idleMs = options.idleMs ?? BURST_IDLE_MS;
  }

  /**
   * One tap of `step` (+1 or −1) on an item showing `shown` now. Returns the count it shows after, or undefined when
   * the tap changed nothing (already 0, or at the maximum).
   */
  tap(stockItemId: StockItemId, step: number, shown: number): number | undefined {
    const next = shown + step;
    if (next < 0 || next > MAX_STOCK_COUNT || step === 0) return undefined;
    const current = this.pending.get(stockItemId);
    this.set(stockItemId, { ...current, delta: (current?.delta ?? 0) + step });
    this.arm(stockItemId);
    return next;
  }

  /** The taps on an item not in the cache yet. */
  pendingFor(stockItemId: StockItemId): PendingTaps | undefined {
    return this.snapshot.get(stockItemId);
  }

  /** The taps on every item, as a stable value for `useSyncExternalStore`. */
  readonly read = (): ReadonlyMap<StockItemId, PendingTaps> => this.snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Hands an item's taps over now (or every item's): leaving the screen, or setting the count by hand. */
  flush(stockItemId?: StockItemId): void {
    const ids = stockItemId === undefined ? [...this.pending.keys()] : [stockItemId];
    for (const id of ids) this.handOver(id);
  }

  /** Forgets an item's taps not handed over yet (the count was typed instead). */
  discard(stockItemId: StockItemId): void {
    this.disarm(stockItemId);
    const current = this.pending.get(stockItemId);
    if (current === undefined) return;
    this.set(stockItemId, current.sending === undefined ? undefined : { delta: 0, sending: current.sending });
  }

  /** The handed-over taps went out as a change made on the item at `fromVersion`. */
  sent(stockItemId: StockItemId, fromVersion: number): void {
    const current = this.pending.get(stockItemId);
    if (current?.sending?.phase !== 'guarding') return;
    this.set(stockItemId, {
      delta: current.delta,
      sending: { phase: 'sent', delta: current.sending.delta, fromVersion },
    });
    if (current.delta !== 0) this.arm(stockItemId);
  }

  /** The handed-over taps won't be sent (no PIN): the count goes back. */
  dropSending(stockItemId: StockItemId): void {
    const current = this.pending.get(stockItemId);
    if (current === undefined) return;
    this.set(stockItemId, current.delta === 0 ? undefined : { delta: current.delta });
    if (current.delta !== 0) this.arm(stockItemId);
  }

  /** Stops the timers. Taps not handed over are lost: call `flush()` first to keep them. */
  dispose(): void {
    for (const handle of this.handles.values()) clearTimeout(handle);
    this.handles.clear();
  }

  private handOver(stockItemId: StockItemId): void {
    this.disarm(stockItemId);
    const current = this.pending.get(stockItemId);
    if (current === undefined || current.delta === 0) return;
    // One change at a time per item: while the last one's PIN is asked, taps keep collecting.
    if (current.sending?.phase === 'guarding') return;
    this.set(stockItemId, { delta: 0, sending: { phase: 'guarding', delta: current.delta } });
    this.onFlush(stockItemId, current.delta);
  }

  private arm(stockItemId: StockItemId): void {
    this.disarm(stockItemId);
    this.handles.set(
      stockItemId,
      setTimeout(() => {
        this.handles.delete(stockItemId);
        this.handOver(stockItemId);
      }, this.idleMs),
    );
  }

  private disarm(stockItemId: StockItemId): void {
    const handle = this.handles.get(stockItemId);
    if (handle === undefined) return;
    clearTimeout(handle);
    this.handles.delete(stockItemId);
  }

  private set(stockItemId: StockItemId, value: PendingTaps | undefined): void {
    if (value === undefined) this.pending.delete(stockItemId);
    else this.pending.set(stockItemId, value);
    this.snapshot = new Map(this.pending);
    for (const listener of this.listeners) listener();
  }
}
