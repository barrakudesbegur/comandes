/**
 * R2 reads and writes of the JSON records (src/records.ts). Every read is parsed with zod: a record that doesn't
 * parse is a bug or a hand edit, and fails loudly (a 500 with a log line) instead of reaching a phone.
 * R2 reads through a binding are strongly consistent, so a pointer written by the release script is what the next
 * phone sees.
 */
import type { z } from 'zod';

export class StorageError extends Error {
  override readonly name = 'StorageError';
}

/** The JSON record at `key`, parsed; `undefined` if there's none. */
export async function readRecord<T>(bucket: R2Bucket, key: string, schema: z.ZodType<T>): Promise<T | undefined> {
  const object = await bucket.get(key);
  if (object === null) return undefined;
  const text = await object.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new StorageError(`${key} is not JSON.`);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new StorageError(`${key} doesn't match its schema: ${parsed.error.message}`);
  return parsed.data;
}

export async function writeRecord(
  bucket: R2Bucket,
  key: string,
  value: unknown,
  customMetadata?: Record<string, string>,
): Promise<void> {
  await bucket.put(key, JSON.stringify(value), {
    httpMetadata: { contentType: 'application/json' },
    ...(customMetadata === undefined ? {} : { customMetadata }),
  });
}

export async function exists(bucket: R2Bucket, key: string): Promise<boolean> {
  return (await bucket.head(key)) !== null;
}

/** Which of `keys` aren't in the bucket (checked in parallel). */
export async function missing(bucket: R2Bucket, keys: readonly string[]): Promise<string[]> {
  const found = await Promise.all(keys.map((key) => exists(bucket, key)));
  return keys.filter((_, index) => found[index] !== true);
}

/**
 * The newest `limit` records under `prefix`, newest first by the `sortKey` custom metadata (an ISO time written with
 * the record), read in parallel. Keys are ids, not times, so the whole prefix is listed: a few hundred records at most.
 */
export async function newestRecords<T>(
  bucket: R2Bucket,
  prefix: string,
  sortKey: string,
  limit: number,
  schema: z.ZodType<T>,
): Promise<Awaited<T>[]> {
  const listed: { key: string; time: number }[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({
      prefix,
      include: ['customMetadata'],
      ...(cursor === undefined ? {} : { cursor }),
    });
    for (const object of page.objects) {
      const time = Date.parse(object.customMetadata?.[sortKey] ?? '');
      listed.push({ key: object.key, time: Number.isNaN(time) ? 0 : time });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);

  listed.sort((a, b) => (a.time === b.time ? a.key.localeCompare(b.key) : b.time - a.time));
  const records = await Promise.all(listed.slice(0, limit).map(({ key }) => readRecord(bucket, key, schema)));
  return records.filter((record): record is Awaited<T> => record !== undefined);
}
