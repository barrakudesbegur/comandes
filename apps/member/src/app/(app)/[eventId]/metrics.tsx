import type { ReactNode } from 'react';

import { ApprovalHost } from '@/features/manage/guard';
import { MetricsScreen } from '@/features/metrics/MetricsScreen';

/** Metrics, with the PIN pad a shared device asks for before updating the sheet. */
export default function MetricsRoute(): ReactNode {
  return (
    <>
      <MetricsScreen />
      <ApprovalHost />
    </>
  );
}
