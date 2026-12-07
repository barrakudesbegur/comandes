import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Platform, View } from 'react-native';

import { formatEur, ZERO_CENTS } from '@comandes/domain';

import { errorMessage, toApiError, useOnline, type Me } from '@/api';
import { signOut, useMe } from '@/auth/session';
import { ActingChip, announceNobody, announcePick, NamePickerDialog } from '@/features/bar/ActingMember';
import { leaveTabletMode } from '@/features/bar/leave';
import { useActingMember } from '@/features/bar/stores';
import { tb } from '@/features/bar/strings';
import { ProfileTools } from '@/features/manage/MoreScreen';
import { TAP_TO_PAY_NAME } from '@/features/selling/tap-to-pay/tap-name';
import { useSetPin } from '@/features/session/mutations';
import { haptics } from '@/platform/haptics';
import { pushAvailable, pushEnabled, sendTestPush, setPushEnabled, type TestPushOutcome } from '@/platform/push';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme, useThemePreference, type ThemePreference } from '@/theme';
import {
  Avatar,
  Button,
  Card,
  confirm,
  Glyph,
  ListRow,
  Pill,
  PinPad,
  readAs,
  Screen,
  SegmentedControl,
  Sheet,
  Skeleton,
  SwitchRow,
  Text,
  toast,
} from '@/ui';

import { clockTime } from './model.ts';
import { activityQuery, cashBoxesQuery, type ActivityEntry, type CashBox } from './queries.ts';
import { s } from './strings.ts';

/**
 * The profile (screens.md › Profile), pushed from the avatar at the top right of Comandes, Nova and Per portar. It
 * holds what the «Jo» and «Més» tabs had, grouped: who I am, my cash box, the tools («Eines», ProfileTools: metrics,
 * manager, tablet mode, admin), «Fet al teu nom» (what was done in my name on shared devices), this device (theme,
 * notifications, Tap to Pay) and the account (PIN, events, signing out).
 *
 * On a shared device it's the acting member's: their name heads it, with the picker to change it; the PIN, which
 * would be the device's account's, isn't offered. «Fet al teu nom» shows only while someone is picked (with nobody, it
 * would be the enrolling manager's), and signing out is «Sortir del mode tauleta», behind a manager's PIN, as at the
 * foot of the bar's name picker.
 */
export function ProfileScreen(): ReactNode {
  const { me } = useMe();
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const { preference, setPreference } = useThemePreference();
  const { colors } = useTheme();
  const [pinOpen, setPinOpen] = useState(false);
  const shared = me?.device.kind === 'shared';
  const acting = useActingMember(eventId);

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

  return (
    <Screen
      title={t.titles.profile}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/nova', params: { eventId } }, label: t.tabs.nova } }}
    >
      {me === undefined ? null : shared ? (
        <SharedIdentity />
      ) : (
        <Card padding={16} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Avatar name={me.member.shortName} seed={me.member.id} photo={me.member.avatarUrl} size={56} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="name" size={20}>
              {me.member.name}
            </Text>
            <Text variant="sub" numberOfLines={1}>
              {me.member.email}
            </Text>
          </View>
        </Card>
      )}

      {me === undefined ? null : <MyCashBox me={me} />}
      <ProfileTools />
      {shared && acting === undefined ? null : <MyActivity />}

      <Section title={t.profile.device}>
        <SegmentedControl<ThemePreference>
          accessibilityLabel={t.theme.title}
          value={preference}
          onChange={setPreference}
          segments={[
            { value: 'system', label: t.theme.system },
            { value: 'light', label: t.theme.light },
            { value: 'dark', label: t.theme.dark },
          ]}
        />
        <Text variant="sub" style={{ paddingHorizontal: 4 }}>
          {t.theme.hint}
        </Text>
        <Card padding={16} style={{ paddingVertical: 4 }}>
          <NotificationsRow last={Platform.OS === 'web'} />
          {Platform.OS === 'web' ? null : <TapToPayRow />}
        </Card>
      </Section>

      <Section title={t.profile.account}>
        <Card padding={16} style={{ paddingVertical: 4 }}>
          {shared ? null : (
            <ListRow
              title={s.me.pin}
              subtitle={
                me?.member.pinLocked === true
                  ? s.me.pinLocked
                  : me?.member.hasPin === true
                    ? s.me.pinSet
                    : s.me.pinMissing
              }
              leading={<Glyph name="lock" color={colors.text2} />}
              onPress={() => {
                setPinOpen(true);
              }}
              divider
            />
          )}
          <ListRow
            title={t.events.title}
            leading={<Glyph name="calendar" color={colors.text2} />}
            onPress={() => {
              router.push({ pathname: '/events', params: { pick: '1' } });
            }}
          />
        </Card>
        {shared ? (
          <Button
            label={tb.leave.action}
            variant="danger"
            icon="logout"
            onPress={() => {
              void leaveTabletMode(eventId);
            }}
          />
        ) : (
          <Button label={t.auth.logout} variant="danger" icon="logout" onPress={logout} />
        )}
      </Section>

      {pinOpen ? (
        <PinSheet
          onClose={() => {
            setPinOpen(false);
          }}
        />
      ) : null}
    </Screen>
  );
}

