import { router } from 'expo-router';
import type { ReactNode } from 'react';

import { useMe } from '@/auth/session';
import { tb } from '@/features/bar/strings';
import { openTabletMode, useCanBeTablet } from '@/features/bar/TabletModeBanner';
import { useCurrentEvent, useEventEyebrow } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Card, Glyph, ListRow, Screen } from '@/ui';

/** Més (screens.md › Més): metrics, and the manager and admin tools for those who have them. W9 fills them in. */
export function MoreScreen(): ReactNode {
  const event = useCurrentEvent();
  const eyebrow = useEventEyebrow();
  const { me } = useMe();
  const { colors } = useTheme();
  const canBeTablet = useCanBeTablet();
  return (
    <Screen title={t.titles.mes} {...(eyebrow === undefined ? {} : { eyebrow })}>
      <Card padding={16} style={{ paddingVertical: 4 }}>
        <ListRow
          title={t.titles.metrics}
          leading={<Glyph name="chart" color={colors.text2} />}
          onPress={() => {
            router.push({ pathname: '/[eventId]/metrics', params: { eventId: event.id } });
          }}
          divider={event.manager || canBeTablet || me?.member.admin === true || __DEV__}
        />
        {event.manager ? (
          <ListRow
            title={t.titles.manage}
            leading={<Glyph name="shield" color={colors.text2} />}
            onPress={() => {
              router.push({ pathname: '/[eventId]/manage', params: { eventId: event.id } });
            }}
            divider={canBeTablet || me?.member.admin === true || __DEV__}
          />
        ) : null}
        {canBeTablet ? (
          <ListRow
            title={tb.tabletMode.row}
            subtitle={tb.tabletMode.rowDetail}
            leading={<Glyph name="tablet" color={colors.text2} />}
            onPress={() => {
              openTabletMode(event.id);
            }}
            divider={me?.member.admin === true || __DEV__}
          />
        ) : null}
        {me?.member.admin === true ? (
          <ListRow
            title={t.titles.admin}
            leading={<Glyph name="settings" color={colors.text2} />}
            onPress={() => {
              router.push('/admin');
            }}
            divider={__DEV__}
          />
        ) : null}
        {__DEV__ ? (
          <ListRow
            title={t.dev.gallery}
            leading={<Glyph name="qr" color={colors.text2} />}
            onPress={() => {
              router.push('/dev/ui');
            }}
          />
        ) : null}
      </Card>
    </Screen>
  );
}
