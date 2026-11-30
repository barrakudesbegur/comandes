import { Stack } from 'expo-router';
import type { ReactNode } from 'react';

import { ApprovalHost } from '@/features/manage/guard';
import { useReducedMotion } from '@/motion';

/** The manager tools of an event (screens.md › Manager tools), with the PIN pad shared devices ask for. */
export default function ManageLayout(): ReactNode {
  // Under reduced motion, screens cross-fade instead of sliding.
  const reduced = useReducedMotion();
  return (
    <>
      <Stack screenOptions={{ headerShown: false, ...(reduced ? { animation: 'fade' } : {}) }} />
      <ApprovalHost />
    </>
  );
}
