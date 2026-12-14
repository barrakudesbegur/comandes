import type { ReactNode } from 'react';

import { FindScreen } from '@/features/orders/FindScreen';

/** «Cercar comandes», pushed over the bar view (docs/plan-order-finder.md); results open `order/[orderId]` over it. */
export default function FindRoute(): ReactNode {
  return <FindScreen />;
}
