import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { EventId } from '@comandes/domain';

import { useOptimisticMutation } from '@/api';
import { eventsQuery, invitationsQuery, membersQuery } from '@/features/manage/data/queries';
import type { Invitation, Member } from '@/features/manage/data/types';
import { guardChange } from '@/features/manage/guard';
import { revokeInvitation } from '@/features/manage/mutations';
import { invitationEmailProblem, MemberSearch } from '@/features/manage/people/MemberPicker';
import { listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useTheme } from '@/theme';
import {
  Avatar,
  Button,
  Card,
  Chip,
  Glyph,
  ListRow,
  Pill,
  SegmentedControl,
  Sheet,
  Text,
  TextField,
  toast,
  type PillTone,
} from '@/ui';

import { shortDateTime } from './format.ts';
import { createInvitation } from './mutations.ts';
import { ChoiceChips, FieldGroup, Loaded, MultiChips } from './parts.tsx';
import { AdminPage, useAdminWide } from './shell.tsx';
import { a } from './strings.ts';

const statusTone: Readonly<Record<Invitation['status'], PillTone>> = {
  pending: 'warn',
  accepted: 'ok',
  revoked: 'bad',
  expired: 'neutral',
};

/** Invitations (screens.md › Admin › Invitations): to any events, or permanently. */
export function InvitationsScreen(): ReactNode {
  const query = useQuery(invitationsQuery());
  const events = useQuery(eventsQuery()).data ?? [];
  const members = useQuery(membersQuery()).data ?? [];
  const [filter, setFilter] = useState<'all' | 'pending'>('all');
  const [adding, setAdding] = useState(false);
  const wide = useAdminWide();
  const eventName = (id: EventId): string => events.find((event) => event.id === id)?.name ?? id;
  const memberName = (id: string): string => members.find((member) => member.id === id)?.shortName ?? '—';

  return (
    <AdminPage
      title={a.sections.invitations}
      headerRight={
        <Button
          label={a.invitations.add}
          size="sm"
          variant="primary"
          icon="plus"
          onPress={() => {
            setAdding(true);
          }}
        />
      }
    >
      <Text variant="body" tone="secondary">
        {a.invitations.lead}
      </Text>
      <SegmentedControl
        accessibilityLabel={a.sections.invitations}
        value={filter}
        onChange={setFilter}
        segments={[
          { value: 'all', label: a.invitations.filterAll },
          { value: 'pending', label: a.invitations.filterPending },
        ]}
      />
      <Loaded query={query}>
        {(invitations) => {
          const shown = invitations.filter((invitation) => filter === 'all' || invitation.status === 'pending');
          return shown.length === 0 ? (
            <Text variant="sub">{a.invitations.empty}</Text>
          ) : (
            <View style={wide ? { flexDirection: 'row', flexWrap: 'wrap', gap: 12 } : { gap: 10 }}>
              {shown.map((invitation) => (
                <Animated.View
                  key={invitation.id}
                  entering={listItem.entering}
                  layout={listItem.layout}
                  style={wide ? { width: '48.5%' } : undefined}
                >
                  <InvitationCard
                    invitation={invitation}
                    access={
                      invitation.access.kind === 'permanent'
                        ? a.invitations.forever
                        : a.invitations.forEvents(invitation.access.eventIds.map(eventName).join(', '))
                    }
                    by={a.invitations.invitedBy(memberName(invitation.invitedBy), shortDateTime(invitation.createdAt))}
                  />
                </Animated.View>
              ))}
            </View>
          );
        }}
      </Loaded>
      <InviteSheet
        open={adding}
        onClose={() => {
          setAdding(false);
        }}
      />
    </AdminPage>
  );
}

function InvitationCard({
  invitation,
  access,
  by,
}: {
  readonly invitation: Invitation;
  readonly access: string;
  readonly by: string;
}): ReactNode {
  const { colors } = useTheme();
  const revoke = useOptimisticMutation(revokeInvitation);
  const open = invitation.status === 'pending' || invitation.status === 'accepted';
  const ask = async (): Promise<void> => {
    const guard = await guardChange({
      title: a.invitations.revokeAsk(invitation.email),
      message: a.invitations.revokeDetail,
      confirmLabel: a.invitations.revokeYes,
      tone: 'danger',
      action: 'invitation.createAny',
      targetId: invitation.id,
    });
    if (guard === null) return;
    revoke.mutate(
      { invitationId: invitation.id, ...guard },
      {
        onSuccess: () => {
          haptics.warning();
          toast.show({ message: a.invitations.revoked });
        },
      },
    );
  };
  return (
    <Card padding={14} style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Glyph name="mail" color={colors.text2} />
        <Text variant="lead" size={16} style={{ flex: 1 }} numberOfLines={1} selectable>
          {invitation.email}
        </Text>
        <Pill label={a.invitations.status[invitation.status]} tone={statusTone[invitation.status]} />
      </View>
      <Text variant="body">{access}</Text>
      <Text variant="sub">{by}</Text>
      {open ? (
        <Button
          label={a.invitations.revoke}
          size="sm"
          variant="danger"
          style={{ alignSelf: 'flex-start' }}
          onPress={() => {
            void ask();
          }}
        />
      ) : null}
    </Card>
  );
}

