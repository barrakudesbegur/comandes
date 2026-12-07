import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { StationId } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { adoptSession, eventQuery, keys, queryClient, useOptimisticMutation } from '@/api';
import { useMe } from '@/auth/session';
import { arrival } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useCurrentEvent, useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Avatar, Bubbles, Button, Glyph, Pill, ScreenBackButton, Sticker, SuccessCheck, Text, TextField } from '@/ui';

import { ConnectionState } from './BarHeader.tsx';
import { useBarConnectionFor } from './device.tsx';
import { enrolSharedDevice } from './mutations.ts';
import { stationsQuery } from './queries.ts';
import { StationTiles, stationSticker } from './StationPicker.tsx';
import { preparingStations } from './stations.ts';
import { clearActingMember } from './stores.ts';
import { tb } from './strings.ts';

/**
 * Making this tablet the station's shared device (SharedDevice › (c), domain.md › Devices). A manager signs in on it
 * as themself, opens the bar view and taps «Fer-la compartida»: they pick the station and a name, and
 * `POST /events/{id}/shared-devices` gives the device a session of its own (theirs on it ends). From then on the
 * tablet opens on its bar view with nobody picked, and each action names the acting member («Qui ets?» asks for one
 * when nobody is). It expires when the event closes; a manager takes it out of tablet mode on the tablet itself (the
 * name picker's «Sortir del mode tauleta», with their PIN) or from Perfil › Eines de responsable › Persones. Only
 * stations that prepare are offered: one like «Cartrons» has no queue to show.
 */
