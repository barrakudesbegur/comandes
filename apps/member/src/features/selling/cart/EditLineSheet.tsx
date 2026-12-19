import { useEffect, type ReactNode } from 'react';

import type { EventId } from '@comandes/domain';

import { toast } from '@/ui';

import { usePricing } from '../data/hooks.ts';
import { pickFromLine } from '../menu/product-pick.ts';
import { ProductSheet } from '../menu/ProductSheet.tsx';
import { s } from '../strings.ts';
import type { Cart } from './cart-store.ts';
import { editLine } from './cart.ts';

export function EditLineSheet({
  eventId,
  cart,
  lineKey,
  handedNow,
  onSaved,
  onClose,
}: {
  readonly eventId: EventId;
  readonly cart: Cart;
  readonly lineKey: string;
  readonly handedNow: readonly string[];
  readonly onSaved: (keys: readonly string[], newKey: string) => void;
  readonly onClose: () => void;
}): ReactNode {
  const { entryOf, defaultVatRate } = usePricing(eventId);
  const line = cart.lines.find((candidate) => candidate.key === lineKey);
  const entry = line?.kind === 'menuEntry' ? entryOf?.(line.menuEntryId) : undefined;
  useEffect(() => {
    if (entry === undefined) {
      toast.error(s.cart.lineUnavailable);
      onClose();
    }
  }, [entry, onClose]);
  if (line?.kind !== 'menuEntry') return null;
  return (
    <ProductSheet
      open={entry !== undefined}
      eventId={eventId}
      entry={entry}
      editing
      start={pickFromLine(line)}
      defaultVatRate={defaultVatRate}
      onClose={onClose}
      onAdd={(next) => {
        const result = editLine(cart.lines, lineKey, next, handedNow);
        if (!result.ok) {
          toast.error(s.product.editError[result.reason]);
          return;
        }
        cart.replace(result.lines);
        onSaved(result.handedNow, next.key);
        onClose();
      }}
    />
  );
}
