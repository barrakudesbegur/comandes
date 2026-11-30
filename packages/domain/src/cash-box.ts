import type { CashBoxKind, DeviceKind } from './enums.ts';
import type { MemberId, StationId } from './ids.ts';
import { type Cents, cents, sumCents, ZERO_CENTS } from './money.ts';

/**
 * Cash boxes (domain.md › Cash boxes): each station has a box, and so does each member who takes cash on their own
 * phone. The device picks the box. Moving cash between boxes isn't in v1.
 */

/** Which box a device's cash goes to: a shared device uses its station's box, a personal device its member's. */
export type CashBoxOwner =
  | { readonly kind: Extract<CashBoxKind, 'station'>; readonly stationId: StationId }
  | { readonly kind: Extract<CashBoxKind, 'member'>; readonly memberId: MemberId };

export function cashBoxOwnerFor(
  device:
    | { readonly kind: Extract<DeviceKind, 'shared'>; readonly stationId: StationId }
    | { readonly kind: Extract<DeviceKind, 'personal'>; readonly memberId: MemberId },
): CashBoxOwner {
  return device.kind === 'shared'
    ? { kind: 'station', stationId: device.stationId }
    : { kind: 'member', memberId: device.memberId };
}

export interface CashMovements {
  /** Optional; set when the box is first used. */
  readonly floatCents?: Cents;
  /** The amounts of the succeeded cash payments into this box (not what was tendered: the change went straight back). */
  readonly paymentsCents: Iterable<Cents>;
  /** The succeeded cash refunds out of this box. */
  readonly refundsCents: Iterable<Cents>;
}

/** expected = float + cash payments − cash refunds. */
export function expectedCash(movements: CashMovements): Cents {
  return cents(
    (movements.floatCents ?? ZERO_CENTS) + sumCents(movements.paymentsCents) - sumCents(movements.refundsCents),
  );
}

export interface CashCount {
  readonly expectedCents: Cents;
  readonly countedCents: Cents;
  /** counted − expected: negative when cash is missing, positive when there's extra. */
  readonly differenceCents: Cents;
}

export function countCash(expectedCents: Cents, countedCents: Cents): CashCount {
  return { expectedCents, countedCents, differenceCents: cents(countedCents - expectedCents) };
}
