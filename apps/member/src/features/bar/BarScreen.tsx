import type { ReactNode } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { useMe } from '@/auth/session';
import { useCurrentEvent, useEventId } from '@/shell/event-context';
import { useTheme } from '@/theme';

import { BarView } from './BarView.tsx';
import { BarDeviceProvider } from './device.tsx';
import { useChosenStation } from './stores.ts';

/**
 * The bar view's route (src/app/(app)/[eventId]/bar.tsx). It works out where it runs from `GET /me`: a shared device
 * knows its station from its session; a member's own phone or tablet (opened from the profile's «Barra») picks one,
 * once. Phone or tablet, the same view: it lays itself out for the width (BarView).
 */
export function BarScreen(): ReactNode {
  const eventId = useEventId();
  const { me } = useMe();
  const current = useCurrentEvent();
  const chosen = useChosenStation(eventId);
  const theme = useTheme();
  if (me === undefined) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.bg }}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }
  const shared = me.device.kind === 'shared';
  return (
    <BarDeviceProvider
      value={{
        eventId,
        shared,
        stationId: shared ? me.device.stationId : chosen,
        member: { id: me.member.id, shortName: me.member.shortName },
        manager: current.manager,
      }}
    >
      <BarView />
    </BarDeviceProvider>
  );
}
