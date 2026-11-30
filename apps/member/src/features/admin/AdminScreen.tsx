import type { ReactNode } from 'react';

import { Placeholder } from '@/shell/Placeholder';
import { t } from '@/strings';

/** Admin (screens.md › Admin): members, invitations, catalog, illustrations, events, API clients, audit log. W9. */
export function AdminScreen(): ReactNode {
  return <Placeholder title={t.titles.admin} owner="W9" />;
}
