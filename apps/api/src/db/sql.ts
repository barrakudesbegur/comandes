import { z } from 'zod';

/**
 * Typed D1 queries without an ORM (docs/plan.md › Decisions log): plain SQL, bound parameters, and a Zod schema
 * for every row that comes back, so storage reads are validated like any other boundary. A row that doesn't match
 * is a bug or a missing migration, so it throws.
 */

export type SqlValue = string | number | null;

export class RowError extends Error {
  override readonly name = 'RowError';
}

function parseRow<T>(schema: z.ZodType<T>, row: unknown, sql: string): T {
  const parsed = schema.safeParse(row);
  if (!parsed.success) {
    throw new RowError(`A row doesn't match its schema (${sql.slice(0, 60)}…): ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

/** A prepared statement with its parameters bound, ready to run alone or in a batch. */
export function statement(db: D1Database, sql: string, params: readonly SqlValue[] = []): D1PreparedStatement {
  return db.prepare(sql).bind(...params);
}

export async function all<T>(
  db: D1Database,
  schema: z.ZodType<T>,
  sql: string,
  params: readonly SqlValue[] = [],
): Promise<T[]> {
  const result = await statement(db, sql, params).all();
  return result.results.map((row) => parseRow(schema, row, sql));
}

export async function first<T>(
  db: D1Database,
  schema: z.ZodType<T>,
  sql: string,
  params: readonly SqlValue[] = [],
): Promise<T | undefined> {
  const row = await statement(db, sql, params).first();
  return row === null ? undefined : parseRow(schema, row, sql);
}

/** Runs a write. Returns how many rows it changed. */
export async function run(db: D1Database, sql: string, params: readonly SqlValue[] = []): Promise<number> {
  const result = await statement(db, sql, params).run();
  return result.meta.changes;
}

/** Runs writes as one transaction (D1 batches are atomic). */
export async function batch(db: D1Database, statements: readonly D1PreparedStatement[]): Promise<void> {
  if (statements.length === 0) return;
  await db.batch([...statements]);
}

// Column helpers for row schemas ------------------------------------------------------------------------------

export const bool = z.union([z.literal(0), z.literal(1)]).transform((value) => value === 1);

export const nullableText = z
  .string()
  .nullable()
  .transform((value) => value ?? undefined);

export const nullableInt = z
  .int()
  .nullable()
  .transform((value) => value ?? undefined);

/** A JSON column, parsed and then checked with `schema`. */
export function json<T extends z.ZodType>(schema: T) {
  return z
    .string()
    .transform((text, context): unknown => {
      try {
        return JSON.parse(text);
      } catch {
        context.addIssue({ code: 'custom', message: 'Not JSON' });
        return z.NEVER;
      }
    })
    .pipe(schema);
}

export function nullableJson<T extends z.ZodType>(schema: T) {
  return z.union([z.null().transform(() => undefined), json(schema)]);
}

export function toBool(value: boolean): 0 | 1 {
  return value ? 1 : 0;
}

/** `undefined` → NULL, for optional columns. */
export function orNull<T extends SqlValue>(value: T | undefined): T | null {
  return value ?? null;
}

/** `?, ?, ?` for an IN list. */
export function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ');
}
