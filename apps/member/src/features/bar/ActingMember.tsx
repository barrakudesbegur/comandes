import { useQuery } from '@tanstack/react-query';
import { useSyncExternalStore, type ReactNode } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import Animated from 'react-native-reanimated';

import type { EventId, MemberId } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { useMe } from '@/auth/session';
import { arrival } from '@/motion';
import { haptics } from '@/platform/haptics';
import { sounds } from '@/platform/sounds';
import { useOptionalEventId } from '@/shell/event-context';
import { useTheme } from '@/theme';
import { Avatar, Button, Glyph, PressableScale, Skeleton, Tag, Text, toast } from '@/ui';

import { createQuestion, sharedOf, withActorTurn, type ActorTurn, type SharedOrUnknown } from './acting-gate.ts';
import { BarModal } from './BarModal.tsx';
import { rosterQuery } from './queries.ts';
import { runnerOrder } from './runner.ts';
import { clearActingMember, currentActingMember, pickActingMember, type ActingMember } from './stores.ts';
import { tb } from './strings.ts';
import type { RosterMember } from './types.ts';

/**
 * Who is using the shared device (SharedDevice › (a), BarView › name picker): a grid of short names with their
 * avatars. One tap picks; nothing is verified, and the note says so, because every action is then recorded in
 * that member's name as `selected` (domain.md › Audit).
 *
 * Nobody picked («Ningú») is a normal state: the bar view stays in full view, and a change made then asks «Qui ets?»
 * first (`withActor`, acting-gate.ts) and goes on with the same tap. The header's chip opens the picker to switch, to
 * free the tablet («Ningú»), or, at its foot, for a manager to take the device out of tablet mode (leave.ts).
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

/**
 * The acting member chip in the header (`.chip-actor`): «Ara: Pau», or «Ningú». It springs in again whenever someone
 * else takes the tablet, so the change is seen from across the bar.
 */
export function ActingChip({
  acting,
  onPress,
}: {
  readonly acting: ActingMember | undefined;
  readonly onPress: () => void;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  return (
    <Animated.View key={acting?.memberId ?? 'nobody'} entering={arrival.entering}>
      {acting === undefined ? (
        <PressableScale
          onPress={onPress}
          accessibilityLabel={tb.header.nobodyAria}
          accessibilityHint={tb.picker.title}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            minHeight: 52,
            paddingLeft: 8,
            paddingRight: 16,
            borderRadius: theme.radii.pill,
            borderWidth: 2,
            borderStyle: 'dashed',
            borderColor: colors.text3,
          }}
        >
          <EmptyFace size={36} />
          <Text variant="bodyStrong" tone="secondary">
            {tb.header.nobody}
          </Text>
          <Glyph name="chevronDown" color={colors.text2} size={18} />
        </PressableScale>
      ) : (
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
            borderRadius: theme.radii.pill,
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
      )}
    </Animated.View>
  );
}

/** Nobody's face: an empty round with the person outline, where an avatar would be. */
function EmptyFace({ size }: { readonly size: number }): ReactNode {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surface2,
      }}
    >
      <Glyph name="me" color={colors.text2} size={Math.round(size * 0.55)} />
    </View>
  );
}