/** A group of the profile, under its short heading. */
function Section({ title, children }: { readonly title: string; readonly children: ReactNode }): ReactNode {
  return (
    <View style={{ gap: 8 }}>
      <Text variant="h" accessibilityRole="header" style={{ paddingHorizontal: 4 }}>
        {title}
      </Text>
      {children}
    </View>
  );
}

/** A shared device's profile is whoever picked their name: the same chip and picker as the bar view's header. */
function SharedIdentity(): ReactNode {
  const eventId = useEventId();
  const acting = useActingMember(eventId);
  const [picking, setPicking] = useState(false);
  return (
    <Card padding={16} style={{ gap: 10, alignItems: 'flex-start' }}>
      <Pill label={t.profile.shared} tone="info" glyph="tablet" />
      <ActingChip
        acting={acting}
        onPress={() => {
          setPicking(true);
        }}
      />
      <NamePickerDialog
        eventId={eventId}
        open={picking}
        acting={acting}
        purpose="switch"
        onClose={() => {
          setPicking(false);
        }}
        onPicked={(picked) => {
          setPicking(false);
          announcePick(picked);
        }}
        onNobody={() => {
          setPicking(false);
          announceNobody();
        }}
        onLeave={() => {
          setPicking(false);
          void leaveTabletMode(eventId);
        }}
      />
    </Card>
  );
}

/** My box: a personal device's member box, or a shared device's station box (domain.md › Cash boxes). */
function myBox(boxes: readonly CashBox[], me: Me): CashBox | undefined {
  if (me.device.kind === 'shared') {
    return boxes.find((box) => box.kind === 'station' && box.stationId === me.device.stationId);
  }
  return boxes.find((box) => box.kind === 'member' && box.memberId === me.member.id);
}

function MyCashBox({ me }: { readonly me: Me }): ReactNode {
  const eventId = useEventId();
  const query = useQuery(cashBoxesQuery(eventId));
  const box = query.data === undefined ? undefined : myBox(query.data, me);
  const title = box?.kind === 'station' ? s.me.stationBox(box.label) : s.me.cashBox;
  return (
    <Card padding={16} style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text variant="h" accessibilityRole="header" style={{ flex: 1 }}>
          {title}
        </Text>
        {box?.count === undefined ? null : <Pill label={s.me.counted(box.count.countedCents)} tone="ok" />}
      </View>
      {query.isPending ? (
        <Skeleton height={48} width="60%" />
      ) : box === undefined ? (
        <Text variant="body" tone="secondary">
          {s.me.cashBoxNone}
        </Text>
      ) : (
        <View {...readAs(`${s.me.expected}: ${formatEur(box.expectedCents)}`)} style={{ gap: 2 }}>
          <Text variant="label">{s.me.expected}</Text>
          <Text variant="amount" size={44}>
            {formatEur(box.expectedCents)}
          </Text>
          <Text variant="sub">
            {s.me.cashBoxDetail(box.floatCents ?? ZERO_CENTS, box.paymentsCents, box.refundsCents)}
          </Text>
        </View>
      )}
    </Card>
  );
}

