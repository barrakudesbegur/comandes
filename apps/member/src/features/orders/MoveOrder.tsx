import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import type { EventId, MemberId } from '@comandes/domain';

import { useOptimisticMutation, type Order } from '@/api';
import { TablePicker } from '@/features/selling/checkout/TablePicker';
import { haptics } from '@/platform/haptics';
import { Button, Sheet, toast } from '@/ui';

import type { Acted } from './acting.ts';
import { pickedDestination } from './bring.tsx';
import { changeHandover, type ChangeHandoverInput } from './mutations.ts';
import { s } from './strings.ts';

/** How long a sheet takes to go before the next one opens (two modals at once leave the second one hidden). */
const NEXT_SHEET_MS = 260;

/**
 * «Canviar destí»: the customer sat down, moved to another table, or will collect it after all. A pickup goes straight
 * to the table picker; a delivery first asks «On va ara?», since it can also go to the bar. Optimistic, with a short
 * toast. Render `sheets` once.
 */
export function useMoveOrder(
  eventId: EventId,
  order: Order,
  memberId: MemberId | undefined,
): { readonly move: (actor: Acted) => void; readonly sheets: ReactNode } {
  const mutation = useOptimisticMutation(changeHandover);
  const [step, setStep] = useState<'closed' | 'ask' | 'pick'>('closed');
  const [by, setBy] = useState<Acted>({});

  const close = (): void => {
    setStep('closed');
  };
  const send = (handover: ChangeHandoverInput['handover'], message: string): void => {
    close();
    mutation.mutate({ eventId, orderId: order.id, memberId: by.actingMember ?? memberId, ...by, handover });
    haptics.success();
    toast.show({ message });
  };

  return {
    move: (actor) => {
      setBy(actor);
      setStep(order.handover.kind === 'delivery' ? 'ask' : 'pick');
    },
    sheets: (
      <>
        <Sheet open={step === 'ask'} onClose={close} title={s.move.title}>
          <View style={{ gap: 10, paddingBottom: 8 }}>
            <Button
              label={s.move.elsewhere}
              icon="table"
              onPress={() => {
                close();
                setTimeout(() => {
                  setStep('pick');
                }, NEXT_SHEET_MS);
              }}
            />
            <Button
              label={s.move.pickup}
              icon="pickup"
              haptic={false}
              onPress={() => {
                send({ kind: 'pickup' }, s.move.toPickup);
              }}
            />
          </View>
        </Sheet>
        <TablePicker
          eventId={eventId}
          open={step === 'pick'}
          title={s.move.title}
          value={undefined}
          onClose={close}
          onPick={(picked) => {
            const destination = pickedDestination(picked);
            send(
              { kind: 'delivery', destination },
              destination.kind === 'table' ? s.move.toTable(destination.tableLabel) : s.move.toPlace(destination.place),
            );
          }}
        />
      </>
    ),
  };
}
