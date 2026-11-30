import { Stack } from 'expo-router';
import type { ReactNode } from 'react';

/** The manager tools of an event. W9 adds a route per tool (menu, stations, venue map…) to this stack. */
export default function ManageLayout(): ReactNode {
  return <Stack screenOptions={{ headerShown: false }} />;
}
