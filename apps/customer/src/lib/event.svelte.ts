import { Menu as MenuSchema, PublicEvent as PublicEventSchema, Tables as TablesSchema } from '@comandes/contract';
import type { TableId } from '@comandes/domain';

import {
  api,
  ApiProblem,
  type Category,
  type Menu,
  type MenuEntry,
  type PublicEvent,
  type PublicStreamEvent,
  streamEvent,
  type StreamState,
  type Tables,
} from './api/index.ts';
import type { StreamHandle } from './api/sse.ts';
import { menuNameOf } from './availability.ts';
import { withCategory } from './menu.ts';
import { applyBoardEvent, type BoardState, EMPTY_BOARD } from './ready-board.ts';
import { lastEvent, readJson, savedTable, writeJson } from './storage.ts';
import { streamReconnected } from './updater.ts';

/**
 * The event the phone is looking at: its public info, menu and tables, kept live by the public stream (ordering
 * paused, prices, stock). The last copy is kept on the phone and shown at once on the next visit, so a crowded network
 * shows the menu first and catches up after.
 */

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'notFound' | 'error';

interface Cached {
  readonly event: unknown;
  readonly menu: unknown;
  readonly tables: unknown;
}

function readCache(slug: string): { event: PublicEvent; menu: Menu; tables: Tables } | undefined {
  const cached = readJson(`event:${slug}`);
  if (typeof cached !== 'object' || cached === null) return undefined;
  const { event, menu, tables } = cached as Partial<Cached>; // An object; each part is checked just below.
  const parsedEvent = PublicEventSchema.safeParse(event);
  const parsedMenu = MenuSchema.safeParse(menu);
  const parsedTables = TablesSchema.safeParse(tables);
  if (!parsedEvent.success || !parsedMenu.success || !parsedTables.success) return undefined;
  return { event: parsedEvent.data, menu: parsedMenu.data, tables: parsedTables.data };
}

class EventSession {
  slug: string | undefined = $state();
  event: PublicEvent | undefined = $state();
  menu: Menu | undefined = $state();
  tables: Tables | undefined = $state();
  status: LoadStatus = $state('idle');
  connection: StreamState = $state('connecting');
  /** What's shown came from the phone's copy, and the network hasn't confirmed it yet. */
  stale = $state(false);
  /** The table saved from the table QR ("Canviar taula" changes it). */
  tableId: TableId | undefined = $state();
  /** The ready board, from the same public stream. */
  board: BoardState = $state(EMPTY_BOARD);

  readonly entries: ReadonlyMap<string, MenuEntry> = $derived(
    new Map((this.menu?.entries ?? []).map((e) => [e.id, e])),
  );
  readonly categories: ReadonlyMap<string, Category> = $derived(
    new Map((this.menu?.categories ?? []).map((c) => [c.id, c])),
  );
  /** Customers can place orders right now. */
  readonly orderingOpen: boolean = $derived(this.event?.status === 'open' && !this.event.customerOrdering.paused);

  #stream: StreamHandle | undefined;
  #snapshots = 0;
  #refreshTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #listeners = new Set<(event: PublicStreamEvent) => void>();

  /** Opens an event by its slug. Opening the one already open does nothing. */
  open(slug: string): void {
    if (slug === this.slug && this.status !== 'error') return;
    this.#stream?.close();
    this.slug = slug;
    this.#snapshots = 0;
    this.board = EMPTY_BOARD;
    this.tableId = savedTable.get(slug);
    lastEvent.set(slug);
    const cached = readCache(slug);
    if (cached === undefined) {
      this.event = undefined;
      this.menu = undefined;
      this.tables = undefined;
      this.status = 'loading';
    } else {
      this.event = cached.event;
      this.menu = cached.menu;
      this.tables = cached.tables;
      this.status = 'ready';
      this.stale = true;
    }
    void this.#load(slug);
  }

  retry(): void {
    if (this.slug === undefined) return;
    if (this.status !== 'ready') this.status = 'loading';
    void this.#load(this.slug);
  }

  /**
   * Reads the event's public info again. Its stream says only that the event changed (`event.updated` carries its
   * status and customer ordering), so what else changed, such as `redsys` or `paycomet` coming and going when a
   * manager switches the online provider (ADR 0015, 0017), is read here.
   */
  async refresh(): Promise<void> {
    const { slug } = this;
    if (slug === undefined) return;
    try {
      const event = await api.eventBySlug(slug);
      if (this.slug !== slug) return;
      this.event = event;
      if (this.menu !== undefined && this.tables !== undefined) {
        writeJson(`event:${slug}`, { event, menu: this.menu, tables: this.tables });
      }
    } catch {
      // The next change or snapshot tries again; a stale bank is caught by `paymentProviderChanged` anyway.
    }
  }

