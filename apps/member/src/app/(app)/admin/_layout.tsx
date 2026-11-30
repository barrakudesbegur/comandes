import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { AdminSidebar, useAdminWide } from '@/features/admin/shell';
import { ApprovalHost } from '@/features/manage/guard';
import { useReducedMotion } from '@/motion';
import { useTheme } from '@/theme';

/**
 * Admin spans events (GLOSSARY › Admin), so it lives outside `[eventId]`. On a laptop (or a tablet) the sections sit
 * in a sidebar next to the screens; on a phone the hub lists them.
 */
export default function AdminLayout(): ReactNode {
  const wide = useAdminWide();
  const { colors } = useTheme();
  // Under reduced motion, screens cross-fade instead of sliding (react-native-screens doesn't follow the setting).
  const reduced = useReducedMotion();
  const stack = <Stack screenOptions={{ headerShown: false, animation: wide || reduced ? 'fade' : 'default' }} />;
  return (
    <>
      {wide ? (
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: colors.bg }}>
          <AdminSidebar />
          <View style={{ flex: 1, minWidth: 0 }}>{stack}</View>
        </View>
      ) : (
        stack
      )}
      <ApprovalHost />
    </>
  );
}
