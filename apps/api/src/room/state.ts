import { z } from 'zod';

import {
  AskCashAmount,
  Category,
  Collaborator,
  CustomerOrdering,
  Event,
  EventStatus as EventStatusSchema,
  MenuBoards,
  MenuEntry,
  Organization,
  PayFirst,
  PaymentProvider,
  Station,
  StockItem,
} from '@comandes/contract';
import {
  type CollaboratorId,
  DEFAULT_ASK_CASH_AMOUNT,
  DEFAULT_PAY_FIRST,
  type EventId,
  type EventStatus,
  type MenuEntryId,
  parseId,
  type StationId,
  type StockItemId,
  withoutStockAvailability,
} from '@comandes/domain';

import { MIGRATIONS } from './schema.ts';
import { docColumn, type RoomSql } from './sql.ts';

/**
 * What the room keeps in memory between requests, loaded once when it wakes (rooms are evicted when idle, and their
 * hibernated sockets survive that). Writes go through these methods, which update SQLite and the cache together,
 * inside the command's transaction: a failed command throws, SQLite rolls back, and the room drops its caches.
 */

/**
 * The event's registry document, as the Worker keeps it in step from D1 (everything but what the room owns). A room
 * configured before `tableLinkTemplate` existed has none until the Worker syncs it again: views fill in the default.
 * `onlinePaymentProvider` is the manager's choice (absent: the default, Redsys where it's set up, else Stripe: ADR
 * 0017); views add what this environment has set up (`Event.onlinePayments`, `PublicEvent.paycomet`, `.redsys`).
 */
export const EventDoc = Event.omit({
  status: true,
  customerOrdering: true,
  seq: true,
  seller: true,
  stripe: true,
  webPush: true,
  onlinePayments: true,
  unpaidOrderLimits: true,
}).extend({
  // A room configured before ADR 0018 has none until the Worker syncs it again: the default.
  payFirst: PayFirst.default({ ...DEFAULT_PAY_FIRST }),
  // Likewise for where cash payers are asked what they'll hand over.
  askCashAmount: AskCashAmount.default(DEFAULT_ASK_CASH_AMOUNT),
  tableLinkTemplate: Event.shape.tableLinkTemplate.exactOptional(),
  onlinePaymentProvider: PaymentProvider.exactOptional(),
});
export type EventDoc = z.output<typeof EventDoc>;
export type CategoryDoc = z.output<typeof Category>;
export type MenuEntryDoc = z.output<typeof MenuEntry>;
export type StockItemDoc = z.output<typeof StockItem>;
/** A collaborator as the room stores it: what they were given (`used`) is counted from the orders when shown. */
export const StoredCollaborator = Collaborator.omit({ used: true });
export type CollaboratorDoc = z.output<typeof StoredCollaborator>;
/**
 * A station as the room stores it. `prepares` came later: a station stored before it prepares, as every station did
 * then.
 */
export const StoredStation = Station.extend({ prepares: z.boolean().default(true) });
export type StationDoc = z.output<typeof StoredStation>;
export type OrganizationDoc = z.output<typeof Organization>;
export type CustomerOrderingState = z.output<typeof CustomerOrdering>;

const MetaRow = z.object({ key: z.string(), value: z.string() });
const LogHeadRow = z.object({ last_seq: z.int().nullable() });

const META_SCHEMAS = {
  boards: MenuBoards,
  schema: z.int().min(0),
  eventId: z.string(),
  event: EventDoc,
  status: EventStatusSchema,
  customerOrdering: CustomerOrdering,
  organization: Organization,
} as const;
type MetaKey = keyof typeof META_SCHEMAS;
type MetaValue<K extends MetaKey> = z.output<(typeof META_SCHEMAS)[K]>;

export class RoomState {
  readonly #meta = new Map<MetaKey, unknown>();
  #lastSeq = 0;
  #entries: Map<MenuEntryId, MenuEntryDoc> | undefined;
  #categories: Map<string, CategoryDoc> | undefined;
  #stations: Map<StationId, StationDoc> | undefined;
  #stockItems: Map<StockItemId, StockItemDoc> | undefined;
  #collaborators: Map<CollaboratorId, CollaboratorDoc> | undefined;
  readonly #memos = new Map<string, unknown>();

