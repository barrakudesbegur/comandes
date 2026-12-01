import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { useTheme } from '@/theme';
import { Glyph, Text } from '@/ui';

import { s } from '../strings.ts';
import { permissionsToAsk, type PermissionAsk } from './intro.ts';
import { locationStatus } from './location.ts';
import { notificationsUndecided } from './notify.ts';

/** What the Tap to Pay setup still has to ask on this phone (intro.ts › permissionsToAsk). */
export async function pendingPermissions(): Promise<readonly PermissionAsk[]> {
  const [location, notifications] = await Promise.all([locationStatus(), notificationsUndecided()]);
  return permissionsToAsk(location, notifications);
}

/** The same, for a screen: empty until known, and read again when `key` changes (after asking). */
export function usePendingPermissions(key: unknown): readonly PermissionAsk[] {
  const [asks, setAsks] = useState<readonly PermissionAsk[]>([]);
  useEffect(() => {
    let live = true;
    void pendingPermissions().then((pending) => {
      if (live) setAsks(pending);
    });
    return () => {
      live = false;
    };
  }, [key]);
  return asks;
}

/**
 * Why the phone is about to ask (Apple's review guide, Onboarding merchants: a pre-alert before system permissions):
 * one line per permission still to ask, before iOS's own question.
 */
export function PermissionsNote({ asks }: { readonly asks: readonly PermissionAsk[] }): ReactNode {
  const { colors } = useTheme();
  if (asks.length === 0) return null;
  return (
    <View style={{ gap: 12 }}>
      <Text variant="body">{s.permissions.lead}</Text>
      {asks.map((ask) => (
        <View key={ask} style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <Glyph name={ask === 'location' ? 'pin' : 'bell'} color={colors.primary} />
          <Text variant="body" style={{ flex: 1 }}>
            {s.permissions[ask]}
          </Text>
        </View>
      ))}
    </View>
  );
}
