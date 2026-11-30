import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import Animated from 'react-native-reanimated';

import type { EventId, MemberId } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { arrival } from '@/motion';
import { sounds } from '@/platform/sounds';
import { useOptionalEventId } from '@/shell/event-context';
import { useTheme } from '@/theme';
import { Avatar, Button, Glyph, PressableScale, Skeleton, Tag, Text } from '@/ui';

import { BarModal } from './BarModal.tsx';
import { rosterQuery } from './queries.ts';
import { pickActingMember, type ActingMember } from './stores.ts';
import { tb } from './strings.ts';
import type { RosterMember } from './types.ts';

/**
 * Who is using the shared device (SharedDevice › (a), BarView › name picker): a grid of short names with their
 * avatars. One tap picks; nothing is verified, and the note says so, because every action is then recorded in
 * that member's name as `selected` (domain.md › Audit).
 */

/** The acting member's avatar. The pick on this device keeps only their id and name; the photo is the roster's. */
function ActingAvatar({ acting, size }: { readonly acting: ActingMember; readonly size: number }): ReactNode {
  const eventId = useOptionalEventId();
  return eventId === undefined ? (
    <Avatar name={acting.shortName} seed={acting.memberId} size={size} />
  ) : (
    <RosterAvatar eventId={eventId} acting={acting} size={size} />
  );
}

function RosterAvatar({
  eventId,
  acting,
  size,
}: {
  readonly eventId: EventId;
  readonly acting: ActingMember;
  readonly size: number;
}): ReactNode {
  const photo = useQuery({
    ...rosterQuery(eventId),
    select: (members) => members.find((member) => member.id === acting.memberId)?.avatarUrl,
  }).data;
  return <Avatar name={acting.shortName} seed={acting.memberId} photo={photo} size={size} />;
}

/** The acting member chip in the header (`.chip-actor`): «Ara: Pau», or «Ningú triat». */
export function ActingChip({
  acting,
  onPress,
}: {
  readonly acting: ActingMember | undefined;
  readonly onPress: () => void;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  if (acting === undefined) {
    return (
      <PressableScale
        onPress={onPress}
        accessibilityLabel={tb.header.nobodyAria}
        style={{
          minHeight: 52,
          justifyContent: 'center',
          paddingHorizontal: 16,
          borderRadius: 999,
          borderWidth: 2,
          borderStyle: 'dashed',
          borderColor: colors.text3,
        }}
      >
        <Text variant="bodyStrong" tone="secondary">
          {tb.header.nobody}
        </Text>
      </PressableScale>
    );
  }
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={tb.header.actingAria(acting.shortName)}
      accessibilityHint={tb.picker.title}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        minHeight: 52,
        paddingLeft: 6,
        paddingRight: 16,
        borderRadius: 999,
        backgroundColor: colors.surface,
        boxShadow: boxShadow(theme.shadows.small),
      }}
    >
      <ActingAvatar acting={acting} size={40} />
      <Text variant="lead" size={17}>
        {tb.header.acting(acting.shortName)}
      </Text>
      <Glyph name="chevronDown" color={colors.text} size={18} />
    </PressableScale>
  );
}

function MemberTile({
  member,
  selected,
  size,
  onPick,
}: {
  readonly member: RosterMember;
  readonly selected: boolean;
  readonly size: 'large' | 'compact';
  readonly onPick: (member: RosterMember) => void;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const large = size === 'large';
  return (
    <PressableScale
      onPress={() => {
        sounds.unlock();
        onPick(member);
      }}
      accessibilityLabel={tb.picker.memberAria(member.shortName, member.manager)}
      accessibilityState={{ selected }}
      style={{
        minHeight: large ? 150 : 116,
        paddingVertical: 12,
        paddingHorizontal: 6,
        borderRadius: large ? 26 : 22,
        alignItems: 'center',
        justifyContent: 'center',
        gap: large ? 12 : 10,
        backgroundColor: selected ? colors.primary : large ? colors.surface : colors.surface2,
        boxShadow: selected || large ? boxShadow(theme.shadows.card) : undefined,
      }}
    >
      <Avatar name={member.shortName} seed={member.id} photo={member.avatarUrl} size={large ? 68 : 50} />
      <Text
        variant="h"
        size={large ? 24 : 19}
        color={selected ? colors.onPrimary : colors.text}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {member.shortName}
      </Text>
      {member.manager && large ? (
        <View style={{ position: 'absolute', top: 12, right: 10 }}>
          <Tag label={tb.picker.manager} ink="info" tilt="right" />
        </View>
      ) : null}
    </PressableScale>
  );
}

function MemberGrid({
  eventId,
  selected,
  size,
  onPick,
}: {
  readonly eventId: EventId;
  readonly selected: MemberId | undefined;
  readonly size: 'large' | 'compact';
  readonly onPick: (member: RosterMember) => void;
}): ReactNode {
  const roster = useQuery({ ...rosterQuery(eventId), refetchOnMount: 'always' });
  const { width } = useWindowDimensions();
  const columns = width < 700 ? 3 : 4;
  const basis = `${String(100 / columns - 2)}%` as const;
  if (roster.data === undefined) {
    return (
      <View
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}
        accessible
        role="progressbar"
        accessibilityLabel={tb.picker.loading}
      >
        {Array.from({ length: 8 }, (_, index) => (
          <Skeleton key={index} width={basis} height={size === 'large' ? 150 : 116} radius={22} />
        ))}
      </View>
    );
  }
  if (roster.data.length === 0) {
    return (
      <Text variant="body" tone="secondary">
        {tb.picker.empty}
      </Text>
    );
  }
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, justifyContent: 'center' }}>
      {roster.data.map((member) => (
        <View key={member.id} style={{ flexBasis: basis, flexGrow: 0 }}>
          <MemberTile member={member} selected={member.id === selected} size={size} onPick={onPick} />
        </View>
      ))}
    </View>
  );
}

