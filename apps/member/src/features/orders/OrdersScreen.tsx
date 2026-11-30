import type { ReactNode } from 'react';

import { Placeholder } from '@/shell/Placeholder';
import { t } from '@/strings';

/** Comandes (screens.md › Comandes): open orders with «Meves», «Per taula», «Sense pagar». W7 builds it. */
export function OrdersScreen(): ReactNode {
  return <Placeholder title={t.titles.comandes} owner="W7" />;
}