function MemberTile({
  member,
  selected,
  size,
  mark,
  onPick,
}: {
  readonly member: RosterMember;
  readonly selected: boolean;
  readonly size: 'large' | 'compact';
  /** A word on the tile («La seva taula»): why they're among the first. */
  readonly mark?: string | undefined;
  readonly onPick: (member: RosterMember) => void;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const large = size === 'large';
  const label = tb.picker.memberAria(member.shortName, member.manager);
  return (
    <PressableScale
      onPress={() => {
        sounds.unlock();
        onPick(member);
      }}
      accessibilityLabel={mark === undefined ? label : `${label}, ${mark.toLocaleLowerCase('ca')}`}
      accessibilityState={{ selected }}
      style={{
        minHeight: large ? 150 : 116,
        paddingVertical: 12,
        paddingHorizontal: 6,
        borderRadius: theme.radii.card,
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
      {mark !== undefined ? (
        <View style={{ position: 'absolute', top: 8, right: 6 }}>
          <Tag label={mark} ink="ok" tilt="right" />
        </View>
      ) : member.manager && large ? (
        <View style={{ position: 'absolute', top: 12, right: 10 }}>
          <Tag label={tb.picker.manager} ink="info" tilt="right" />
        </View>
      ) : null}
    </PressableScale>
  );
}

/** «Ningú · Deixar-la lliure»: the last tile, dashed, so it reads as no one rather than as a member. */
function NobodyTile({ selected, onPick }: { readonly selected: boolean; readonly onPick: () => void }): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  return (
    <PressableScale
      onPress={onPick}
      accessibilityLabel={tb.picker.nobodyAria}
      accessibilityState={{ selected }}
      style={{
        minHeight: 116,
        paddingVertical: 12,
        paddingHorizontal: 6,
        borderRadius: theme.radii.card,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        borderWidth: 2,
        borderStyle: 'dashed',
        borderColor: selected ? colors.primary : colors.text3,
        backgroundColor: selected ? colors.primarySoft : 'transparent',
      }}
    >
      <EmptyFace size={50} />
      <Text variant="h" size={19} numberOfLines={1} adjustsFontSizeToFit>
        {tb.picker.nobody}
      </Text>
      <Text variant="sub" numberOfLines={1} adjustsFontSizeToFit>
        {tb.picker.nobodyDetail}
      </Text>
    </PressableScale>
  );
}

function MemberGrid({
  eventId,
  selected,
  size,
  onPick,
  nobody,
  first = [],
  firstMark,
}: {
  readonly eventId: EventId;
  readonly selected: MemberId | undefined;
  readonly size: 'large' | 'compact';
  readonly onPick: (member: RosterMember) => void;
  /** «Ningú», after the names: only when switching from the header's chip. */
  readonly nobody?: { readonly selected: boolean; readonly onPick: () => void };
  /** Members to put first, marked with `firstMark` (a delivery's runners: whoever has its table). */
  readonly first?: readonly MemberId[];
  readonly firstMark?: string;
}): ReactNode {
  const theme = useTheme();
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
          <Skeleton key={index} width={basis} height={size === 'large' ? 150 : 116} radius={theme.radii.card} />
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
      {runnerOrder(roster.data, first).map((member) => (
        <View key={member.id} style={{ flexBasis: basis, flexGrow: 0 }}>
          <MemberTile
            member={member}
            selected={member.id === selected}
            size={size}
            mark={first.includes(member.id) ? firstMark : undefined}
            onPick={onPick}
          />
        </View>
      ))}
      {nobody === undefined ? null : (
        <View style={{ flexBasis: basis, flexGrow: 0 }}>
          <NobodyTile selected={nobody.selected} onPick={nobody.onPick} />
        </View>
      )}
    </View>
  );
}

function UnverifiedNote({ loud }: { readonly loud: boolean }): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        paddingVertical: loud ? 14 : 0,
        paddingHorizontal: loud ? 20 : 0,
        borderRadius: theme.radii.card,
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

/** «Sortir del mode tauleta», at the picker's foot and apart from the names: for a manager, with their PIN. */
function LeaveFooter({ onLeave }: { readonly onLeave: () => void }): ReactNode {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 12,
        marginTop: 6,
        paddingTop: 16,
        borderTopWidth: 2,
        borderStyle: 'dashed',
        borderColor: colors.line,
      }}
    >
      <Button label={tb.leave.action} icon="logout" variant="soft" size="sm" onPress={onLeave} />
      <Text variant="sub" style={{ flexShrink: 1 }}>
        {tb.leave.hint}
      </Text>
    </View>
  );
}

/**
 * The name picker as a dialog:
 * - `switch`, from the header's chip: «Qui fa servir la tauleta?», the names, «Ningú» to free the tablet, and at the
 *   foot «Sortir del mode tauleta» when `onLeave` is given;
 * - `ask`, from a change made with nobody picked: «Qui ets?» and the names; the change goes on once one is tapped.
 */
export function NamePickerDialog({
  eventId,
  open,
  acting,
  purpose,
  onClose,
  onPicked,
  onNobody,
  onLeave,
}: {
  readonly eventId: EventId;
  readonly open: boolean;
  readonly acting: ActingMember | undefined;
  readonly purpose: 'switch' | 'ask';
  readonly onClose: () => void;
  readonly onPicked: (acting: ActingMember) => void;
  /** «Ningú»: the acting member was cleared. Switching only. */
  readonly onNobody?: () => void;
  /** «Sortir del mode tauleta». Switching only; left out, not offered (the demo). */
  readonly onLeave?: (() => void) | undefined;
}): ReactNode {
  const asking = purpose === 'ask';
  return (
    <BarModal open={open} onClose={onClose} title={asking ? tb.picker.ask : tb.picker.title} maxWidth={640}>
      <ScrollView contentContainerStyle={{ gap: 16 }}>
        {asking ? (
          <Text variant="lead" tone="secondary">
            {tb.picker.tapYourName}
          </Text>
        ) : null}
        <MemberGrid
          eventId={eventId}
          selected={acting?.memberId}
          size="compact"
          onPick={(member) => {
            onPicked(pickActingMember(eventId, member));
          }}
          {...(asking || onNobody === undefined
            ? {}
            : {
                nobody: {
                  selected: acting === undefined,
                  onPick: () => {
                    sounds.unlock();
                    // Already free: nothing changes, the picker just closes.
                    if (acting === undefined) {
                      onClose();
                      return;
                    }
                    clearActingMember(eventId);
                    onNobody();
                  },
                },
              })}
        />
        <UnverifiedNote loud={asking} />
        {asking || onLeave === undefined ? null : <LeaveFooter onLeave={onLeave} />}
      </ScrollView>
    </BarModal>
  );
}

