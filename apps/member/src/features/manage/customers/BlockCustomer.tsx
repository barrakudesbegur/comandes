import type { ReactNode } from 'react';

import type { CustomerId, EventId } from '@comandes/domain';

import { useOptimisticMutation } from '@/api';
import { haptics } from '@/platform/haptics';
import { Button, toast, type ButtonSize } from '@/ui';

import { guardChange, useManagerAccess } from '../guard.tsx';
import { blockCustomer } from '../mutations.ts';
import { m } from '../strings.ts';

/**
 * Blocking a customer who's pranking (domain.md › Customer limits): from the customers list, and from an order's
 * detail (W7: `<BlockCustomerButton eventId={…} customerId={order.customerId} />`, rendered for managers only). It
 * asks first, then a manager's PIN on a shared device, then blocks (or unblocks) at once in the cache.
 */
export function useBlockCustomer(eventId: EventId): (customerId: CustomerId, blocked: boolean) => Promise<boolean> {
  const block = useOptimisticMutation(blockCustomer);
  return async (customerId, blocked) => {
    const guard = await guardChange({
      title: blocked ? m.customers.blockAsk : m.customers.unblockAsk,
      message: blocked ? m.customers.blockDetail : m.customers.unblockDetail,
      confirmLabel: blocked ? m.customers.blockYes : m.customers.unblockYes,
      tone: blocked ? 'danger' : 'primary',
      action: 'customer.block',
      eventId,
      targetId: customerId,
    });
    if (guard === null) return false;
    block.mutate({ eventId, customerId, blocked, ...guard });
    if (blocked) haptics.warning();
    toast.show({ message: blocked ? m.customers.blockedDone : m.customers.unblockedDone });
    return true;
  };
}

/** «Bloquejar» (or «Desbloquejar»), for managers only: renders nothing for everyone else. */
export function BlockCustomerButton({
  eventId,
  customerId,
  blocked = false,
  size = 'sm',
}: {
  readonly eventId: EventId;
  readonly customerId: CustomerId;
  readonly blocked?: boolean;
  readonly size?: ButtonSize;
}): ReactNode {
  const access = useManagerAccess();
  const ask = useBlockCustomer(eventId);
  if (!access.allowed) return null;
  return (
    <Button
      label={blocked ? m.customers.unblock : m.customers.block}
      icon="shield"
      variant={blocked ? 'soft' : 'danger'}
      size={size}
      onPress={() => {
        void ask(customerId, !blocked);
      }}
    />
  );
}
