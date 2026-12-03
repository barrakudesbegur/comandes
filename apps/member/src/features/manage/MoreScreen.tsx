import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { useMe } from '@/auth/session';
import { tb } from '@/features/bar/strings';
import { openBar, openTabletMode, useCanBeTablet, useCanOpenBar } from '@/features/bar/TabletModeBanner';
import { useCurrentEvent } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Card, Glyph, ListRow, Text, type GlyphName } from '@/ui';

interface ToolRow {
  readonly key: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly glyph: GlyphName;
  readonly onPress: () => void;
}

/**
 * The profile's «Eines» (what was the «Més» tab, screens.md › Profile): the metrics, and the manager and admin tools
 * for those who have them, the tablet mode on a wide screen, the component gallery in development builds. Each row
 * pushes its screen, which has a back button to the profile.
 */
export function ProfileTools(): ReactNode {
  const event = useCurrentEvent();
  const { me } = useMe();
  const { colors } = useTheme();
  const canBeTablet = useCanBeTablet();
  const canOpenBar = useCanOpenBar();

  const rows: ToolRow[] = [
    ...(canOpenBar
      ? [
          {
            key: 'bar',
            title: tb.entry.row,
            subtitle: tb.entry.rowDetail,
            glyph: 'station',
            onPress: () => {
              openBar(event.id);
            },
          } satisfies ToolRow,
        ]
      : []),
    {
      key: 'metrics',
      title: t.titles.metrics,
      glyph: 'chart',
      onPress: () => {
        router.push({ pathname: '/[eventId]/metrics', params: { eventId: event.id } });
      },
    },
    ...(event.manager
      ? [
          {
            key: 'manage',
            title: t.titles.manage,
            glyph: 'shield',
            onPress: () => {
              router.push({ pathname: '/[eventId]/manage', params: { eventId: event.id } });
            },
          } satisfies ToolRow,
        ]
      : []),
    ...(canBeTablet
      ? [
          {
            key: 'tablet',
            title: tb.tabletMode.row,
            subtitle: tb.tabletMode.rowDetail,
            glyph: 'tablet',
            onPress: () => {
              openTabletMode(event.id);
            },
          } satisfies ToolRow,
        ]
      : []),
    ...(me?.member.admin === true
      ? [
          {
            key: 'admin',
            title: t.titles.admin,
            glyph: 'settings',
            onPress: () => {
              router.push('/admin');
            },
          } satisfies ToolRow,
        ]
      : []),
    ...(__DEV__
      ? [
          {
            key: 'gallery',
            title: t.dev.gallery,
            glyph: 'qr',
            onPress: () => {
              router.push('/dev/ui');
            },
          } satisfies ToolRow,
        ]
      : []),
  ];

  return (
    <View style={{ gap: 8 }}>
      <Text variant="h" accessibilityRole="header" style={{ paddingHorizontal: 4 }}>
        {t.profile.tools}
      </Text>
      <Card padding={16} style={{ paddingVertical: 4 }}>
        {rows.map((row, index) => (
          <ListRow
            key={row.key}
            title={row.title}
            {...(row.subtitle === undefined ? {} : { subtitle: row.subtitle })}
            leading={<Glyph name={row.glyph} color={colors.text2} />}
            onPress={row.onPress}
            divider={index < rows.length - 1}
          />
        ))}
      </Card>
    </View>
  );
}
