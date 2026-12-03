import type { TableId } from '@comandes/domain';

import type { OrderCreateInput } from './api/index.ts';

/**
 * What the cart sends as `handover` (ADR 0014): where the customer is asked for both choices. A delivery needs it; a
 * pickup takes it when given, so a member can bring it if they don't come. A table wins over the place typed, as on
 * screen, where only one of them shows.
 */
export function handoverInput(
  kind: 'pickup' | 'delivery',
  where: { readonly destination: 'table' | 'place'; readonly tableId: TableId | undefined; readonly place: string },
): OrderCreateInput['handover'] {
  const place = where.place.trim();
  const destination =
    where.destination === 'table' && where.tableId !== undefined
      ? { kind: 'table' as const, tableId: where.tableId }
      : place === ''
        ? undefined
        : { kind: 'place' as const, place };
  if (kind === 'pickup') return destination === undefined ? { kind: 'pickup' } : { kind: 'pickup', destination };
  return { kind: 'delivery', destination: destination ?? { kind: 'place', place } };
}