  readonly sql: RoomSql;

  constructor(sql: RoomSql) {
    this.sql = sql;
  }

  /** Creates or upgrades the tables, then loads meta. Called once when the room wakes. */
  load(): void {
    const exists = this.sql.exec(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'`).length > 0;
    let version = 0;
    if (exists) {
      const row = this.sql.one(MetaRow, `SELECT key, value FROM meta WHERE key = 'schema'`);
      version = row === undefined ? 0 : Number(row.value);
    }
    for (const [index, statements] of MIGRATIONS.entries()) {
      if (index < version) continue;
      for (const statement of statements) this.sql.exec(statement);
      this.sql.exec(
        `INSERT INTO meta (key, value) VALUES ('schema', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        String(index + 1),
      );
    }
    this.reload();
  }

  /** Drops every cache and reads meta and the log head again (after a rolled-back command). */
  reload(): void {
    this.#meta.clear();
    for (const row of this.sql.all(MetaRow, 'SELECT key, value FROM meta')) {
      if (!(row.key in META_SCHEMAS)) continue;
      const key = row.key as MetaKey; // Checked just above: a key of META_SCHEMAS.
      const parsed = META_SCHEMAS[key].safeParse(JSON.parse(row.value));
      if (parsed.success) this.#meta.set(key, parsed.data);
      else console.error('A room meta value does not match its schema', { key, issues: parsed.error.issues });
    }
    this.#lastSeq = this.sql.one(LogHeadRow, 'SELECT max(last_seq) AS last_seq FROM log')?.last_seq ?? 0;
    this.#entries = undefined;
    this.#categories = undefined;
    this.#stations = undefined;
    this.#stockItems = undefined;
    this.#collaborators = undefined;
    this.#memos.clear();
  }

  /**
   * A cache of the caller's own, dropped whenever the room reloads (after a rolled-back command, and when the room
   * wakes). W2 keeps the event's orders here. Keys are module-scoped names, e.g. `orders`.
   */
  memo<T>(key: string, create: () => T): T {
    if (this.#memos.has(key)) return this.#memos.get(key) as T; // Stored by this method from `create()` under this key.
    const value = create();
    this.#memos.set(key, value);
    return value;
  }

  meta<K extends MetaKey>(key: K): MetaValue<K> | undefined {
    return this.#meta.get(key) as MetaValue<K> | undefined; // Every value in #meta was parsed with META_SCHEMAS[key].
  }

  setMeta<K extends MetaKey>(key: K, value: MetaValue<K>): void {
    this.sql.exec(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      key,
      JSON.stringify(value),
    );
    this.#meta.set(key, value);
  }

  /** Whether the Worker has set this room up for an event (`event.configure`). */
  get configured(): boolean {
    return this.#meta.has('event');
  }

  get eventId(): EventId {
    const id = parseId('event', this.meta('eventId'));
    if (id === undefined) throw new Error('This room has no event yet');
    return id;
  }

  get status(): EventStatus {
    return this.meta('status') ?? 'draft';
  }

  get customerOrdering(): CustomerOrderingState {
    return this.meta('customerOrdering') ?? { paused: false };
  }

  get event(): EventDoc {
    const event = this.meta('event');
    if (event === undefined) throw new Error('This room has no event yet');
    return event;
  }

  get lastSeq(): number {
    return this.#lastSeq;
  }

  /** Called by the log as it appends. */
  advanceSeq(seq: number): void {
    this.#lastSeq = seq;
  }

  // Menu ---------------------------------------------------------------------------------------------------------

  entries(): Map<MenuEntryId, MenuEntryDoc> {
    if (this.#entries === undefined) {
      const rows = this.sql.all(z.object({ doc: docColumn(MenuEntry) }), 'SELECT doc FROM menu_entries');
      this.#entries = new Map(rows.map((row) => [row.doc.id, row.doc]));
    }
    return this.#entries;
  }

  entry(id: MenuEntryId): MenuEntryDoc | undefined {
    return this.entries().get(id);
  }

  putEntry(value: MenuEntryDoc): void {
    // Suggestions and the stock-derived `soldOut` and `remaining` are worked out when the entry is read (views.ts ›
    // entryView), never stored.
    const { suggestions: _suggestions, ...entry } = withoutStockAvailability(value);
    this.sql.exec(
      'INSERT INTO menu_entries (id, doc) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc',
      entry.id,
      JSON.stringify(entry),
    );
    this.entries().set(entry.id, entry);
  }

  removeEntry(id: MenuEntryId): void {
    this.sql.exec('DELETE FROM menu_entries WHERE id = ?', id);
    this.entries().delete(id);
  }

  categories(): Map<string, CategoryDoc> {
    if (this.#categories === undefined) {
      const rows = this.sql.all(z.object({ doc: docColumn(Category) }), 'SELECT doc FROM categories');
      this.#categories = new Map(rows.map((row) => [row.doc.id, row.doc]));
    }
    return this.#categories;
  }

  putCategory(category: CategoryDoc): void {
    const current = this.categories().get(category.id);
    if (current !== undefined && JSON.stringify(current) === JSON.stringify(category)) return;
    this.sql.exec(
      'INSERT INTO categories (id, doc) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc',
      category.id,
      JSON.stringify(category),
    );
    this.categories().set(category.id, category);
  }

  // Stock items ----------------------------------------------------------------------------------------------------

  stockItems(): Map<StockItemId, StockItemDoc> {
    if (this.#stockItems === undefined) {
      const rows = this.sql.all(z.object({ doc: docColumn(StockItem) }), 'SELECT doc FROM stock_items');
      this.#stockItems = new Map(rows.map((row) => [row.doc.id, row.doc]));
    }
    return this.#stockItems;
  }

  stockItem(id: StockItemId): StockItemDoc | undefined {
    return this.stockItems().get(id);
  }

  /** One row. Callers write each item once per command (features/stock/items.ts › writeStockItems). */
  putStockItem(item: StockItemDoc): void {
    this.sql.exec(
      'INSERT INTO stock_items (id, doc) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc',
      item.id,
      JSON.stringify(item),
    );
    this.stockItems().set(item.id, item);
  }

  // Collaborators --------------------------------------------------------------------------------------------------

  collaborators(): Map<CollaboratorId, CollaboratorDoc> {
    if (this.#collaborators === undefined) {
      const rows = this.sql.all(z.object({ doc: docColumn(StoredCollaborator) }), 'SELECT doc FROM collaborators');
      this.#collaborators = new Map(rows.map((row) => [row.doc.id, row.doc]));
    }
    return this.#collaborators;
  }

  collaborator(id: CollaboratorId): CollaboratorDoc | undefined {
    return this.collaborators().get(id);
  }

  putCollaborator(collaborator: CollaboratorDoc): void {
    this.sql.exec(
      'INSERT INTO collaborators (id, doc) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc',
      collaborator.id,
      JSON.stringify(collaborator),
    );
    this.collaborators().set(collaborator.id, collaborator);
  }

  removeCollaborator(id: CollaboratorId): void {
    this.sql.exec('DELETE FROM collaborators WHERE id = ?', id);
    this.collaborators().delete(id);
  }

  // Stations -------------------------------------------------------------------------------------------------------

  stations(): Map<StationId, StationDoc> {
    if (this.#stations === undefined) {
      const rows = this.sql.all(z.object({ doc: docColumn(StoredStation) }), 'SELECT doc FROM stations');
      this.#stations = new Map(rows.map((row) => [row.doc.id, row.doc]));
    }
    return this.#stations;
  }

  removeStation(id: StationId): void {
    this.sql.exec('DELETE FROM stations WHERE id = ?', id);
    this.stations().delete(id);
  }

  putStation(station: StationDoc): void {
    this.sql.exec(
      'INSERT INTO stations (id, doc) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc',
      station.id,
      JSON.stringify(station),
    );
    this.stations().set(station.id, station);
  }
}
