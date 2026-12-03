import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { EventId } from '@comandes/domain';

import { useOptimisticMutation } from '@/api';
import { listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { useTheme } from '@/theme';
import {
  Button,
  Card,
  Divider,
  EmptyState,
  Glyph,
  IconButton,
  Screen,
  SkeletonCard,
  SwitchRow,
  Text,
  TextField,
  toast,
} from '@/ui';

import { NotAllowed } from '../components.tsx';
import { menuEntriesQuery, stationsQuery } from '../data/queries.ts';
import type { Station } from '../data/types.ts';
import { guardChange, useManagerAccess } from '../guard.tsx';
import { createStation, deleteStation, updateStation } from '../mutations.ts';
import { m } from '../strings.ts';

/** Stations (screens.md › Manager tools › Stations): where orders are prepared. Add, rename, order, remove. */
export function StationsScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  return (
    <Screen
      title={m.stations.title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/manage', params: { eventId } }, label: m.hub.title } }}
    >
      {access.allowed ? <Stations eventId={eventId} /> : <NotAllowed />}
    </Screen>
  );
}

function Stations({ eventId }: { readonly eventId: EventId }): ReactNode {
  const stations = useQuery(stationsQuery(eventId));
  const entries = useQuery(menuEntriesQuery(eventId)).data ?? [];
  const create = useOptimisticMutation(createStation);
  const [name, setName] = useState('');
  const list = [...(stations.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);

  const add = async (): Promise<void> => {
    const trimmed = name.trim();
    if (trimmed === '') return;
    const guard = await guardChange({
      title: m.stations.addAsk(trimmed),
      message: m.stations.addDetail,
      confirmLabel: m.menu.yesAdd,
      action: 'station.edit',
      eventId,
    });
    if (guard === null) return;
    create.mutate(
      { eventId, name: trimmed, sortOrder: (list.at(-1)?.sortOrder ?? -1) + 1, prepares: true, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: m.stations.added(trimmed) });
        },
      },
    );
    setName('');
  };

  return (
    <>
      <Text variant="sub" size={14}>
        {m.stations.lead}
      </Text>
      {stations.data === undefined ? (
        <SkeletonCard />
      ) : list.length === 0 ? (
        <EmptyState title={m.stations.empty} stickers={['product-cervesa']} />
      ) : (
        list.map((station, index) => (
          <Animated.View
            key={station.id}
            entering={listItem.entering}
            exiting={listItem.exiting}
            layout={listItem.layout}
          >
            <StationCard
              eventId={eventId}
              station={station}
              entries={entries.filter((entry) => entry.stationId === station.id).length}
              above={list[index - 1]}
              below={list[index + 1]}
            />
          </Animated.View>
        ))
      )}
      <Card padding={16} style={{ gap: 12 }}>
        <TextField
          label={m.stations.add}
          placeholder={m.stations.namePlaceholder}
          value={name}
          maxLength={40}
          onChangeText={setName}
          returnKeyType="done"
          onSubmitEditing={() => {
            void add();
          }}
        />
        <Button
          label={m.stations.add}
          icon="plus"
          variant="primary"
          disabled={name.trim() === ''}
          loading={create.isPending}
          onPress={() => {
            void add();
          }}
        />
      </Card>
    </>
  );
}

function StationCard({
  eventId,
  station,
  entries,
  above,
  below,
}: {
  readonly eventId: EventId;
  readonly station: Station;
  readonly entries: number;
  readonly above: Station | undefined;
  readonly below: Station | undefined;
}): ReactNode {
  const { colors } = useTheme();
  const update = useOptimisticMutation(updateStation);
  const remove = useOptimisticMutation(deleteStation);
  const [name, setName] = useState<string | undefined>(undefined);
  const editing = name !== undefined;

  const rename = async (): Promise<void> => {
    const trimmed = name?.trim() ?? '';
    if (trimmed === '' || trimmed === station.name) {
      setName(undefined);
      return;
    }
    const guard = await guardChange({
      title: m.stations.renameAsk(station.name, trimmed),
      confirmLabel: m.menu.yesChange,
      action: 'station.edit',
      eventId,
      targetId: station.id,
    });
    if (guard === null) return;
    update.mutate(
      { eventId, stationId: station.id, name: trimmed, ...guard },
      { onSuccess: () => toast.show({ message: m.stations.renamed }) },
    );
    setName(undefined);
  };

  /** Swaps places with a neighbour: two quick changes, asked once. */
  const move = (other: Station | undefined): void => {
    if (other === undefined) return;
    haptics.selection();
    update.mutate({ eventId, stationId: station.id, sortOrder: other.sortOrder });
    update.mutate({ eventId, stationId: other.id, sortOrder: station.sortOrder });
  };

  const setPrepares = async (prepares: boolean): Promise<void> => {
    const guard = await guardChange({
      title: m.stations.preparesAsk(station.name, prepares),
      message: m.stations.preparesDetail,
      confirmLabel: m.menu.yesChange,
      action: 'station.edit',
      eventId,
      targetId: station.id,
    });
    if (guard === null) return;
    update.mutate(
      { eventId, stationId: station.id, prepares, ...guard },
      { onSuccess: () => toast.show({ message: m.stations.saved }) },
    );
  };

  const askRemove = async (): Promise<void> => {
    if (entries > 0) {
      haptics.warning();
      toast.error(m.stations.removeBlocked(entries));
      return;
    }
    const guard = await guardChange({
      title: m.stations.removeAsk(station.name),
      message: m.stations.removeDetail,
      confirmLabel: m.stations.remove,
      tone: 'danger',
      action: 'station.edit',
      eventId,
      targetId: station.id,
    });
    if (guard === null) return;
    remove.mutate(
      { eventId, stationId: station.id, ...guard },
      { onSuccess: () => toast.show({ message: m.stations.removedDone(station.name) }) },
    );
  };

  return (
    <Card padding={16} style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.primarySoft,
          }}
        >
          <Glyph name="station" color={colors.primary} size={22} />
        </View>
        {editing ? (
          <TextField
            value={name}
            onChangeText={setName}
            maxLength={40}
            autoFocus
            accessibilityLabel={m.stations.name}
            onSubmitEditing={() => {
              void rename();
            }}
            style={{ flex: 1 }}
          />
        ) : (
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text variant="name" size={19}>
              {station.name}
            </Text>
            <Text variant="sub">{m.stations.entries(entries)}</Text>
          </View>
        )}
        {editing ? (
          <IconButton
            glyph="check"
            variant="primary"
            accessibilityLabel={m.stations.rename}
            onPress={() => {
              void rename();
            }}
          />
        ) : (
          <>
            <IconButton
              glyph="chevronUp"
              accessibilityLabel={m.stations.up}
              disabled={above === undefined}
              onPress={() => {
                move(above);
              }}
            />
            <IconButton
              glyph="chevronDown"
              accessibilityLabel={m.stations.down}
              disabled={below === undefined}
              onPress={() => {
                move(below);
              }}
            />
            <IconButton
              glyph="edit"
              accessibilityLabel={m.stations.rename}
              onPress={() => {
                setName(station.name);
              }}
            />
          </>
        )}
      </View>
      <Divider />
      <SwitchRow
        label={m.stations.prepares}
        hint={station.prepares ? m.stations.preparesOn : m.stations.preparesOff}
        value={station.prepares}
        showWord
        onChange={(value) => {
          void setPrepares(value);
        }}
      />
      <Button
        label={m.stations.remove}
        icon="trash"
        variant="danger"
        size="sm"
        onPress={() => {
          void askRemove();
        }}
      />
    </Card>
  );
}
