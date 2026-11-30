import type { ReactNode } from 'react';

import type { IllustrationKey } from '@/art/illustrations';
import { useEventEyebrow, useOptionalEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { EmptyState, Screen } from '@/ui';

/**
 * A screen that's routed and themed but not built yet. Its feature's workstream replaces the body; the route, the
 * header and the tab stay as they are.
 */
export function Placeholder({
  title,
  owner,
  stickers,
}: {
  readonly title: string;
  readonly owner: string;
  readonly stickers?: readonly IllustrationKey[];
}): ReactNode {
  return useOptionalEventId() === undefined ? (
    <Screen title={title}>
      <EmptyState
        title={t.placeholder.title}
        detail={t.placeholder.detail(owner)}
        {...(stickers === undefined ? {} : { stickers })}
      />
    </Screen>
  ) : (
    <EventPlaceholder title={title} owner={owner} {...(stickers === undefined ? {} : { stickers })} />
  );
}

function EventPlaceholder({
  title,
  owner,
  stickers,
}: {
  readonly title: string;
  readonly owner: string;
  readonly stickers?: readonly IllustrationKey[];
}): ReactNode {
  const eyebrow = useEventEyebrow();
  return (
    <Screen title={title} {...(eyebrow === undefined ? {} : { eyebrow })}>
      <EmptyState
        title={t.placeholder.title}
        detail={t.placeholder.detail(owner)}
        {...(stickers === undefined ? {} : { stickers })}
      />
    </Screen>
  );
}
