import { Stack } from 'expo-router';
import type { ReactNode } from 'react';

import { ApprovalHost } from '@/features/manage/guard';

/** The manager tools of an event (screens.md › Manager tools), with the PIN pad shared devices ask for. */
export default function ManageLayout(): ReactNode {
  return (
    <>
      <Stack screenOptions={{ headerShown: false }} />
      <ApprovalHost />
    </>
  );
}
