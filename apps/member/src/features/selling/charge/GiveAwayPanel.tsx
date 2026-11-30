import type { ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import {
  COLLABORATOR_KINDS,
  GIVE_AWAY_RECIPIENTS,
  sameCollaboratorName,
  type GiveAwayRecipient,
  type MemberId,
} from '@comandes/domain';

import type { Collaborator } from '@/api';
import { fade, listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useTheme } from '@/theme';
import { Avatar, Chip, Glyph, PressableScale, Text, TextField, type GlyphName } from '@/ui';

import type { RosterMember } from '../data/queries.ts';
import { s } from '../strings.ts';
import type { ChargeView } from './charge-machine.ts';
import {
  allowanceLine,
  allowanceWarning,
  MAX_GIVE_AWAY_NOTE,
  pickedCollaborator,
  type GiveAwayEvent,
} from './give-away.ts';

const RECIPIENT_GLYPH: Readonly<Record<GiveAwayRecipient, GlyphName>> = {
  collaborator: 'users',
  member: 'me',
  customer: 'table',
  other: 'edit',
};

/**
 * «Invitació» › «A qui?»: four big chips (Col·laborador, Membre, Client, Altres), then who exactly. A collaborator
 * shows «Queden N» from their allowance, and going past it warns (the warning haptic and a line under the list) but
 * never stops the give-away. «Nou» adds one right here with a name and a kind. The logic is give-away.ts.
 */
export function GiveAwayPanel({
  screen,
  collaborators,
  roster,
  me,
  units,
  dispatch,
}: {
  readonly screen: Extract<ChargeView, { view: 'giveAway' }>;
  readonly collaborators: readonly Collaborator[];
  readonly roster: readonly RosterMember[];
  /** Who «Membre» starts on: me, or the acting member on a shared device. */
  readonly me: MemberId | undefined;
  /** The units being given away, for the allowance check. */
  readonly units: number;
  readonly dispatch: (event: GiveAwayEvent) => void;
}): ReactNode {
  const picked = pickedCollaborator(screen, collaborators);
  const warning = allowanceWarning(picked, units);
  return (
    <View style={{ gap: 14 }}>
      <Text variant="section" size={22} accessibilityRole="header">
        {s.giveAway.title}
      </Text>
      <View
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}
        role="radiogroup"
        accessibilityLabel={s.giveAway.title}
      >
        {GIVE_AWAY_RECIPIENTS.map((to) => (
          <RecipientChip
            key={to}
            to={to}
            picked={screen.to === to}
            onPress={() => {
              dispatch(
                to === 'member' && me !== undefined
                  ? { type: 'giveAwayTo', to, memberId: me }
                  : { type: 'giveAwayTo', to },
              );
            }}
          />
        ))}
      </View>
      {screen.to === undefined ? null : (
        <Animated.View key={screen.to} entering={fade.entering} style={{ gap: 12 }}>
          {screen.to === 'collaborator' ? (
            <CollaboratorPick
              screen={screen}
              collaborators={collaborators}
              units={units}
              warning={warning}
              dispatch={dispatch}
            />
          ) : screen.to === 'member' ? (
            <MemberPick roster={roster} me={me} picked={screen.memberId} dispatch={dispatch} />
          ) : (
            <TextField
              label={screen.to === 'other' ? s.giveAway.note : s.giveAway.noteOptional}
              placeholder={screen.to === 'other' ? s.giveAway.notePlaceholder : s.giveAway.customerPlaceholder}
              value={screen.note}
              onChangeText={(note) => {
                dispatch({ type: 'giveAwayNote', note });
              }}
              maxLength={MAX_GIVE_AWAY_NOTE}
              autoFocus={screen.to === 'other'}
            />
          )}
        </Animated.View>
      )}
    </View>
  );
}