export function EnrolScreen(): ReactNode {
  const eventId = useEventId();
  const router = useRouter();
  const theme = useTheme();
  const { colors } = theme;
  const { me } = useMe();
  const current = useCurrentEvent();
  const event = useQuery(eventQuery(eventId));
  const stations = useQuery(stationsQuery(eventId));
  const connection = useBarConnectionFor(eventId);
  const [stationId, setStationId] = useState<StationId | undefined>(undefined);
  const [name, setName] = useState<string | undefined>(undefined);
  const [done, setDone] = useState<{ readonly station: string } | undefined>(undefined);
  const enrol = useOptimisticMutation(enrolSharedDevice);

  const offered = stations.data === undefined ? undefined : preparingStations(stations.data);
  const picked = offered?.find((station) => station.id === stationId) ?? offered?.[0];
  const deviceName = name ?? (picked === undefined ? '' : tb.enrol.defaultName(picked.name));
  const status = event.data?.status ?? current.status;
  const closed = status === 'closed';
  const allowed = current.manager && me?.device.kind !== 'shared';
  const eventName = event.data?.name ?? current.name ?? '';

  const submit = (): void => {
    if (picked === undefined || deviceName.trim() === '') return;
    enrol.mutate(
      { eventId, stationId: picked.id, name: deviceName.trim() },
      {
        onSuccess: (result) => {
          void (async () => {
            await adoptSession(result.session);
            clearActingMember(eventId);
            await queryClient.invalidateQueries({ queryKey: keys.me() });
            haptics.success();
            setDone({ station: picked.name });
          })();
        },
      },
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1 }}>
        <Bubbles />
        <View
          style={{
            minHeight: 80,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            paddingHorizontal: 22,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20, flexShrink: 1 }}>
            {done === undefined ? (
              <ScreenBackButton
                back={{
                  fallback: { href: { pathname: '/[eventId]/profile', params: { eventId } }, label: t.titles.profile },
                }}
              />
            ) : null}
            <View style={{ flexShrink: 1 }}>
              <Text variant="sub" numberOfLines={1}>
                {status === undefined ? eventName : t.events.eyebrow(eventName, t.events.status[status])}
              </Text>
              <Text variant="title" size={34} accessibilityRole="header" numberOfLines={1}>
                {done?.station ?? tb.enrol.newTablet}
              </Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {me === undefined || done !== undefined ? null : (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  minHeight: 48,
                  paddingLeft: 6,
                  paddingRight: 16,
                  borderRadius: 999,
                  backgroundColor: colors.surface,
                  boxShadow: boxShadow(theme.shadows.small),
                }}
              >
                <Avatar name={me.member.shortName} seed={me.member.id} photo={me.member.avatarUrl} size={36} />
                <Text variant="bodyStrong">{tb.enrol.session(me.member.shortName)}</Text>
              </View>
            )}
            <ConnectionState state={connection} />
          </View>
        </View>

        <ScrollView
          contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 20 }}
        >
          {done !== undefined ? (
            <Animated.View
              entering={arrival.entering}
              style={{
                width: '100%',
                maxWidth: 640,
                padding: 32,
                gap: 14,
                alignItems: 'center',
                borderRadius: theme.radii.card,
                backgroundColor: colors.surface,
                boxShadow: boxShadow(theme.shadows.card),
              }}
            >
              <View style={{ width: 150, height: 124 }}>
                <View style={{ position: 'absolute', left: 0, top: 7 }}>
                  <SuccessCheck size={110} />
                </View>
                <View style={{ position: 'absolute', right: -12, bottom: -6 }}>
                  <Sticker source={stationSticker(done.station, 0)} size={78} tilt={8} />
                </View>
              </View>
              <Text variant="hero" size={46} align="center" accessibilityRole="header">
                {tb.enrol.done}
              </Text>
              <Text variant="lead" size={20} align="center">
                {tb.enrol.doneStation(done.station, eventName)}
              </Text>
              {me === undefined ? null : (
                <Text variant="body" size={16} tone="secondary" align="center">
                  {tb.enrol.doneDetail(me.member.shortName)}
                </Text>
              )}
              <Button
                label={tb.enrol.start}
                variant="primary"
                style={{ minWidth: 240, marginTop: 8 }}
                onPress={() => {
                  // The device is shared now: the bar view becomes the only screen, so going back can't reopen the
                  // enrolling manager's screens (the profile, «Persones») on it.
                  if (router.canDismiss()) router.dismissAll();
                  router.replace({ pathname: '/[eventId]/bar', params: { eventId } });
                }}
              />
            </Animated.View>
          ) : (
            <View
              style={{
                width: '100%',
                maxWidth: 780,
                paddingVertical: 26,
                paddingHorizontal: 30,
                gap: 18,
                borderRadius: theme.radii.card,
                backgroundColor: colors.surface,
                boxShadow: boxShadow(theme.shadows.card),
              }}
            >
              <View style={{ gap: 6 }}>
                <Text variant="hero" size={40} accessibilityRole="header">
                  {tb.enrol.title}
                </Text>
                <Text variant="lead" size={17} tone="secondary">
                  {tb.enrol.subtitle}
                </Text>
              </View>
              <View style={{ gap: 8 }}>
                <Text variant="bodyStrong">{tb.enrol.event}</Text>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    minHeight: 58,
                    paddingHorizontal: 18,
                    borderRadius: 20,
                    backgroundColor: colors.bg,
                  }}
                >
                  <Glyph name="calendar" color={colors.text} size={22} />
                  <Text variant="lead" size={18} style={{ flexShrink: 1 }} numberOfLines={1}>
                    {eventName}
                  </Text>
                  {status === undefined ? null : (
                    <Pill label={t.events.status[status]} tone={status === 'open' ? 'ok' : 'neutral'} />
                  )}
                </View>
              </View>
              <View style={{ gap: 8 }}>
                <Text variant="bodyStrong">{tb.enrol.station}</Text>
                <StationTiles
                  stations={offered}
                  selected={picked?.id}
                  detail={() => tb.enrol.stationBox}
                  onPick={(station) => {
                    setStationId(station.id);
                    setName(undefined);
                  }}
                />
              </View>
              <TextField
                label={tb.enrol.name}
                value={deviceName}
                onChangeText={setName}
                maxLength={60}
                autoCapitalize="sentences"
              />
              <View style={{ gap: 10 }}>
                <Fact glyph="clock" text={tb.enrol.expires} />
                <Fact glyph="cash" text={tb.enrol.cash(picked?.name ?? tb.title)} />
                <Fact glyph="shield" text={tb.enrol.revoke} />
              </View>
              {!allowed ? (
                <Text variant="bodyStrong" tone="bad">
                  {tb.enrol.managersOnly}
                </Text>
              ) : closed ? (
                <Text variant="bodyStrong" tone="bad">
                  {tb.enrol.eventClosed}
                </Text>
              ) : null}
              <Button
                label={tb.enrol.submit}
                variant="primary"
                size="lg"
                loading={enrol.isPending}
                disabled={!allowed || closed || picked === undefined || deviceName.trim() === ''}
                onPress={submit}
              />
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

function Fact({ glyph, text }: { readonly glyph: 'clock' | 'cash' | 'shield'; readonly text: string }): ReactNode {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View
        style={{
          width: 34,
          height: 34,
          borderRadius: 17,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.primarySoft,
        }}
      >
        <Glyph name={glyph} color={colors.primary} size={18} />
      </View>
      <Text variant="body" size={16} style={{ flex: 1 }}>
        {text}
      </Text>
    </View>
  );
}
