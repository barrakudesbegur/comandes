import type { ReactNode } from 'react';

import { Placeholder } from '@/shell/Placeholder';
import { t } from '@/strings';

/**
 * The bar view (screens.md › Bar view): the station's masonry queue (`MasonryList`), the sidebar, «Venda», the acting
 * member and the PIN pad. W8 builds it; the route is src/app/(app)/[eventId]/bar.tsx.
 */
export function BarScreen(): ReactNode {
  return <Placeholder title={t.titles.bar} owner="W8" />;
}
