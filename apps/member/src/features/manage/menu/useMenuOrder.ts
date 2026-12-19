import { useState } from 'react';

import type { EventId, MenuEntry } from '@comandes/domain';

import { useOptimisticMutation } from '@/api';
import { haptics } from '@/platform/haptics';
import { toast } from '@/ui';

import { guardChange, type Guard } from '../guard.tsx';
import { orderMenu } from '../mutations.ts';
import { m } from '../strings.ts';
import { menuPositions, type Position } from './order.ts';
import type { Move } from './Reorder.tsx';

export function useMenuOrder(
  eventId: EventId,
  entries: readonly MenuEntry[],
  source: 'selling' | 'bar' | 'manage',
): Move {
  const update = useOptimisticMutation(orderMenu);
  const [asking, setAsking] = useState(false);

  const save = async (from: string, to: string): Promise<void> => {
    const entry = entries.find((item) => item.id === from);
    if (asking || entry === undefined) return;
    if (update.isPending) {
      toast.show({ message: m.menu.moving });
      return;
    }
    const positions: (Position & Guard)[] = [];
    setAsking(true);
    try {
      // Ask once about the live change. Each PATCH on a shared device needs its own targeted approval.
      for (const position of menuPositions(entries, from, to)) {
        const guard = await guardChange({
          title: m.menu.moveAsk(entry.name),
          message: m.menu.moveDetail,
          confirmLabel: m.menu.moveYes,
          action: 'menu.edit',
          eventId,
          targetId: position.entryId,
          confirmed: positions.length > 0,
        });
        if (guard === null) return;
        positions.push({ ...position, ...guard });
      }
      if (positions.length > 0) {
        haptics.success();
        update.mutate({ eventId, source, positions });
      }
    } finally {
      setAsking(false);
    }
  };
  return (from, to) => {
    void save(from, to);
  };
}
