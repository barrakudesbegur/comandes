/**
 * A nominal type: a `T` that has passed the check for `B`. Values get a brand only from the constructor or type
 * guard of their module (`cents()`, `isOrderId()`, …), never from a bare `as`.
 *
 * The key is a string, not a `unique symbol`, so that declaration emit (the published client's `.d.ts`) can name it.
 */
export type Brand<T, B extends string> = T & { readonly '~brand': B };
