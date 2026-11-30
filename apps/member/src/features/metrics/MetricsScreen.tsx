import type { ReactNode } from 'react';

import { Placeholder } from '@/shell/Placeholder';
import { t } from '@/strings';

/** Metrics (screens.md › Metrics): live figures during the event, the full report after. W9. */
export function MetricsScreen(): ReactNode {
  return <Placeholder title={t.titles.metrics} owner="W9" />;
}
