import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import { z } from 'zod';

import { useMe } from '@/auth/session';
import { listItem } from '@/motion';
import { useDeviceLayout } from '@/platform/layout';
import { readJson, storageKeys, writeJson } from '@/platform/storage';
import { useCurrentEvent } from '@/shell/event-context';
import { Banner, Button, toast } from '@/ui';

import { tb } from './strings.ts';

/**
 * Whether this device could become a station's tablet now: a wide screen, signed in as the member themself (not
 * already shared), who manages the event (or is an admin), at an event that isn't closed. `device.enrollShared` is a
 * manager's action, for a draft or open event; the enrolment screen checks it again.
 */
export function useCanBeTablet(): boolean {
  const layout = useDeviceLayout();
  const { me } = useMe();
  const event = useCurrentEvent();
  return layout === 'tablet' && me?.device.kind === 'personal' && event.manager && event.status !== 'closed';
}

function goEnrol(eventId: string): void {
  router.push({ pathname: '/[eventId]/bar/enrol', params: { eventId } });
}

/**
 * The offer to make this wide screen a station's tablet (screens.md › Nova): «Activar» opens the enrolment; «Ara no»
 * hides it on this device for good, and the toast says where it lives (Perfil › Mode tauleta).
 */
export function TabletModeBanner(): ReactNode {
  const event = useCurrentEvent();
  const canBeTablet = useCanBeTablet();
  const [dismissed, setDismissed] = useState(() => readJson(storageKeys.tabletModeDismissed, z.literal(true)) === true);
  if (!canBeTablet || dismissed) return null;

  // The buttons tick on their own (Button's selection haptic).
  const later = (): void => {
    writeJson(storageKeys.tabletModeDismissed, true);
    setDismissed(true);
    toast.show({ message: tb.tabletMode.where });
  };

  return (
    <Animated.View
      entering={listItem.entering}
      exiting={listItem.exiting}
      style={{ marginHorizontal: 16, marginBottom: 8 }}
    >
      <Banner
        tone="info"
        glyph="tablet"
        title={tb.tabletMode.title}
        detail={tb.tabletMode.detail}
        action={
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
            <Button
              label={tb.tabletMode.later}
              size="sm"
              variant="soft"
              accessibilityLabel={tb.tabletMode.laterA11y}
              onPress={later}
            />
            <Button
              label={tb.tabletMode.enable}
              size="sm"
              variant="primary"
              icon="tablet"
              onPress={() => {
                goEnrol(event.id);
              }}
            />
          </View>
        }
      />
    </Animated.View>
  );
}

/** Its permanent place, in the profile's «Eines»: the same enrolment, for whoever said «Ara no» or wants it later. */
export function openTabletMode(eventId: string): void {
  goEnrol(eventId);
}

/**
 * Whether this device can open the bar view as itself: any member on their own phone or tablet, at an event that isn't
 * closed. A station's work never waits for its tablet: whoever is free marks a comanda «Llesta» from their phone.
 * (A shared device opens on its bar view already.)
 */
export function useCanOpenBar(): boolean {
  const { me } = useMe();
  const event = useCurrentEvent();
  return me?.device.kind === 'personal' && event.status !== 'closed';
}

/** The bar view, on this device as it is (no enrolment): it asks which station once, then shows its queue. */
export function openBar(eventId: string): void {
  router.push({ pathname: '/[eventId]/bar', params: { eventId } });
}
