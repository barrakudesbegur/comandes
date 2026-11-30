/** Small helpers shared by the orders, payments and cash features. */

type Opt<K extends string, V> = Partial<Record<K, V>>;

/** `{ [key]: value }` when the value exists, `{}` otherwise: for optional fields under `exactOptionalPropertyTypes`. */
export function opt<K extends string, V>(key: K, value: V | undefined): Opt<K, V> {
  return (value === undefined ? {} : { [key]: value }) as Opt<K, V>; // An object with `key` only when `value` exists.
}

/** The ms timestamp of an ISO time. */
export function ms(iso: string): number {
  return Date.parse(iso);
}

/** Sorts by a string key, ascending, without locale rules (ids and ISO times sort as plain strings). */
export function byKey<T>(key: (item: T) => string): (a: T, b: T) => number {
  return (a, b) => {
    const left = key(a);
    const right = key(b);
    return left < right ? -1 : left > right ? 1 : 0;
  };
}