function ActivityRow({ entry, divider }: { readonly entry: ActivityEntry; readonly divider: boolean }): ReactNode {
  const { colors } = useTheme();
  const verified = entry.identification === 'pin';
  const where = entry.deviceName === undefined ? '' : ` · ${s.me.onDevice(entry.deviceName)}`;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 12,
        borderBottomWidth: divider ? 2 : 0,
        borderStyle: 'dashed',
        borderColor: colors.line,
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong">{entry.summary}</Text>
        <Text variant="sub">{`${clockTime(entry.at)}${where}`}</Text>
      </View>
      {entry.identification === 'session' ? null : (
        <Pill
          label={verified ? s.me.verified : s.me.selected}
          accessibilityLabel={verified ? s.me.verifiedHint : s.me.selectedHint}
          tone={verified ? 'ok' : 'warn'}
          glyph={verified ? 'lock' : 'me'}
        />
      )}
    </View>
  );
}

/** «Fet al teu nom»: what was done in my name on shared devices, so I notice if someone used it. */
function MyActivity(): ReactNode {
  const eventId = useEventId();
  const query = useQuery(activityQuery(eventId));
  const [all, setAll] = useState(false);
  const entries = query.data ?? [];
  const shown = all ? entries : entries.slice(0, 4);
  return (
    <View style={{ gap: 8 }}>
      <View style={{ gap: 2, paddingHorizontal: 4 }}>
        <Text variant="h" accessibilityRole="header">
          {s.me.activity}
        </Text>
        <Text variant="sub">{s.me.activityDetail}</Text>
      </View>
      <Card style={{ paddingHorizontal: 16, paddingVertical: 2 }}>
        {query.isPending ? (
          <Skeleton height={44} style={{ marginVertical: 12 }} />
        ) : entries.length === 0 ? (
          <Text variant="body" tone="secondary" style={{ paddingVertical: 12 }}>
            {s.me.activityEmpty}
          </Text>
        ) : (
          shown.map((entry, index) => <ActivityRow key={entry.id} entry={entry} divider={index < shown.length - 1} />)
        )}
      </Card>
      {!all && entries.length > shown.length ? (
        <Button
          label={s.me.more}
          variant="soft"
          size="sm"
          onPress={() => {
            setAll(true);
          }}
        />
      ) : null}
    </View>
  );
}

/**
 * Avisos, on this device: on registers the push token, off unregisters it. Under the switch, «Prova els avisos» sends
 * this phone a test push while they're on. The web has no member push.
 */
function NotificationsRow({ last }: { readonly last: boolean }): ReactNode {
  const { colors } = useTheme();
  const available = pushAvailable();
  const [on, setOn] = useState(() => available && pushEnabled());
  const [busy, setBusy] = useState(false);

  const change = (next: boolean): void => {
    setOn(next);
    setBusy(true);
    void setPushEnabled(next).then((result) => {
      setBusy(false);
      setOn(result);
      if (next && !result) toast.show({ message: s.me.notificationsDenied, tone: 'info' });
      else toast.show({ message: result ? s.me.notificationsOn : s.me.notificationsOff });
    });
  };

  return (
    <View
      style={[
        available ? { paddingBottom: 12 } : null,
        last ? null : { borderBottomWidth: 2, borderStyle: 'dashed', borderColor: colors.line },
      ]}
    >
      <SwitchRow
        label={s.me.notifications}
        hint={available ? s.me.notificationsDetail : s.me.notificationsWeb}
        value={on}
        onChange={change}
        disabled={!available || busy}
        leading={<Glyph name="bell" color={colors.text2} />}
      />
      {available ? <TestPushButton disabled={!on || busy} /> : null}
    </View>
  );
}

