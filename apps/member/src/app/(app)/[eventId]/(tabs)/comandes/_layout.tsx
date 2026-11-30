import { Stack } from 'expo-router';
import type { ReactNode } from 'react';

import { useReducedMotion } from '@/motion';

/** Comandes keeps its own stack, so an order's detail opens inside the tab and the tab bar stays. */
export default function OrdersLayout(): ReactNode {
  // Under reduced motion, an order's detail cross-fades in instead of sliding.
  const reduced = useReducedMotion();
  return <Stack screenOptions={{ headerShown: false, ...(reduced ? { animation: 'fade' } : {}) }} />;
}
