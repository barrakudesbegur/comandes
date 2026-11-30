import { router, usePathname } from 'expo-router';
import type { ReactNode } from 'react';
import { ScrollView, View, type StyleProp, type ViewStyle } from 'react-native';

import type { EventId } from '@comandes/domain';

import { useMe } from '@/auth/session';
import { requestApproval } from '@/features/bar/Approval';
import { useActingMember } from '@/features/bar/stores';
import { useOptionalEventId } from '@/shell/event-context';
import { useTheme } from '@/theme';
import { Button, Chip, EmptyState, Text, toast } from '@/ui';

import { unlockManagerTools } from './guard.tsx';
import { m } from './strings.ts';

/**
 * Pieces the manager screens share: the «Menú · Mètriques · Tancar» chips (`.mnav`), a section heading with its grey
 * aside (`.h3 .sub`), and what a member without the role sees.
 */

type NavTarget = 'menu' | 'metrics' | 'close';

const navPaths: Readonly<Record<NavTarget, string>> = {
  menu: '/manage/menu',
  metrics: '/metrics',
  close: '/manage/close',
};

export function ManagerNav({ eventId }: { readonly eventId: EventId }): ReactNode {
  const pathname = usePathname();
  const current = (Object.keys(navPaths) as NavTarget[]).find((target) => pathname.includes(navPaths[target]));
  const go = (target: NavTarget): void => {
    if (target === current) return;
    switch (target) {
      case 'menu':
        router.push({ pathname: '/[eventId]/manage/menu', params: { eventId } });
        return;
      case 'metrics':
        router.push({ pathname: '/[eventId]/metrics', params: { eventId } });
        return;
      case 'close':
        router.push({ pathname: '/[eventId]/manage/close', params: { eventId } });
    }
  };
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={m.nav.label}
      contentContainerStyle={{ gap: 9, paddingHorizontal: 18, paddingTop: 8, paddingBottom: 12 }}
      style={{ flexGrow: 0 }}
    >
      {(['menu', 'metrics', 'close'] as const).map((target) => (
        <Chip
          key={target}
          label={m.nav[target]}
          selected={target === current}
          onPress={() => {
            go(target);
          }}
        />
      ))}
    </ScrollView>
  );
}

export function SectionTitle({
  title,
  aside,
  style,
}: {
  readonly title: string;
  readonly aside?: string;
  readonly style?: StyleProp<ViewStyle>;
}): ReactNode {
  return (
    <View
      style={[{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 6, marginHorizontal: 2 }, style]}
    >
      <Text variant="h" size={18} accessibilityRole="header">
        {title}
      </Text>
      {aside === undefined ? null : <Text variant="sub">· {aside}</Text>}
    </View>
  );
}

/** A grey well with a short title and a line, as the mockups' boxes in side panels (`.box`). */
export function InfoBox({
  title,
  detail,
  tone = 'neutral',
  children,
}: {
  readonly title: string;
  readonly detail?: string;
  readonly tone?: 'neutral' | 'info' | 'warn' | 'ok' | 'bad';
  readonly children?: ReactNode;
}): ReactNode {
  const { colors } = useTheme();
  const background = {
    neutral: colors.surface2,
    info: colors.infoBg,
    warn: colors.warnBg,
    ok: colors.okBg,
    bad: colors.badBg,
  }[tone];
  return (
    <View style={{ gap: 6, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 20, backgroundColor: background }}>
      <Text variant="name">{title}</Text>
      {detail === undefined ? null : <Text variant="sub">{detail}</Text>}
      {children}
    </View>
  );
}

/**
 * What a member without the manager role sees on a manager screen: «Cal un responsable». On a shared tablet a manager
 * can open the tools there with their PIN (the bar's approval pad, which shows who approves); each change asks again.
 */
export function NotAllowed({ admin = false }: { readonly admin?: boolean }): ReactNode {
  const { me } = useMe();
  const eventId = useOptionalEventId() ?? me?.device.eventId;
  const shared = me?.device.kind === 'shared';
  const acting = useActingMember(shared ? eventId : undefined);
  if (admin) {
    return <EmptyState title={m.access.adminTitle} detail={m.access.adminDetail} stickers={['product-xarrup']} />;
  }
  if (!shared || eventId === undefined) {
    return <EmptyState title={m.access.title} detail={m.access.detail} stickers={['product-xarrup']} />;
  }
  const unlock = async (): Promise<void> => {
    const outcome = await requestApproval({
      action: 'event.editSettings',
      eventId,
      title: m.access.unlockTitle,
      detail: m.access.unlockDetail,
      ...(acting === undefined ? {} : { askedBy: { memberId: acting.memberId, shortName: acting.shortName } }),
    });
    if (outcome === undefined) return;
    unlockManagerTools({ eventId, actingMemberId: acting?.memberId, approverId: outcome.approverId });
    toast.show({ message: m.access.unlocked(outcome.approverName) });
  };
  return (
    <View style={{ gap: 16, alignItems: 'center' }}>
      <EmptyState title={m.access.title} detail={m.access.sharedDetail} stickers={['product-xarrup']} />
      <Button
        label={m.access.unlock}
        icon="lock"
        variant="primary"
        onPress={() => {
          void unlock();
        }}
      />
    </View>
  );
}
