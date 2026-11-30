import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { EventId } from '@comandes/domain';

import { useOptimisticMutation } from '@/api';
import { eventsQuery, invitationsQuery, membersQuery } from '@/features/manage/data/queries';
import type { Invitation } from '@/features/manage/data/types';
import { guardChange } from '@/features/manage/guard';
import { revokeInvitation } from '@/features/manage/mutations';
import { listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useTheme } from '@/theme';
import { Button, Card, Glyph, Pill, SegmentedControl, Sheet, Text, TextField, toast, type PillTone } from '@/ui';

import { EMAIL_PATTERN, shortDateTime } from './format.ts';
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

function InviteSheet({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }): ReactNode {
  const events = useQuery(eventsQuery()).data ?? [];
  const create = useOptimisticMutation(createInvitation);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'events' | 'permanent'>('events');
  const [picked, setPicked] = useState<EventId[]>([]);
  const [tried, setTried] = useState(false);
  const pickable = events.filter((event) => event.status !== 'closed');
  const emailOk = EMAIL_PATTERN.test(email.trim());
  const valid = emailOk && (kind === 'permanent' || picked.length > 0);

  const submit = async (): Promise<void> => {
    setTried(true);
    if (!valid) return;
    const names = picked.map((id) => events.find((event) => event.id === id)?.name ?? id).join(', ');
    const guard = await guardChange({
      title: a.invitations.sendAsk(email.trim()),
      message: kind === 'permanent' ? a.invitations.sendDetailPermanent : a.invitations.sendDetailEvents(names),
      confirmLabel: a.invitations.sendYes,
      action: 'invitation.createAny',
    });
    if (guard === null) return;
    create.mutate(
      {
        invitation: {
          email: email.trim(),
          ...(name.trim() === '' ? {} : { name: name.trim() }),
          access: kind === 'permanent' ? { kind: 'permanent' } : { kind: 'events', eventIds: picked },
        },
        ...guard,
      },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: a.invitations.sent(email.trim()) });
          setEmail('');
          setName('');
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
      <TextField
        label={a.invitations.email}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        keyboardType="email-address"
        autoComplete="email"
        placeholder="nom@exemple.com"
        {...(tried && !emailOk ? { error: a.invitations.badEmail } : {})}
      />
      <TextField label={a.invitations.name} value={name} onChangeText={setName} />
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