  /** `refresh()` after a random moment of up to 2 s, so a crowd of phones doesn't ask all at once. */
  #refreshSoon(): void {
    if (this.#refreshTimer !== undefined) return;
    this.#refreshTimer = setTimeout(
      () => {
        this.#refreshTimer = undefined;
        void this.refresh();
      },
      Math.round(Math.random() * 2000),
    );
  }

  entry(id: string): MenuEntry | undefined {
    return this.entries.get(id);
  }

  /** The name of a menu entry, variant or option, by its id: for messages such as «Ja no queda Nestea». */
  name(id: string): string | undefined {
    return menuNameOf(this.menu?.entries ?? [], id);
  }

  chooseTable(tableId: TableId | undefined): void {
    this.tableId = tableId;
    if (this.slug !== undefined) savedTable.set(this.slug, tableId);
  }

  tableLabel(tableId: string | undefined): string | undefined {
    if (tableId === undefined) return undefined;
    return this.tables?.tables.find((table) => table.id === tableId)?.label;
  }

  /** Every public stream event, for the ready board. */
  subscribe(listener: (event: PublicStreamEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async #load(slug: string): Promise<void> {
    try {
      const event = await api.eventBySlug(slug);
      if (this.slug !== slug) return;
      this.event = event;
      const [menu, tables] = await Promise.all([api.menu(event.id), api.tables(event.id)]);
      if (this.slug !== slug) return;
      this.menu = menu;
      this.tables = tables;
      // A saved table that the event no longer has (a QR from another night, a map that changed) is forgotten, so
      // the cart asks where to bring it instead of showing one place and sending a table the API refuses.
      if (this.tableId !== undefined && !tables.tables.some((table) => table.id === this.tableId)) {
        this.chooseTable(undefined);
      }
      this.status = 'ready';
      this.stale = false;
      writeJson(`event:${slug}`, { event, menu, tables });
      this.#stream?.close();
      this.#stream = streamEvent(event.id, {
        onEvent: (streamed) => {
          this.#apply(streamed);
        },
        onState: (state) => {
          // Back after a drop: a deploy drops every stream at once, so a newer build is likeliest now.
          if (state === 'open' && this.connection === 'retrying') streamReconnected();
          this.connection = state;
        },
      });
    } catch (error) {
      if (this.slug !== slug) return;
      if (error instanceof ApiProblem && error.code === 'notFound') this.status = 'notFound';
      else if (this.status !== 'ready') this.status = 'error';
    }
  }

  /** Fetches the tables again when the venue map is newer than the copy shown (labels may have changed). */
  #refreshTables(version: number): void {
    const { event, slug, tables } = this;
    if (event === undefined || slug === undefined || tables === undefined || version <= tables.version) return;
    void api
      .tables(event.id)
      .then((fresh) => {
        if (this.slug !== slug || this.tables === undefined || fresh.version <= this.tables.version) return;
        this.tables = fresh;
        if (this.tableId !== undefined && !fresh.tables.some((table) => table.id === this.tableId)) {
          this.chooseTable(undefined);
        }
        if (this.menu !== undefined) writeJson(`event:${slug}`, { event: this.event, menu: this.menu, tables: fresh });
      })
      .catch(() => undefined); // The next change or snapshot tries again.
  }

  #apply(streamed: PublicStreamEvent): void {
    const { event, menu } = this;
    this.board = applyBoardEvent(this.board, streamed);
    switch (streamed.type) {
      case 'snapshot':
        this.#snapshots += 1;
        if (event !== undefined) this.event = { ...event, ...streamed.event };
        // A later snapshot means the stream couldn't catch up from where it was: the menu may have moved too, and
        // the event's other settings (its online provider).
        if (this.#snapshots > 1 && event !== undefined) {
          void api.menu(event.id).then((fresh) => {
            this.menu = fresh;
          });
          this.#refreshSoon();
        }
        this.#refreshTables(streamed.venueMapVersion);
        break;
      case 'venue_map.updated':
        this.#refreshTables(streamed.version);
        break;
      case 'event.updated':
        if (event !== undefined) this.event = { ...event, ...streamed.event };
        this.#refreshSoon();
        break;
      case 'menu.entry_updated':
        if (menu !== undefined) {
          const exists = menu.entries.some((entry) => entry.id === streamed.entry.id);
          this.menu = {
            ...menu,
            entries: exists
              ? menu.entries.map((entry) => (entry.id === streamed.entry.id ? streamed.entry : entry))
              : [...menu.entries, streamed.entry].sort((a, b) => a.sortOrder - b.sortOrder),
          };
        }
        break;
      case 'menu.entry_removed':
        if (menu !== undefined) {
          this.menu = { ...menu, entries: menu.entries.filter((entry) => entry.id !== streamed.menuEntryId) };
        }
        break;
      case 'menu.category_updated':
        if (menu !== undefined) this.menu = withCategory(menu, streamed.category);
        break;
      case 'ready_board.updated':
        break;
    }
    for (const listener of this.#listeners) listener(streamed);
  }
}

export const session = new EventSession();
