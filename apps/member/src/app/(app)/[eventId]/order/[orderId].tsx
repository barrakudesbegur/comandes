import { Redirect, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';

import { OrderId } from '@comandes/contract';

import { OrderDetailScreen } from '@/features/orders/OrderDetailScreen';

/**
 * An order's detail pushed over any screen outside the tabs, such as the bar view: everything the Comandes tab's
 * detail does (charging, handing over, ready per station, removing a line, rejecting, cancelling), on any device.
 */
export default function OrderOverRoute(): ReactNode {
  const params = useLocalSearchParams<{ orderId: string }>();
  const parsed = OrderId.safeParse(params.orderId);
  if (!parsed.success) return <Redirect href="../" />;
  return <OrderDetailScreen orderId={parsed.data} />;
}
