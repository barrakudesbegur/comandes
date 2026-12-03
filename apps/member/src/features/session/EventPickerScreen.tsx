import { Redirect, router, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { MeEvent } from '@/api';
import { pinSkipped, signOut, useMe } from '@/auth/session';
import { listItem } from '@/motion';
import { storage, storageKeys } from '@/platform/storage';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Button, Card, confirm, EmptyState, Glyph, Pill, Screen, SkeletonCard, Sticker, Text } from '@/ui';

function formatDate(iso: string | undefined): string | undefined {
  if (iso === undefined) return undefined;
  const date = new Date(iso);
  const months = ['gen.', 'febr.', 'març', 'abr.', 'maig', 'juny', 'jul.', 'ag.', 'set.', 'oct.', 'nov.', 'des.'];
  return `${String(date.getDate())} ${months[date.getMonth()] ?? ''} ${String(date.getFullYear())}`;
}

function EventCard({ event, onPress }: { readonly event: MeEvent; readonly onPress: () => void }): ReactNode {
  const { colors } = useTheme();
  const open = event.status === 'open';
  const date = formatDate(event.startsAt);
  return (
    <Card
      onPress={onPress}
      tone={open ? 'mix' : 'off'}
      padding={16}
      accessibilityLabel={`${event.name}, ${t.events.status[event.status]}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}
    >
      <Sticker source={open ? 'product-cartro-especial' : 'product-cartro-normal'} size={64} dimmed={!open} />
      <View style={{ flex: 1, gap: 6 }}>
        <Text variant="name" size={20} numberOfLines={2}>
          {event.name}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <Pill label={t.events.status[event.status]} tone={open ? 'ok' : 'neutral'} />
          {event.manager ? <Pill label={t.events.manager} tone="info" /> : null}
          {date === undefined ? null : <Text variant="sub">{date}</Text>}
        </View>
      </View>
      <Glyph name="chevronRight" color={colors.text3} size={22} />
    </Card>
  );
}

/**
 * The event picker (screens.md › Getting in): the open events I can work at, then the ones I prepare as a manager.
 * With a single open event it goes straight there, unless I came here to switch (`?pick=1`). A member without a
 * PIN is offered to set one first.
 */
export function EventPickerScreen(): ReactNode {
  const { me, loading } = useMe();
  const { pick } = useLocalSearchParams<{ pick?: string }>();

  if (me === undefined) {
    return (
      <Screen title={t.events.title}>
        {loading ? [0, 1].map((index) => <SkeletonCard key={index} lines={1} height={96} />) : null}
      </Screen>
    );
  }

  if (me.device.kind === 'personal' && !me.member.hasPin && !pinSkipped(me.member.id)) return <Redirect href="/pin" />;

  const open = me.events.filter((event) => event.status === 'open');
  const preparing = me.events.filter((event) => event.status !== 'open' && event.manager);
  const only = open.length === 1 ? open[0] : undefined;
  if (only !== undefined && pick !== '1') {
    return <Redirect href={{ pathname: '/[eventId]', params: { eventId: only.id } }} />;
  }

  const enter = (event: MeEvent): void => {
    storage.set(storageKeys.lastEvent, event.id);
    // Switching from an event: that event leaves the stack too, so Android's back never returns to it.
    if (router.canDismiss()) router.dismissAll();
    router.replace({ pathname: '/[eventId]', params: { eventId: event.id } });
  };

  const logout = (): void => {
    void (async () => {
      const yes = await confirm({
        title: t.auth.logoutConfirm,
        message: t.auth.logoutDetail,
        confirmLabel: t.auth.logout,
        tone: 'danger',
      });
      if (yes) await signOut();
    })();
  };

  // Opened from an event's profile to switch: back goes there. Opened at launch, it's the first screen.
  const switching = pick === '1' && router.canGoBack();
  return (
    <Screen
      title={t.events.pick}
      eyebrow={me.member.name}
      {...(switching ? { back: { fallback: { href: '/events', label: t.titles.profile } } } : {})}
    >
      {open.length === 0 && preparing.length === 0 ? (
        <EmptyState title={t.events.none} detail={t.events.noneDetail} stickers={['product-cartro-normal']} />
      ) : null}
      {open.map((event) => (
        <Animated.View key={event.id} entering={listItem.entering} layout={listItem.layout}>
          <EventCard
            event={event}
            onPress={() => {
              enter(event);
            }}
          />
        </Animated.View>
      ))}
      {preparing.length === 0 ? null : (
        <Text variant="section" style={{ marginTop: 8 }}>
          {t.events.status.draft}
        </Text>
      )}
      {preparing.map((event) => (
        <Animated.View key={event.id} entering={listItem.entering} layout={listItem.layout}>
          <EventCard
            event={event}
            onPress={() => {
              enter(event);
            }}
          />
        </Animated.View>
      ))}
      <View style={{ gap: 10, marginTop: 12 }}>
        {me.member.admin ? (
          <Button
            label={t.titles.admin}
            variant="plain"
            icon="settings"
            onPress={() => {
              router.push('/admin');
            }}
          />
        ) : null}
        <Button label={t.auth.logout} variant="soft" icon="logout" onPress={logout} />
      </View>
    </Screen>
  );
}
