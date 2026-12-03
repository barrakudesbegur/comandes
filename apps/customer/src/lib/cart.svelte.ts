import type { MenuEntryId } from '@comandes/domain';

import type { MenuEntry } from './api/index.ts';
import {
  acknowledged,
  addToCart,
  type Cart,
  type CartPick,
  changeQuantity,
  parseStoredCart,
  type PricedCart,
} from './cart.ts';
import { readJson, writeJson } from './storage.ts';

/** The cart of the open event, kept on the phone so a reload or a closed tab doesn't lose it. */
class CartStore {
  lines: Cart = $state([]);
  /** Goes up on every add, so the cart bar can bump. */
  bumps = $state(0);
  #slug: string | undefined;

  load(slug: string): void {
    if (slug === this.#slug) return;
    this.#slug = slug;
    this.lines = parseStoredCart(readJson(`cart:${slug}`));
  }

  /**
   * Adds a pick, or says how many more fit (a limited entry, a stock item). `entryOf` looks up the other lines'
   * entries, which may take from the same stock items.
   */
  add(
    entry: MenuEntry,
    pick: CartPick,
    quantity: number,
    entryOf?: (menuEntryId: MenuEntryId) => MenuEntry | undefined,
  ): { readonly ok: true } | { readonly ok: false; readonly room: number } {
    const change = addToCart(this.lines, entry, pick, quantity, entryOf);
    if (!change.ok) return change;
    this.#set(change.cart);
    this.bumps += 1;
    return { ok: true };
  }

  change(
    key: string,
    delta: number,
    entry: MenuEntry | undefined,
    entryOf?: (menuEntryId: MenuEntryId) => MenuEntry | undefined,
  ): { readonly ok: true } | { readonly ok: false; readonly room: number } {
    const change = changeQuantity(this.lines, key, delta, entry, entryOf);
    if (!change.ok) return change;
    this.#set(change.cart);
    return { ok: true };
  }

  /** The lines show their prices and price labels as they are now (ADR 0013): their highlight has been seen. */
  acknowledge(priced: PricedCart): void {
    const next = acknowledged(this.lines, priced);
    if (next !== this.lines) this.#set(next);
  }

  clear(): void {
    this.#set([]);
  }

  #set(cart: Cart): void {
    this.lines = cart;
    if (this.#slug !== undefined) writeJson(`cart:${this.#slug}`, cart.length === 0 ? undefined : cart);
  }
}

export const cart = new CartStore();
