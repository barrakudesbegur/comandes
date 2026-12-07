import type { MemberId } from '@comandes/domain';

/**
 * Who does an order change on a shared device (plan.md, 2026-11-30 · W8): the member picked at the tap, kept in the
 * mutation's persisted input and sent as `Comandes-Acting-Member`. A change queued offline by Laia is still Laia's when
 * it's sent, even if the tablet went to «Ningú» or Pau picked his name meanwhile. A personal device names nobody.
 *
 * An input persisted before the field existed has none: the client then falls back to whoever is picked when it's
 * sent (src/api/client.ts), as it always did. Pure, so it's unit tested (test/orders-acting.test.ts).
 */
export interface Acted {
  readonly actingMember?: MemberId | undefined;
}

/** A change's call options: its Idempotency-Key, its acting member when it has one, and whatever else it sends. */
export function sendAs<E extends object>(
  idempotencyKey: string,
  input: Acted,
  extra: E,
): E & { readonly idempotencyKey: string; readonly actingMember?: MemberId } {
  return {
    ...extra,
    idempotencyKey,
    ...(input.actingMember === undefined ? {} : { actingMember: input.actingMember }),
  };
}
