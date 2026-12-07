import { useState, type ReactNode } from 'react';

import type { DeliveryDestination, EventId, MemberId } from '@comandes/domain';

import { useOptimisticMutation, type Order } from '@/api';
import type { Destination as PickedDestination } from '@/features/selling/checkout/checkout';
import { TablePicker } from '@/features/selling/checkout/TablePicker';
import { haptics } from '@/platform/haptics';
import { toast } from '@/ui';

import type { Acted } from './acting.ts';
import { pickupSpot } from './model.ts';
import { bringOrder } from './mutations.ts';
import { s } from './strings.ts';

/** What the table picker gave, as the delivery's destination: a table keeps its label as it is now. */
export function pickedDestination(picked: PickedDestination): DeliveryDestination {
  return picked.kind === 'table'
    ? { kind: 'table', tableId: picked.tableId, tableLabel: picked.label }
    : { kind: 'place', place: picked.place };
}

/**
 * «Portar-la» (ADR 0014), for any screen: one tap brings a pickup where its customer said they'd be, and the member
 * takes what's ready with it (success haptic, a short toast; the change is optimistic and rolls back with a toast if
 * it fails). A pickup that didn't say first asks «On és?» with the checkout's table picker. Render `picker` once.
 * `memberId` is who brings it on this device; without one, nothing happens. On a shared device, `bring(order, actor)`
 * gives the member picked at the tap (bar/ActingMember.tsx › withActor): they bring it, and the change keeps their
 * name (acting.ts) even if it goes out later.
 */
export function useBring(
  eventId: EventId,
  memberId: MemberId | undefined,
): { readonly bring: (order: Order, actor?: Acted) => void; readonly picker: ReactNode } {
  const mutation = useOptimisticMutation(bringOrder);
  const [asking, setAsking] = useState<{ readonly order: Order; readonly actor: Acted } | undefined>();

  const send = (order: Order, actor: Acted, destination?: DeliveryDestination): void => {
    const by = actor.actingMember ?? memberId;
    if (by === undefined) return;
    mutation.mutate({
      eventId,
      orderId: order.id,
      memberId: by,
      ...actor,
      ...(destination === undefined ? {} : { destination }),
    });
    haptics.success();
    toast.show({ message: s.bring.done(order.number) });
  };

  const bring = (order: Order, actor: Acted = {}): void => {
    if (pickupSpot(order) === undefined) {
      haptics.selection();
      setAsking({ order, actor });
      return;
    }
    send(order, actor);
  };

  const picker = (
    <TablePicker
      eventId={eventId}
      open={asking !== undefined}
      title={s.bring.where}
      value={undefined}
      onClose={() => {
        setAsking(undefined);
      }}
      onPick={(picked) => {
        const wanted = asking;
        setAsking(undefined);
        if (wanted !== undefined) send(wanted.order, wanted.actor, pickedDestination(picked));
      }}
    />
  );

  return { bring, picker };
}
