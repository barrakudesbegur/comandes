import { useQuery } from '@tanstack/react-query';
import { useMemo, type ReactNode } from 'react';
import { View } from 'react-native';

import type { EventId, MemberId, StationId, TableId } from '@comandes/domain';

import { stationsQuery } from '@/features/bar/queries';
import { useTheme } from '@/theme';
import { Glyph, PressableScale, Text } from '@/ui';

import type { GroupNames, GroupTitle } from './arrange.ts';
import { rosterQuery } from './queries.ts';
import { s } from './strings.ts';

/** Names for groups: stations in their own order, members by short name; and each group's header in words. */
export function useGroupNames(eventId: EventId): GroupNames & { readonly title: (title: GroupTitle) => string } {
  const stations = useQuery(stationsQuery(eventId)).data;
  const members = useQuery(rosterQuery(eventId)).data;
  return useMemo(() => {
    const stationName = (id: StationId): string | undefined => stations?.find((station) => station.id === id)?.name;
    const memberName = (id: MemberId): string | undefined => members?.find((member) => member.id === id)?.shortName;
    return {
      stationRank: (id: StationId) => stations?.find((station) => station.id === id)?.sortOrder ?? Number.MAX_VALUE,
      memberName,
      title: (title: GroupTitle): string => {
        switch (title.kind) {
          case 'destination':
            return s.where(title.destination);
          case 'status':
            return s.arrange.status[title.stage];
          case 'station':
            return title.stationId === undefined
              ? s.arrange.noStation
              : (stationName(title.stationId) ?? s.arrange.noStation);
          case 'member':
            return title.memberId === undefined ? s.arrange.customers : (memberName(title.memberId) ?? '…');
          case 'payment':
            return s.arrange.payment[title.payment];
        }
      },
    };
  }, [stations, members]);
}

/**
 * A group's header: its name and how many. A table's opens its sheet («Taula 12 ›»): its orders, now and earlier.
 */
export function GroupHeader({
  title,
  count,
  table,
  onTable,
}: {
  readonly title: string;
  readonly count: number;
  readonly table?: { readonly tableId: TableId; readonly label: string } | undefined;
  readonly onTable?: (tableId: TableId, label: string) => void;
}): ReactNode {
  const { colors } = useTheme();
  const content = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}>
      <Text variant="h" style={{ flexShrink: 1 }}>
        {title}
      </Text>
      <Text variant="label">{s.arrange.count(count)}</Text>
      {table === undefined ? null : <Glyph name="chevronRight" color={colors.text3} size={18} />}
    </View>
  );
  if (table === undefined || onTable === undefined) {
    return (
      <View accessibilityRole="header" style={{ paddingHorizontal: 4, paddingTop: 6 }}>
        {content}
      </View>
    );
  }
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={s.tables.openAria(table.label)}
      onPress={() => {
        onTable(table.tableId, table.label);
      }}
      style={{ paddingHorizontal: 4, paddingTop: 6, alignSelf: 'flex-start' }}
    >
      {content}
    </PressableScale>
  );
}
