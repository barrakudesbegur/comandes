import { Stack } from 'expo-router';
import type { ReactNode } from 'react';

/** Comandes keeps its own stack, so an order's detail opens inside the tab and the tab bar stays. */
export default function OrdersLayout(): ReactNode {
  return <Stack screenOptions={{ headerShown: false }} />;
}
