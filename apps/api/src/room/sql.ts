import { z } from 'zod';

/**
 * The room's SQLite, with every statement's rows read and written counted (SqlStorageCursor's own counters, which
 * are what Cloudflare bills). Commands report what they wrote, so tests hold the per-command budget.
 *
 * Reads are parsed with Zod like any storage read. JSON `doc` columns are parsed by the caller's schema.
 */
export type SqlParam = string | number | null;

export class RoomSql {
  #written = 0;
  #read = 0;
  #totalWritten = 0;
  #totalRead = 0;

  readonly #sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.#sql = sql;
  }

  get rowsWritten(): number {
    return this.#written;
  }

  /** Since this object was created, never reset: the local-only stats endpoint, for the load test (load/). */
  get totals(): { readonly rowsWritten: number; readonly rowsRead: number } {
    return { rowsWritten: this.#totalWritten, rowsRead: this.#totalRead };
  }

  get rowsRead(): number {
    return this.#read;
  }

  resetCounters(): void {
    this.#written = 0;
    this.#read = 0;
  }

  /** Runs a statement and drains it. Returns the rows as SQLite gave them. */
  exec(query: string, ...params: SqlParam[]): Record<string, SqlStorageValue>[] {
    const cursor = this.#sql.exec(query, ...params);
    const rows = cursor.toArray();
    this.#written += cursor.rowsWritten;
    this.#read += cursor.rowsRead;
    this.#totalWritten += cursor.rowsWritten;
    this.#totalRead += cursor.rowsRead;
    return rows;
  }

  all<T>(schema: z.ZodType<T>, query: string, ...params: SqlParam[]): T[] {
    return this.exec(query, ...params).map((row) => {
      const parsed = schema.safeParse(row);
      if (!parsed.success) {
        throw new Error(
          `A room row doesn't match its schema (${query.slice(0, 60)}…): ${z.prettifyError(parsed.error)}`,
        );
      }
      return parsed.data;
    });
  }

  one<T>(schema: z.ZodType<T>, query: string, ...params: SqlParam[]): T | undefined {
    return this.all(schema, query, ...params)[0];
  }
}

/** A `doc` column holding JSON, parsed then checked with `schema`. */
export function docColumn<T extends z.ZodType>(schema: T) {
  return z
    .string()
    .transform((text): unknown => JSON.parse(text))
    .pipe(schema);
}