function UnverifiedNote({ loud }: { readonly loud: boolean }): ReactNode {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        paddingVertical: loud ? 14 : 0,
        paddingHorizontal: loud ? 20 : 0,
        borderRadius: 22,
        backgroundColor: loud ? colors.warnBg : 'transparent',
      }}
    >
      {loud ? (
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.surface,
          }}
        >
          <Glyph name="info" color={colors.warnText} size={22} />
        </View>
      ) : null}
      <Text variant={loud ? 'lead' : 'body'} tone={loud ? 'default' : 'secondary'} style={{ flex: 1 }}>
        {tb.picker.note}
      </Text>
    </View>
  );
}

/** The name picker as a dialog, from the header's chip. */
export function NamePickerDialog({
  eventId,
  open,
  acting,
  onClose,
  onPicked,
}: {
  readonly eventId: EventId;
  readonly open: boolean;
  readonly acting: ActingMember | undefined;
  readonly onClose: () => void;
  readonly onPicked: (acting: ActingMember) => void;
}): ReactNode {
  return (
    <BarModal open={open} onClose={onClose} title={tb.picker.title} maxWidth={640}>
      <ScrollView contentContainerStyle={{ gap: 16 }}>
        <MemberGrid
          eventId={eventId}
          selected={acting?.memberId}
          size="compact"
          onPick={(member) => {
            onPicked(pickActingMember(eventId, member));
          }}
        />
        <UnverifiedNote loud={false} />
      </ScrollView>
    </BarModal>
  );
}

/**
 * The whole screen, when nobody has picked their name yet (SharedDevice › (a)): «Qui fa servir la tauleta?», then
 * «Ara: Laia» to confirm before going to the bar.
 */
export function WhoIsUsing({
  eventId,
  acting,
  confirming,
  onPicked,
  onNotMe,
  onDone,
}: {
  readonly eventId: EventId;
  readonly acting: ActingMember | undefined;
  /** After a pick: the confirmation card. */
  readonly confirming: boolean;
  readonly onPicked: (acting: ActingMember) => void;
  readonly onNotMe: () => void;
  readonly onDone: () => void;
}): ReactNode {
  const { colors } = useTheme();
  if (confirming && acting !== undefined) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Animated.View
          entering={arrival.entering}
          style={{
            width: '100%',
            maxWidth: 640,
            padding: 32,
            gap: 14,
            alignItems: 'center',
            borderRadius: 26,
            backgroundColor: colors.surface,
          }}
        >
          <RosterAvatar eventId={eventId} acting={acting} size={108} />
          <Text variant="hero" size={46} align="center" accessibilityRole="header">
            {tb.picker.confirmed(acting.shortName)}
          </Text>
          <Text variant="lead" size={18} align="center" style={{ maxWidth: 460 }}>
            {tb.picker.confirmedDetail}
          </Text>
          <Text variant="body" tone="secondary" align="center">
            {tb.picker.reviewHint}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12, marginTop: 8 }}>
            <Button label={tb.picker.notMe} variant="soft" onPress={onNotMe} style={{ minWidth: 200 }} />
            <Button label={tb.picker.goToBar} variant="primary" onPress={onDone} style={{ minWidth: 200 }} />
          </View>
        </Animated.View>
      </View>
    );
  }
  return (
    <ScrollView
      contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 22, padding: 24 }}
    >
      <View style={{ alignItems: 'center', gap: 6 }}>
        <Text variant="hero" size={52} align="center" accessibilityRole="header">
          {tb.picker.title}
        </Text>
        <Text variant="lead" size={18} tone="secondary" align="center">
          {tb.picker.tapYourName}
        </Text>
      </View>
      <View style={{ width: '100%', maxWidth: 1000 }}>
        <MemberGrid
          eventId={eventId}
          selected={acting?.memberId}
          size="large"
          onPick={(member) => {
            onPicked(pickActingMember(eventId, member));
          }}
        />
      </View>
      <View style={{ width: '100%', maxWidth: 1000 }}>
        <UnverifiedNote loud />
      </View>
    </ScrollView>
  );
}