/** Who an invitation is for: someone comandes knows (from an earlier event), or a new address. */
interface Invitee {
  readonly email: string;
  readonly member?: Member;
}

function InviteSheet({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }): ReactNode {
  const { colors } = useTheme();
  const events = useQuery(eventsQuery()).data ?? [];
  const members = useQuery(membersQuery()).data;
  const create = useOptimisticMutation(createInvitation);
  const [query, setQuery] = useState('');
  const [invitee, setInvitee] = useState<Invitee | undefined>(undefined);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'events' | 'permanent'>('events');
  const [picked, setPicked] = useState<EventId[]>([]);
  const [tried, setTried] = useState(false);
  const pickable = events.filter((event) => event.status !== 'closed');
  const valid = invitee !== undefined && (kind === 'permanent' || picked.length > 0);
  const choose = (next: Invitee | undefined): void => {
    setInvitee(next);
    setQuery('');
    setName('');
  };

  const submit = async (): Promise<void> => {
    setTried(true);
    if (!valid) return;
    const email = invitee.email;
    const names = picked.map((id) => events.find((event) => event.id === id)?.name ?? id).join(', ');
    const guard = await guardChange({
      title: a.invitations.sendAsk(invitee.member?.shortName ?? email),
      message: kind === 'permanent' ? a.invitations.sendDetailPermanent : a.invitations.sendDetailEvents(names),
      confirmLabel: a.invitations.sendYes,
      action: 'invitation.createAny',
    });
    if (guard === null) return;
    create.mutate(
      {
        invitation: {
          email,
          ...(invitee.member !== undefined || name.trim() === '' ? {} : { name: name.trim() }),
          access: kind === 'permanent' ? { kind: 'permanent' } : { kind: 'events', eventIds: picked },
        },
        ...guard,
      },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: a.invitations.sent(email) });
          choose(undefined);
          setPicked([]);
          setTried(false);
          onClose();
        },
      },
    );
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={a.invitations.addTitle}
      footer={
        <Button
          label={a.invitations.send}
          variant="primary"
          icon="mail"
          loading={create.isPending}
          onPress={() => {
            void submit();
          }}
        />
      }
    >
      <FieldGroup
        label={a.invitations.who}
        {...(tried && invitee === undefined ? { hint: a.invitations.pickSomeone } : {})}
      >
        {invitee === undefined ? (
          <MemberSearch
            members={members?.filter((member) => member.status === 'active')}
            query={query}
            onQueryChange={setQuery}
            limit={5}
            unavailable={(member) => (member.kind === 'barrakudes' ? a.invitations.noNeed : undefined)}
            onPick={(member) => {
              choose({ email: member.email, member });
            }}
            email={{
              problem: invitationEmailProblem,
              onPick: (email) => {
                choose({ email });
              },
            }}
          />
        ) : (
          <Card variant="well" padding={14} style={{ paddingVertical: 2 }}>
            <ListRow
              title={invitee.member?.shortName ?? invitee.email}
              subtitle={invitee.member === undefined ? a.invitations.newPerson : invitee.email}
              leading={
                invitee.member === undefined ? (
                  <Glyph name="mail" color={colors.primary} size={22} />
                ) : (
                  <Avatar
                    name={invitee.member.shortName}
                    seed={invitee.member.id}
                    photo={invitee.member.avatarUrl}
                    size={40}
                  />
                )
              }
              trailing={
                <Chip
                  variant="soft"
                  label={a.invitations.change}
                  onPress={() => {
                    choose(undefined);
                  }}
                />
              }
            />
          </Card>
        )}
      </FieldGroup>
      {invitee !== undefined && invitee.member === undefined ? (
        <TextField label={a.invitations.name} value={name} onChangeText={setName} maxLength={80} />
      ) : null}
      <FieldGroup label={a.invitations.access}>
        <ChoiceChips
          value={kind}
          onChange={setKind}
          options={[
            { value: 'events', label: a.invitations.events },
            { value: 'permanent', label: a.invitations.permanent },
          ]}
        />
      </FieldGroup>
      {kind === 'events' ? (
        <FieldGroup
          label={a.invitations.pickEvents}
          {...(tried && picked.length === 0 ? { hint: a.invitations.pickAtLeastOne } : {})}
        >
          <MultiChips
            values={picked}
            onChange={setPicked}
            options={pickable.map((event) => ({ value: event.id, label: event.name }))}
          />
        </FieldGroup>
      ) : (
        <Text variant="sub">{a.invitations.permanentHint}</Text>
      )}
    </Sheet>
  );
}
