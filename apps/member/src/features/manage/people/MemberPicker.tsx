import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { emailInQuery, memberKindForEmail, searchMembers, type MemberId } from '@comandes/domain';

import { fade, listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useTheme } from '@/theme';
import { Avatar, Card, Glyph, ListRow, Pill, SearchField, Sheet, Skeleton, Text, type PillTone } from '@/ui';

import { m } from '../strings.ts';

/** What the picker shows of a member: the people comandes knows (`GET /events/{id}/known-members`, or the admin's list). */
export interface PickerMember {
  readonly id: MemberId;
  readonly name: string;
  readonly shortName: string;
  readonly email: string;
  readonly avatarUrl?: string;
}

/** A typed address an invitation can't take: Barrakudes accounts sign in without one. */
export function invitationEmailProblem(email: string): string | undefined {
  return memberKindForEmail(email) === 'barrakudes' ? m.people.barrakudesNoInvite : undefined;
}

/** Typing a whole email that no member has offers it as someone new. */
export interface EmailFallback {
  readonly onPick: (email: string) => void;
  /** The row's title, «Convidar nom@exemple.com» by default. */
  readonly label?: (email: string) => string;
  /** Why this address can't be used here (it shows instead of the row's action). */
  readonly problem?: (email: string) => string | undefined;
}

export interface MemberSearchProps<T extends PickerMember> {
  /** Undefined while they load. */
  readonly members: readonly T[] | undefined;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly onPick: (member: T) => void;
  /** Why a member can't be picked here, as a pill («Ja hi té accés»); they show, greyed. */
  readonly unavailable?: (member: T) => string | undefined;
  /** A pill on a member who can be picked («Amb invitació»). */
  readonly note?: (member: T) => { readonly label: string; readonly tone: PillTone } | undefined;
  readonly email?: EmailFallback;
  /** How many rows show before «N més. Escriu per afinar.». */
  readonly limit?: number;
  readonly autoFocus?: boolean;
}

const ROW_LIMIT = 60;

/**
 * The member picker's search and results (inline, for a form that's already a sheet): everyone comandes knows, by
 * photo and name, found by any part of the name or email, without accents. A whole email nobody has becomes a row to
 * invite someone new.
 */
export function MemberSearch<T extends PickerMember>({
  members,
  query,
  onQueryChange,
  onPick,
  unavailable,
  note,
  email,
  limit = ROW_LIMIT,
  autoFocus = false,
}: MemberSearchProps<T>): ReactNode {
  const { colors } = useTheme();
  const found = members === undefined ? [] : searchMembers(members, query);
  const shown = found.slice(0, limit);
  const typed = emailInQuery(query);
  const offerEmail = email !== undefined && typed !== undefined && found.length === 0;
  const problem = offerEmail ? email.problem?.(typed) : undefined;

  const pick = (member: T): void => {
    haptics.selection();
    onPick(member);
  };

  return (
    <View style={{ gap: 12 }}>
      <SearchField
        value={query}
        onChangeText={onQueryChange}
        placeholder={m.picker.search}
        accessibilityLabel={m.picker.search}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        autoFocus={autoFocus}
        returnKeyType="search"
      />
      {offerEmail ? (
        <Animated.View entering={fade.entering} exiting={fade.exiting}>
          <Card variant="well" padding={14} style={{ paddingVertical: 2 }}>
            <ListRow
              title={email.label?.(typed) ?? m.picker.inviteEmail(typed)}
              subtitle={problem ?? m.picker.newPerson}
              leading={
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: problem === undefined ? colors.primarySoft : colors.surface2,
                  }}
                >
                  <Glyph name="mail" color={problem === undefined ? colors.primary : colors.text3} size={20} />
                </View>
              }
              {...(problem === undefined
                ? {
                    onPress: () => {
                      haptics.selection();
                      email.onPick(typed);
                    },
                  }
                : {})}
            />
          </Card>
        </Animated.View>
      ) : null}
      {members === undefined ? (
        <Card variant="well" padding={14} style={{ gap: 10 }}>
          <Skeleton height={44} />
          <Skeleton height={44} />
          <Skeleton height={44} />
        </Card>
      ) : shown.length > 0 ? (
        <Card variant="well" padding={14} style={{ paddingVertical: 2 }}>
          {shown.map((member, index) => {
            const blocked = unavailable?.(member);
            const pill = blocked === undefined ? note?.(member) : { label: blocked, tone: 'neutral' as const };
            const subtitle = member.name === member.shortName ? member.email : `${member.name} · ${member.email}`;
            return (
              <Animated.View
                key={member.id}
                entering={listItem.entering}
                exiting={listItem.exiting}
                layout={listItem.layout}
                style={{ opacity: blocked === undefined ? 1 : 0.6 }}
              >
                <ListRow
                  title={member.shortName}
                  subtitle={subtitle}
                  leading={<Avatar name={member.shortName} seed={member.id} photo={member.avatarUrl} size={40} />}
                  {...(pill === undefined ? {} : { trailing: <Pill label={pill.label} tone={pill.tone} /> })}
                  divider={index < shown.length - 1}
                  {...(blocked === undefined
                    ? {
                        onPress: () => {
                          pick(member);
                        },
                        accessibilityLabel: m.picker.pickA11y(member.name),
                      }
                    : { accessibilityLabel: `${member.name}: ${blocked}` })}
                />
              </Animated.View>
            );
          })}
        </Card>
      ) : offerEmail ? null : (
        <Animated.View entering={fade.entering}>
          <Text variant="sub" style={{ paddingHorizontal: 4 }}>
            {m.picker.noOne}
          </Text>
        </Animated.View>
      )}
      {found.length > shown.length ? (
        <Text variant="caption" style={{ paddingHorizontal: 4 }}>
          {m.picker.more(found.length - shown.length)}
        </Text>
      ) : null}
      {email !== undefined && typed === undefined && query.trim() !== '' ? (
        <Text variant="caption" style={{ paddingHorizontal: 4 }}>
          {m.picker.typeEmail}
        </Text>
      ) : null}
    </View>
  );
}

export interface MemberPickerProps<T extends PickerMember> extends Omit<
  MemberSearchProps<T>,
  'query' | 'onQueryChange' | 'autoFocus'
> {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly lead?: string;
}

/**
 * The member picker, in a sheet: wherever a manager or an admin adds a person (a manager, an invitation, someone's
 * tables). It closes before `onPick` runs, so the confirmation that follows shows on its own.
 */
export function MemberPicker<T extends PickerMember>({
  open,
  onClose,
  title,
  lead,
  onPick,
  email,
  ...search
}: MemberPickerProps<T>): ReactNode {
  const [query, setQuery] = useState('');
  const close = (): void => {
    setQuery('');
    onClose();
  };
  return (
    <Sheet open={open} onClose={close} title={title} snapPoints={[0.85]}>
      {lead === undefined ? null : <Text variant="sub">{lead}</Text>}
      <MemberSearch
        {...search}
        query={query}
        onQueryChange={setQuery}
        autoFocus
        onPick={(member) => {
          close();
          onPick(member);
        }}
        {...(email === undefined
          ? {}
          : {
              email: {
                ...email,
                onPick: (address: string) => {
                  close();
                  email.onPick(address);
                },
              },
            })}
      />
    </Sheet>
  );
}
