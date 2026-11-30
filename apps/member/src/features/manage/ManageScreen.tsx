import type { ReactNode } from 'react';

import { Placeholder } from '@/shell/Placeholder';
import { t } from '@/strings';

/** The manager tools (screens.md › Manager tools): the event, menu, stations, venue map, people, cash boxes. W9. */
export function ManageScreen(): ReactNode {
  return <Placeholder title={t.titles.manage} owner="W9" />;
}
