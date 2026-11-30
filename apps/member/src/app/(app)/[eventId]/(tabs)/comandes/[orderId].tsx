import { Redirect, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';

import { OrderId } from '@comandes/contract';

import { OrderDetailScreen } from '@/features/orders/OrderDetailScreen';

export default function OrderRoute(): ReactNode {
  const params = useLocalSearchParams<{ orderId: string }>();
  const parsed = OrderId.safeParse(params.orderId);
  if (!parsed.success) return <Redirect href="../" />;
  return <OrderDetailScreen orderId={parsed.data} />;
}
