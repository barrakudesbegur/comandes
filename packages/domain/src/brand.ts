declare const brand: unique symbol;

/**
 * A nominal type: a `T` that has passed the check for `B`. Values get a brand only from the constructor or type
 * guard of their module (`cents()`, `isOrderId()`, …), never from a bare `as`.
 */
export type Brand<T, B extends string> = T & { readonly [brand]: B };
