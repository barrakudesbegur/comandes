import { Redirect, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';

import { ApiClientId } from '@comandes/contract';

import { ApiClientScreen } from '@/features/admin/api-clients/ApiClientScreen';

/** `/admin/api-clients/new` or `/admin/api-clients/cli_…`. */
export default function ApiClientRoute(): ReactNode {
  const params = useLocalSearchParams<{ id: string }>();
  if (params.id === 'new') return <ApiClientScreen />;
  const parsed = ApiClientId.safeParse(params.id);
  if (!parsed.success) return <Redirect href="/admin/api-clients" />;
  return <ApiClientScreen clientId={parsed.data} />;
}