/** What the profile says of a test push, with its haptic: success when it went out, warning or error when not. */
function sayTestPush(outcome: TestPushOutcome): void {
  switch (outcome) {
    case 'sent':
      haptics.success();
      toast.show({ message: s.me.testSent });
      return;
    case 'denied':
      haptics.warning();
      toast.show({ message: s.me.notificationsDenied, tone: 'info' });
      return;
    case 'noToken':
      haptics.warning();
      toast.show({ message: s.me.testNoToken, tone: 'info' });
      return;
    case 'tokenGone':
      haptics.warning();
      toast.show({ message: s.me.testRetry, tone: 'info' });
      return;
    case 'notConfigured':
      haptics.error();
      toast.error(s.me.testNotConfigured);
      return;
    case 'failed':
      haptics.error();
      toast.error(s.me.testFailed);
      return;
  }
}

/** «Prova els avisos»: a test push to this phone, end to end through Apple or Google (platform/push.ts). */
function TestPushButton({ disabled }: { readonly disabled: boolean }): ReactNode {
  const online = useOnline();
  const [sending, setSending] = useState(false);

  const test = (): void => {
    if (!online) {
      haptics.warning();
      toast.error(s.me.testOffline);
      return;
    }
    setSending(true);
    void sendTestPush()
      .then(sayTestPush, (error: unknown) => {
        haptics.error();
        toast.error(errorMessage(toApiError(error)));
      })
      .finally(() => {
        setSending(false);
      });
  };

  return (
    <Button
      label={s.me.testPush}
      accessibilityHint={s.me.testPushHint}
      icon="bell"
      variant="soft"
      size="sm"
      loading={sending}
      disabled={disabled}
      onPress={test}
      style={{ alignSelf: 'flex-start', marginLeft: 34 }}
    />
  );
}

/**
 * Tap to Pay's settings (selling, W6): Apple wants it enabled outside the checkout and its education reachable from
 * the app's settings (review guide 3.6, 4.3). On iPhone it's called «Tap to Pay a l’iPhone».
 */
function TapToPayRow(): ReactNode {
  const eventId = useEventId();
  const { colors } = useTheme();
  return (
    <ListRow
      title={TAP_TO_PAY_NAME}
      subtitle={s.me.tapToPayDetail}
      leading={<Glyph name="tapToPay" color={colors.text2} />}
      onPress={() => {
        router.push({ pathname: '/[eventId]/tap-to-pay', params: { eventId } });
      }}
    />
  );
}

/** Changing my PIN: four digits, twice. */
function PinSheet({ onClose }: { readonly onClose: () => void }): ReactNode {
  const pinSaver = useSetPin();
  const [first, setFirst] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();

  const onComplete = (pin: string): void => {
    if (first === undefined) {
      setFirst(pin);
      setError(undefined);
      return;
    }
    if (pin !== first) {
      setFirst(undefined);
      setError(s.me.pinMismatch);
      return;
    }
    // Online only, never queued: a PIN is never stored on the device (useSetPin).
    void pinSaver.save(pin).then((result) => {
      if (result === 'saved') {
        haptics.success();
        toast.show({ message: s.me.pinSaved });
        onClose();
      } else {
        setFirst(undefined);
      }
    });
  };

  return (
    <Sheet open onClose={onClose} title={first === undefined ? s.me.pinNew : s.me.pinRepeat}>
      <Text variant="body" tone="secondary" align="center">
        {s.me.pinHint}
      </Text>
      <PinPad
        key={first === undefined ? 'first' : 'second'}
        onComplete={onComplete}
        error={error}
        busy={pinSaver.busy}
        size="compact"
      />
    </Sheet>
  );
}
