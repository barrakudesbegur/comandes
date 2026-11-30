import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { signOut, useMe } from '@/auth/session';
import { useEventEyebrow } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme, useThemePreference, type ThemePreference } from '@/theme';
import { Avatar, Button, Card, confirm, Glyph, ListRow, Screen, SegmentedControl, Text } from '@/ui';

/**
 * Jo (screens.md › Jo). W5 put in the theme override (kept on this device), the PIN and signing out; W7 adds my cash
 * box, «Fet al teu nom» and notifications.
 */
export function MeScreen(): ReactNode {
  const { me } = useMe();
  const eyebrow = useEventEyebrow();
  const { preference, setPreference } = useThemePreference();
  const { colors } = useTheme();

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
    <Screen title={t.titles.jo} {...(eyebrow === undefined ? {} : { eyebrow })}>
      {me === undefined ? null : (
        <Card padding={16} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Avatar name={me.member.shortName} seed={me.member.id} size={56} />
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
      <View style={{ gap: 8 }}>
        <Text variant="h" style={{ paddingHorizontal: 4 }}>
          {t.theme.title}
        </Text>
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
      </View>
      <Card padding={16} style={{ paddingVertical: 4 }}>
        <ListRow
          title={t.me.pin}
          subtitle={me?.member.hasPin === true ? t.me.changePin : t.me.setPin}
          leading={<Glyph name="lock" color={colors.text2} />}
          onPress={() => {
            router.push('/pin');
          }}
          divider
        />
        <ListRow
          title={t.events.title}
          leading={<Glyph name="calendar" color={colors.text2} />}
          onPress={() => {
            router.push({ pathname: '/events', params: { pick: '1' } });
          }}
        />
      </Card>
      <Button label={t.auth.logout} variant="danger" icon="logout" onPress={logout} />
    </Screen>
  );
}
