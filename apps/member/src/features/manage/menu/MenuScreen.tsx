import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { EventId } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import type { Category, MenuEntry } from '@/api';
import { listItem } from '@/motion';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { cardColor, categoryTone, useTheme } from '@/theme';
import {
  AgeSign,
  Button,
  EmptyState,
  entrySticker,
  Glyph,
  PressableScale,
  Screen,
  SkeletonCard,
  Sticker,
  Tag,
  Text,
} from '@/ui';

import { ManagerNav, NotAllowed } from '../components.tsx';
import { categoriesQuery, menuEntriesQuery } from '../data/queries.ts';
import { useManagerAccess } from '../guard.tsx';
import { m } from '../strings.ts';
import { availabilityWord, entryStickers, groupByCategory, priceLabel, type Sticker as EntrySticker } from './model.ts';
import { OrderList } from './Reorder.tsx';
import { useMenuOrder } from './useMenuOrder.ts';

/** The menu editor's list (ManagerMenu.dc.html › LIST): entries by category, as category-coloured cards. */
export function MenuScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  const entries = useQuery(menuEntriesQuery(eventId));
  const categories = useQuery(categoriesQuery()).data ?? [];
  const [arranging, setArranging] = useState(false);
  const move = useMenuOrder(eventId, entries.data ?? [], 'manage');
  const groups = groupByCategory(entries.data ?? [], categories);
  return (
    <Screen
      title={m.menu.title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/manage', params: { eventId } }, label: m.hub.title } }}
      headerRight={
        access.allowed && groups.some((group) => group.entries.length > 1) ? (
          <Button
            size="sm"
            label={arranging ? m.menu.done : m.menu.arrange}
            icon={arranging ? 'check' : 'sort'}
            variant={arranging ? 'primary' : 'soft'}
            onPress={() => {
              setArranging(!arranging);
            }}
          />
        ) : undefined
      }
      toolbar={access.allowed ? <ManagerNav eventId={eventId} /> : undefined}
      overlay={
        access.allowed && !arranging ? (
          <View style={{ position: 'absolute', left: 16, right: 16, bottom: 20 }}>
            <Button
              label={m.menu.addFromCatalog}
              icon="plus"
              variant="primary"
              onPress={() => {
                router.push({ pathname: '/[eventId]/manage/menu/catalog', params: { eventId } });
              }}
            />
          </View>
        ) : undefined
      }
      contentStyle={{ paddingBottom: 110 }}
    >
      {!access.allowed ? (
        <NotAllowed />
      ) : entries.data === undefined ? (
        <>
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </>
      ) : groups.length === 0 ? (
        <EmptyState title={m.menu.empty} detail={m.menu.emptyDetail} />
      ) : (
        groups.map((group, groupIndex) => (
          <View key={group.category?.id ?? 'other'} style={{ gap: 10 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'baseline',
                justifyContent: 'space-between',
                marginTop: 12,
                marginHorizontal: 2,
              }}
            >
              <Text variant="section" size={19} accessibilityRole="header">
                {group.category?.name ?? '—'}
              </Text>
              <Text variant="sub">{m.menu.entries(group.entries.length)}</Text>
            </View>
            {arranging ? (
              <OrderList
                items={group.entries}
                move={move}
                leading={(entry) => <Sticker source={entrySticker(entry)} size={40} />}
              />
            ) : (
              group.entries.map((entry) => (
                <Animated.View key={entry.id} entering={listItem.entering} layout={listItem.layout}>
                  <EntryCard eventId={eventId} entry={entry} category={group.category} index={groupIndex} />
                </Animated.View>
              ))
            )}
          </View>
        ))
      )}
    </Screen>
  );
}

const inkOf: Readonly<Record<EntrySticker['ink'], 'ok' | 'warn' | 'bad' | 'info' | 'default'>> = {
  ok: 'ok',
  warn: 'warn',
  bad: 'bad',
  info: 'info',
  off: 'default',
  default: 'default',
};

function EntryCard({
  eventId,
  entry,
  category,
  index,
}: {
  readonly eventId: EventId;
  readonly entry: MenuEntry;
  readonly category: Category | undefined;
  readonly index: number;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const out = entry.availability.kind === 'soldOut';
  const tone = out ? 'off' : (entry.tone ?? categoryTone(category ?? { name: entry.name }, index));
  const stickers = entryStickers(entry);
  const price = priceLabel(entry);
  return (
    <PressableScale
      accessibilityLabel={m.menu.entryAria(
        entry.name,
        entry.priceLabel === undefined ? price : `${price}, ${entry.priceLabel}`,
        availabilityWord(entry),
      )}
      onPress={() => {
        router.push({ pathname: '/[eventId]/manage/menu/[entryId]', params: { eventId, entryId: entry.id } });
      }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: 80,
        paddingVertical: 8,
        paddingLeft: 8,
        paddingRight: 12,
        borderRadius: 24,
        backgroundColor: cardColor(colors, tone),
        boxShadow: out ? undefined : boxShadow(theme.shadows.card),
      }}
    >
      <Sticker source={entrySticker(entry)} size={62} dimmed={out} />
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
        <Text variant="name" size={18} tone={out ? 'secondary' : 'default'} numberOfLines={2}>
          {entry.name}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {entry.alcohol ? <AgeSign /> : null}
          {stickers.map((sticker, position) => (
            <Tag
              key={`${sticker.label}-${String(position)}`}
              label={sticker.label}
              ink={inkOf[sticker.ink]}
              off={sticker.ink === 'off'}
              tilt={position % 2 === 0 ? 'left' : 'right'}
            />
          ))}
        </View>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2, maxWidth: '40%' }}>
        <Text variant="amount" size={19} tone={out ? 'secondary' : 'default'}>
          {price}
        </Text>
        {entry.priceLabel === undefined ? null : (
          <Text variant="label" size={12} tone="secondary" numberOfLines={1} align="right">
            {entry.priceLabel}
          </Text>
        )}
      </View>
      <Glyph name="chevronRight" color={colors.text2} size={18} />
    </PressableScale>
  );
}
