import { Redirect, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';

import { EventId } from '@comandes/contract';

import { EventEditScreen } from '@/features/admin/EventEditScreen';

/** `/admin/events/new` or `/admin/events/evt_…`. */
export default function EventRoute(): ReactNode {
  const params = useLocalSearchParams<{ id: string }>();
  if (params.id === 'new') return <EventEditScreen />;
  const parsed = EventId.safeParse(params.id);
  if (!parsed.success) return <Redirect href="/admin/events" />;
  return <EventEditScreen eventId={parsed.data} />;
}
