import { Redirect, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';

import { CashBoxId } from '@comandes/contract';

import { CashCountScreen } from '@/features/manage/cash/CashCountScreen';

export default function CashCountRoute(): ReactNode {
  const params = useLocalSearchParams<{ boxId: string }>();
  const parsed = CashBoxId.safeParse(params.boxId);
  if (!parsed.success) return <Redirect href="../" />;
  return <CashCountScreen boxId={parsed.data} />;
}