/** One of «A qui?»'s big chips: its glyph, its word, and a hint under it. */
function RecipientChip({
  to,
  picked,
  onPress,
}: {
  readonly to: GiveAwayRecipient;
  readonly picked: boolean;
  readonly onPress: () => void;
}): ReactNode {
  const { colors, radii } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      role="radio"
      accessibilityLabel={s.giveAway.to[to]}
      accessibilityHint={s.giveAway.toHint[to]}
      accessibilityState={{ checked: picked }}
      containerStyle={{ width: '47%', flexGrow: 1 }}
      style={{
        minHeight: 72,
        borderRadius: radii.card,
        paddingHorizontal: 14,
        paddingVertical: 12,
        gap: 2,
        justifyContent: 'center',
        backgroundColor: picked ? colors.primary : colors.surface,
        borderWidth: 2,
        borderColor: picked ? colors.primary : colors.line,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Glyph name={RECIPIENT_GLYPH[to]} size={22} color={picked ? colors.onPrimary : colors.primary} />
        <Text variant="section" size={18} {...(picked ? { tone: 'onPrimary' as const } : {})}>
          {s.giveAway.to[to]}
        </Text>
      </View>
      <Text variant="sub" {...(picked ? { tone: 'onPrimary' as const } : {})}>
        {s.giveAway.toHint[to]}
      </Text>
    </PressableScale>
  );
}

function CollaboratorPick({
  screen,
  collaborators,
  units,
  warning,
  dispatch,
}: {
  readonly screen: Extract<ChargeView, { view: 'giveAway' }>;
  readonly collaborators: readonly Collaborator[];
  readonly units: number;
  readonly warning: string | undefined;
  readonly dispatch: (event: GiveAwayEvent) => void;
}): ReactNode {
  const pick = (collaborator: Collaborator): void => {
    // Going past the allowance is allowed: the tap still picks, with a warning tick instead of a plain one.
    if (allowanceWarning(collaborator, units) !== undefined) haptics.warning();
    dispatch({ type: 'giveAwayCollaborator', collaboratorId: collaborator.id });
  };
  const known =
    screen.adding === undefined || screen.adding.name.trim() === ''
      ? undefined
      : collaborators.find((candidate) => sameCollaboratorName(candidate.name, screen.adding?.name ?? ''));
  return (
    <View style={{ gap: 10 }}>
      <Text variant="label">{s.giveAway.whichCollaborator}</Text>
      {collaborators.length === 0 && screen.adding === undefined ? <Text variant="sub">{s.giveAway.none}</Text> : null}
      <View style={{ gap: 8 }} role="radiogroup" accessibilityLabel={s.giveAway.whichCollaborator}>
        {collaborators.map((collaborator) => (
          <CollaboratorRow
            key={collaborator.id}
            collaborator={collaborator}
            picked={screen.collaboratorId === collaborator.id}
            onPress={() => {
              pick(collaborator);
            }}
          />
        ))}
      </View>
      {warning === undefined ? null : (
        <Animated.View entering={fade.entering} accessibilityLiveRegion="polite">
          <Text variant="sub" tone="warn">
            {warning}
          </Text>
        </Animated.View>
      )}
      {screen.adding === undefined ? (
        <Chip
          label={s.giveAway.add}
          glyph="plus"
          variant="soft"
          size="lg"
          accessibilityLabel={s.giveAway.addA11y}
          onPress={() => {
            dispatch({ type: 'giveAwayAdd' });
          }}
          style={{ alignSelf: 'flex-start' }}
        />
      ) : (
        <Animated.View entering={listItem.entering} style={{ gap: 10 }}>
          <TextField
            label={s.giveAway.name}
            placeholder={s.giveAway.namePlaceholder}
            value={screen.adding.name}
            onChangeText={(name) => {
              dispatch({ type: 'giveAwayAddName', name });
            }}
            maxLength={40}
            autoFocus
          />
          {known === undefined ? null : <Text variant="sub">{s.giveAway.nameKnown(known.name)}</Text>}
          <Text variant="label">{s.giveAway.kind}</Text>
          <View
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
            role="radiogroup"
            accessibilityLabel={s.giveAway.kind}
          >
            {COLLABORATOR_KINDS.map((kind) => (
              <Chip
                key={kind}
                label={s.giveAway.kinds[kind]}
                role="radio"
                variant="soft"
                selected={screen.adding?.kind === kind}
                onPress={() => {
                  dispatch({ type: 'giveAwayAddKind', kind });
                }}
              />
            ))}
          </View>
        </Animated.View>
      )}
    </View>
  );
}

function CollaboratorRow({
  collaborator,
  picked,
  onPress,
}: {
  readonly collaborator: Collaborator;
  readonly picked: boolean;
  readonly onPress: () => void;
}): ReactNode {
  const { colors, radii } = useTheme();
  const line = allowanceLine(collaborator);
  const kind = s.giveAway.kinds[collaborator.kind];
  return (
    <PressableScale
      onPress={onPress}
      haptic={false}
      role="radio"
      accessibilityLabel={`${collaborator.name}, ${kind}, ${line.text}`}
      accessibilityState={{ checked: picked }}
      style={{
        minHeight: 56,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: radii.card,
        backgroundColor: picked ? colors.primarySoft : colors.surface,
        borderWidth: 2,
        borderColor: picked ? colors.primary : colors.line,
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="section" size={17}>
          {collaborator.name}
        </Text>
        <Text variant="sub">{kind}</Text>
      </View>
      <Text variant="label" tone={line.tone}>
        {line.text}
      </Text>
      <Glyph name={picked ? 'check' : 'chevronRight'} size={20} color={picked ? colors.primary : colors.text3} />
    </PressableScale>
  );
}

function MemberPick({
  roster,
  me,
  picked,
  dispatch,
}: {
  readonly roster: readonly RosterMember[];
  readonly me: MemberId | undefined;
  readonly picked: MemberId | undefined;
  readonly dispatch: (event: GiveAwayEvent) => void;
}): ReactNode {
  // Me first, then everyone by short name.
  const members = [...roster].sort((a, b) =>
    a.id === me ? -1 : b.id === me ? 1 : a.shortName.localeCompare(b.shortName, 'ca'),
  );
  return (
    <View style={{ gap: 10 }}>
      <Text variant="label">{s.giveAway.whichMember}</Text>
      <View
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
        role="radiogroup"
        accessibilityLabel={s.giveAway.whichMember}
      >
        {members.map((member) => (
          <MemberChip
            key={member.id}
            member={member}
            mine={member.id === me}
            picked={picked === member.id}
            onPress={() => {
              dispatch({ type: 'giveAwayMember', memberId: member.id });
            }}
          />
        ))}
      </View>
    </View>
  );
}

function MemberChip({
  member,
  mine,
  picked,
  onPress,
}: {
  readonly member: RosterMember;
  readonly mine: boolean;
  readonly picked: boolean;
  readonly onPress: () => void;
}): ReactNode {
  const { colors, radii } = useTheme();
  const label = mine ? s.giveAway.me(member.shortName) : member.shortName;
  return (
    <PressableScale
      onPress={onPress}
      role="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: picked }}
      style={{
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingLeft: 6,
        paddingRight: 14,
        borderRadius: radii.pill,
        backgroundColor: picked ? colors.primary : colors.surface,
        borderWidth: 2,
        borderColor: picked ? colors.primary : colors.line,
      }}
    >
      <Avatar name={member.shortName} seed={member.id} photo={member.avatarUrl} size={34} />
      <Text variant="section" size={16} {...(picked ? { tone: 'onPrimary' as const } : {})}>
        {label}
      </Text>
    </PressableScale>
  );
}