/**
 * «Qui se l'emporta?» (screens.md › Sidebar): who carries a delivery the bar marks on its way. The same grid, with
 * whoever has the delivery's table first («La seva taula»). It picks a runner: who is using the tablet doesn't change.
 */
export function RunnerPickerDialog({
  eventId,
  open,
  first,
  carrier,
  onClose,
  onPick,
}: {
  readonly eventId: EventId;
  readonly open: boolean;
  /** Whoever has the delivery's table: the likely runners. */
  readonly first: readonly MemberId[];
  /** Who carries it now, when changing the runner. */
  readonly carrier: MemberId | undefined;
  readonly onClose: () => void;
  readonly onPick: (runner: RosterMember) => void;
}): ReactNode {
  return (
    <BarModal open={open} onClose={onClose} title={tb.picker.runnerTitle} maxWidth={640}>
      <ScrollView contentContainerStyle={{ gap: 16 }}>
        <MemberGrid
          eventId={eventId}
          selected={carrier}
          size="compact"
          first={first}
          firstMark={tb.picker.theirTable}
          onPick={onPick}
        />
        <Text variant="body" tone="secondary">
          {tb.picker.runnerNote}
        </Text>
      </ScrollView>
    </BarModal>
  );
}

/** After a pick: «Ara: Pau», with the success haptic. */
export function announcePick(acting: ActingMember): void {
  haptics.success();
  toast.info(tb.header.acting(acting.shortName));
}

/** After «Ningú»: the tablet is free (its tile already played the selection tick). */
export function announceNobody(): void {
  toast.info(tb.picker.freed);
}

// «Qui ets?» ---------------------------------------------------------------------------------------------------------

const whoAreYou = createQuestion<{ readonly eventId: EventId }, ActingMember>();

/**
 * The «Qui ets?» picker, for a change made on a shared device with nobody picked. Mounted once, in the root layout
 * (src/app/_layout.tsx), beside the approval's host, so the bar view and an order opened over it both use it.
 */
export function ActingAskHost(): ReactNode {
  const open = useSyncExternalStore(whoAreYou.subscribe, whoAreYou.current, whoAreYou.current);
  if (open === null) return null;
  return (
    <NamePickerDialog
      key={open.id}
      eventId={open.question.eventId}
      open
      acting={undefined}
      purpose="ask"
      onClose={() => {
        whoAreYou.settle(undefined);
      }}
      onPicked={(picked) => {
        announcePick(picked);
        whoAreYou.settle(picked);
      }}
    />
  );
}

/**
 * Runs a change with who does it (acting-gate.ts): at once on a personal device or when someone is picked; with
 * nobody picked on a shared device, after «Qui ets?», with no second tap. Closing the picker drops it, sending nothing.
 * Use `turn.actor` in the change's input, never a value read before the tap: the picker may have just set it.
 */
export function withActor(
  eventId: EventId,
  shared: SharedOrUnknown,
  run: (turn: ActorTurn<ActingMember>) => void,
): void {
  withActorTurn({ shared, current: currentActingMember(eventId), ask: () => whoAreYou.ask({ eventId }) }, run);
}

/** `withActor` for screens outside the bar view (an order opened over it): the device and event from `GET /me`. */
export function useWithActor(): (run: (turn: ActorTurn<ActingMember>) => void) => void {
  const { me } = useMe();
  const eventId = useOptionalEventId() ?? me?.device.eventId;
  // Until `GET /me` answers, the device counts as shared (acting-gate.ts › SharedOrUnknown), never as personal.
  const shared = sharedOf(me?.device.kind);
  return (run) => {
    withActorTurn(
      {
        shared,
        current: eventId === undefined ? undefined : currentActingMember(eventId),
        // Without an event there's no one to pick from: a change that needs a name doesn't go.
        ask: () => (eventId === undefined ? Promise.resolve(undefined) : whoAreYou.ask({ eventId })),
      },
      run,
    );
  };
}
