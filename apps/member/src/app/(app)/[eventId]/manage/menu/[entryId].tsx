import { Redirect, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';

import { MenuEntryId } from '@comandes/contract';

import { MenuEntryScreen } from '@/features/manage/menu/MenuEntryScreen';

export default function MenuEntryRoute(): ReactNode {
  const params = useLocalSearchParams<{ entryId: string }>();
  const parsed = MenuEntryId.safeParse(params.entryId);
  if (!parsed.success) return <Redirect href="../" />;
  return <MenuEntryScreen entryId={parsed.data} />;
}
