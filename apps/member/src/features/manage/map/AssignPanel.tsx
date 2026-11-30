import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { MemberId } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { listItem } from '@/motion';
import { useTheme } from '@/theme';
import { Chip, Glyph, initials, PressableScale, SearchField, Text } from '@/ui';

import { InfoBox } from '../components.tsx';
import type { RosterMember } from '../data/types.ts';
import { m } from '../strings.ts';
import type { Draft } from './geometry.ts';

export interface AssignPanelProps {
  readonly map: Draft;
  readonly members: readonly RosterMember[];
  /** Each table's member. */
  readonly owner: ReadonlyMap<string, MemberId>;
  readonly picked: ReadonlySet<string>;
  readonly onClear: () => void;
  readonly onUnassign: () => void;
  readonly onAssign: (member: RosterMember) => void;
  readonly blocked?: string;
  /** A member's colour pair, the same as their tables'. */
  readonly colorOf: (memberId: MemberId) => { readonly fill: string; readonly ink: string };
}

/** The right panel in assign mode (MapBuilder.dc.html › Assign tables): what's picked, and who gets it. */
export function AssignPanel({
  map,
  members,
  owner,
  picked,
  onClear,
  onUnassign,
  onAssign,
  blocked,
  colorOf,
}: AssignPanelProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const [search, setSearch] = useState('');
  const labels = (ids: Iterable<string>) => {
    const set = new Set(ids);
    return map.tables.filter((table) => set.has(table.id)).map((table) => table.label);
  };
  const pickedLabels = labels(picked);
  const hasPicked = pickedLabels.length > 0;
  const tablesOf = (memberId: MemberId) =>
    map.tables.filter((table) => owner.get(table.id) === memberId).map((table) => table.label);
  const unassigned = map.tables.filter((table) => !owner.has(table.id)).map((table) => table.label);
  const query = search.trim().toLocaleLowerCase('ca');
  const listed = [...members]
    .filter((member) => query === '' || `${member.name} ${member.shortName}`.toLocaleLowerCase('ca').includes(query))
    .sort((a, b) => {
      const more = tablesOf(b.id).length - tablesOf(a.id).length;
      return more === 0 ? a.shortName.localeCompare(b.shortName, 'ca') : more;
    });

  return (
    <View style={{ gap: 14 }}>
      <Text variant="title" size={28}>
        {m.map.assignTitle}
      </Text>
      <Text variant="sub">{m.map.assignLead}</Text>
      {blocked === undefined ? null : <InfoBox title={blocked} tone="warn" />}
      <InfoBox
        title={hasPicked ? m.map.picked(pickedLabels.length) : m.map.pickedNone}
        detail={hasPicked ? m.map.pickedList(pickedLabels.join(', ')) : m.map.pickHint}
        tone={hasPicked ? 'info' : 'neutral'}
      >
        {hasPicked ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Chip label={m.map.clearPicked} onPress={onClear} />
            <Chip label={m.map.unassign} onPress={onUnassign} />
          </View>
        ) : null}
      </InfoBox>
      <Text variant="h">{hasPicked ? m.map.assignTo : m.map.members}</Text>
      {members.length > 8 ? <SearchField value={search} onChangeText={setSearch} /> : null}
      <View style={{ gap: 8 }}>
        {listed.map((member) => {
          const { fill, ink } = colorOf(member.id);
          const mine = tablesOf(member.id);
          return (
            <Animated.View key={member.id} layout={listItem.layout}>
              <PressableScale
                disabled={!hasPicked}
                accessibilityLabel={
                  hasPicked ? m.map.assignAria(member.shortName) : `${member.shortName}, ${m.map.memberTables(mine)}`
                }
                onPress={() => {
                  onAssign(member);
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  minHeight: 64,
                  paddingVertical: 8,
                  paddingHorizontal: 12,
                  borderRadius: 20,
                  backgroundColor: hasPicked ? colors.surface : colors.surface2,
                  boxShadow: hasPicked ? boxShadow(theme.shadows.card) : undefined,
                }}
              >
                <View
                  aria-hidden
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: fill,
                  }}
                >
                  <Text variant="name" size={20} color={ink}>
                    {initials(member.shortName)}
                  </Text>
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                  <Text variant="bodyStrong" size={16}>
                    {member.shortName}
                  </Text>
                  <Text variant="caption" numberOfLines={2}>
                    {m.map.memberTables(mine)}
                  </Text>
                </View>
                {hasPicked ? <Glyph name="arrowRight" color={colors.text} size={20} /> : null}
              </PressableScale>
            </Animated.View>
          );
        })}
      </View>
      <InfoBox
        title={unassigned.length > 0 ? m.map.unassigned(unassigned.join(', ')) : m.map.allAssigned}
        detail={unassigned.length > 0 ? m.map.unassignedNote : m.map.allAssignedNote}
        tone={unassigned.length > 0 ? 'warn' : 'ok'}
      />
      <Text variant="caption">{m.map.instant}</Text>
    </View>
  );
}
