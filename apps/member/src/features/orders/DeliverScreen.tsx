import type { ReactNode } from 'react';

import { Placeholder } from '@/shell/Placeholder';
import { t } from '@/strings';

/** Per portar (screens.md › Per portar): ready deliveries by table, «M'ho emporto», the handover. W7 builds it. */
export function DeliverScreen(): ReactNode {
  return (
    <Placeholder
      title={t.titles.perPortar}
      owner="W7"
      stickers={['product-cervesa', 'product-vi-blanc', 'product-aigua']}
    />
  );
}
