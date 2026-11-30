import type { ReactNode } from 'react';

import type { OrderId } from '@comandes/domain';

import { Placeholder } from '@/shell/Placeholder';
import { t } from '@/strings';

/** An order's detail: lines, payments, history, and its actions («Lliurar», «Cobrar»…). W7 builds it. */
export function OrderDetailScreen({ orderId }: { readonly orderId: OrderId }): ReactNode {
  return <Placeholder title={`${t.titles.comandes} · ${orderId.slice(-4)}`} owner="W7" />;
}
