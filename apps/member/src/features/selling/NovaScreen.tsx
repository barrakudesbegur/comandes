import type { ReactNode } from 'react';

import { Placeholder } from '@/shell/Placeholder';
import { t } from '@/strings';

/**
 * Nova (screens.md › Nova): the menu grid by category with search, the product sheet, «Import lliure», the cart bar,
 * checkout and the charge sheet. W6 builds it here; the route is src/app/(app)/[eventId]/(tabs)/nova.tsx.
 */
export function NovaScreen(): ReactNode {
  return (
    <Placeholder
      title={t.titles.nova}
      owner="W6"
      stickers={['product-refresc', 'product-combinat', 'product-patates-xips']}
    />
  );
}
