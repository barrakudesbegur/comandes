import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import { z } from 'zod';

import type { EventId, MemberId } from '@comandes/domain';

import { useOptimisticMutation } from '@/api';
import { useMe } from '@/auth/session';
import { listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import {
  Avatar,
  Button,
  Card,
  Chip,
  Divider,
  ListRow,
  Pill,
  Screen,
  SearchField,
  Sheet,
  Skeleton,
  Text,
  TextField,
  toast,
  type PillTone,
} from '@/ui';

import { NotAllowed, SectionTitle } from '../components.tsx';
import {
  eventDevicesQuery,
  eventSettingsQuery,
  invitationsQuery,
  rosterQuery,
  stationsQuery,
} from '../data/queries.ts';
import type { Invitation, RosterMember } from '../data/types.ts';
import { when } from '../format.ts';
import { guardChange, useManagerAccess } from '../guard.tsx';
import { deleteManager, inviteToEvent, putManager, revokeDevice, revokeInvitation } from '../mutations.ts';
import { m } from '../strings.ts';

const Email = z.email();

const invitationTone: Readonly<Record<Invitation['status'], PillTone>> = {
  pending: 'warn',
  accepted: 'ok',
  revoked: 'neutral',
  expired: 'neutral',
};

/** People (screens.md › Manager tools › People): the event's managers, inviting someone from outside, shared devices. */
export function PeopleScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  return (
    <Screen title={m.people.title} {...(eyebrow === undefined ? {} : { eyebrow })}>
      {access.allowed ? (
        <>
          <Managers eventId={eventId} />
          <Invite eventId={eventId} />
          <Devices eventId={eventId} />
        </>
      ) : (
        <NotAllowed />
      )}
    </Screen>
  );
}

function Managers({ eventId }: { readonly eventId: EventId }): ReactNode {
  const event = useQuery(eventSettingsQuery(eventId)).data;
  const roster = useQuery(rosterQuery(eventId)).data ?? [];
  const { me } = useMe();
  const add = useOptimisticMutation(putManager);
  const remove = useOptimisticMutation(deleteManager);
  const [picking, setPicking] = useState(false);
  const [search, setSearch] = useState('');
  const byId = new Map(roster.map((member) => [member.id, member]));
  const managers = event?.managerIds ?? [];
  const others = roster
    .filter((member) => !managers.includes(member.id))
    .filter((member) => {
      const query = search.trim().toLocaleLowerCase('ca');
      return query === '' || `${member.name} ${member.shortName}`.toLocaleLowerCase('ca').includes(query);
    });

  const make = async (member: RosterMember): Promise<void> => {
    setPicking(false);
    const guard = await guardChange({
      title: m.people.addManagerAsk(member.shortName),
      message: m.people.addManagerDetail,
      confirmLabel: m.people.addManagerYes,
      action: 'manager.grant',
      eventId,
      targetId: member.id,
    });
    if (guard === null) return;
    add.mutate(
      { eventId, memberId: member.id, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: m.people.madeManager(member.shortName) });
        },
      },
    );
  };

  const unmake = async (memberId: MemberId, name: string): Promise<void> => {
    const guard = await guardChange({
      title: m.people.removeManagerAsk(name),
      message: m.people.removeManagerDetail,
      confirmLabel: m.people.removeManagerYes,
      tone: 'danger',
      action: 'manager.revoke',
      eventId,
      targetId: memberId,
    });
    if (guard === null) return;
    remove.mutate(
      { eventId, memberId, ...guard },
      { onSuccess: () => toast.show({ message: m.people.removedManager(name) }) },
    );
  };

  return (
    <>
      <SectionTitle title={m.people.managers} />
      <Text variant="sub">{m.people.managersHint}</Text>
      <Card padding={16} style={{ paddingVertical: 4 }}>
        {event === undefined ? (
          <Skeleton height={56} style={{ marginVertical: 8 }} />
        ) : (
          managers.map((id, index) => {
            const member = byId.get(id);
            const name = member?.shortName ?? '…';
            const self = me?.member.id === id;
            return (
              <Animated.View key={id} entering={listItem.entering} exiting={listItem.exiting} layout={listItem.layout}>
                <ListRow
                  title={self ? `${name} · ${m.people.you}` : name}
                  {...(member === undefined ? {} : { subtitle: member.name })}
                  leading={<Avatar name={name} seed={id} photo={member?.avatarUrl} size={40} />}
                  trailing={
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      {member !== undefined && !member.hasPin ? <Pill label={m.people.noPin} tone="warn" /> : null}
                      {managers.length > 1 ? (
                        <Chip
                          variant="soft"
                          label={m.people.removeManager}
                          accessibilityLabel={m.people.removeManagerAsk(name)}
                          onPress={() => {
                            void unmake(id, name);
                          }}
                        />
                      ) : null}
                    </View>
                  }
                  divider={index < managers.length - 1}
                />
              </Animated.View>
            );
          })
        )}
      </Card>
      <Button
        label={m.people.addManager}
        icon="plus"
        onPress={() => {
          setPicking(true);
        }}
      />
      <Sheet
        open={picking}
        onClose={() => {
          setPicking(false);
        }}
        title={m.people.pickMember}
        snapPoints={[0.7]}
      >
        <SearchField value={search} onChangeText={setSearch} />
        <Card variant="well" padding={14} style={{ paddingVertical: 2 }}>
          {others.map((member, index) => (
            <ListRow
              key={member.id}
              title={member.shortName}
              subtitle={member.name}
              leading={<Avatar name={member.shortName} seed={member.id} photo={member.avatarUrl} size={36} />}
              divider={index < others.length - 1}
              onPress={() => {
                void make(member);
              }}
            />
          ))}
        </Card>
      </Sheet>
    </>
  );
}

function Invite({ eventId }: { readonly eventId: EventId }): ReactNode {
  const event = useQuery(eventSettingsQuery(eventId)).data;
  const invitations = useQuery(invitationsQuery(eventId));
  const invite = useOptimisticMutation(inviteToEvent);
  const revoke = useOptimisticMutation(revokeInvitation);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);

  const send = async (): Promise<void> => {
    const address = email.trim();
    if (!Email.safeParse(address).success) {
      setError(m.people.badEmail);
      haptics.warning();
      return;
    }
    const guard = await guardChange({
      title: m.people.inviteAsk(address),
      message: m.people.inviteDetail(event?.name ?? ''),
      confirmLabel: m.people.sendInvite,
      action: 'invitation.createForEvent',
      eventId,
    });
    if (guard === null) return;
    invite.mutate(
      { eventId, email: address, name: name.trim(), ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: m.people.invited(address) });
          setEmail('');
          setName('');
        },
      },
    );
  };

  const cancel = async (invitation: Invitation): Promise<void> => {
    const guard = await guardChange({
      title: m.people.revokeAsk(invitation.email),
      message: m.people.revokeDetail,
      confirmLabel: m.people.revokeYes,
      tone: 'danger',
      action: 'invitation.createForEvent',
      eventId,
      targetId: invitation.id,
    });
    if (guard === null) return;
    revoke.mutate(
      { eventId, invitationId: invitation.id, ...guard },
      { onSuccess: () => toast.show({ message: m.people.revoked }) },
    );
  };

  const list = invitations.data ?? [];
  return (
    <>
      <SectionTitle title={m.people.invite} />
      <Card padding={16} style={{ gap: 12 }}>
        <Text variant="sub">{m.people.inviteLead}</Text>
        <TextField
          label={m.people.email}
          placeholder={m.people.emailPlaceholder}
          value={email}
          onChangeText={(text) => {
            setEmail(text);
            setError(undefined);
          }}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          {...(error === undefined ? {} : { error })}
        />
        <TextField label={m.people.nameOptional} value={name} onChangeText={setName} maxLength={80} />
        <Button
          label={m.people.sendInvite}
          icon="mail"
          variant="primary"
          disabled={email.trim() === ''}
          loading={invite.isPending}
          onPress={() => {
            void send();
          }}
        />
      </Card>
      <SectionTitle title={m.people.invitations} />
      <Card padding={16} style={{ paddingVertical: 4 }}>
        {invitations.data === undefined ? (
          <Skeleton height={56} style={{ marginVertical: 8 }} />
        ) : list.length === 0 ? (
          <Text variant="bodyStrong" tone="secondary" style={{ paddingVertical: 14 }}>
            {m.people.noInvitations}
          </Text>
        ) : (
          list.map((invitation, index) => (
            <ListRow
              key={invitation.id}
              title={invitation.email}
              subtitle={when(invitation.createdAt)}
              trailing={
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Pill label={m.people.invitationStatus[invitation.status]} tone={invitationTone[invitation.status]} />
                  {invitation.status === 'pending' || invitation.status === 'accepted' ? (
                    <Chip
                      variant="soft"
                      label={m.people.revoke}
                      accessibilityLabel={m.people.revokeA11y(invitation.email)}
                      onPress={() => {
                        void cancel(invitation);
                      }}
                    />
                  ) : null}
                </View>
              }
              divider={index < list.length - 1}
            />
          ))
        )}
      </Card>
    </>
  );
}

function Devices({ eventId }: { readonly eventId: EventId }): ReactNode {
  const devices = useQuery(eventDevicesQuery(eventId));
  const stations = useQuery(stationsQuery(eventId)).data ?? [];
  const revoke = useOptimisticMutation(revokeDevice);
  const shared = (devices.data ?? []).filter((device) => device.kind === 'shared' && device.revokedAt === undefined);
  const renderedAt = devices.dataUpdatedAt;

  const remove = async (id: (typeof shared)[number]['id'], name: string): Promise<void> => {
    const guard = await guardChange({
      title: m.people.revokeDeviceAsk(name),
      message: m.people.revokeDeviceDetail,
      confirmLabel: m.people.revokeDevice,
      tone: 'danger',
      action: 'device.revoke',
      eventId,
      targetId: id,
    });
    if (guard === null) return;
    revoke.mutate(
      { eventId, deviceId: id, ...guard },
      { onSuccess: () => toast.show({ message: m.people.revokedDevice }) },
    );
  };

  return (
    <>
      <SectionTitle title={m.people.devices} />
      <Text variant="sub">{m.people.devicesHint}</Text>
      <Card padding={16} style={{ paddingVertical: 4 }}>
        {devices.data === undefined ? (
          <Skeleton height={56} style={{ marginVertical: 8 }} />
        ) : shared.length === 0 ? (
          <Text variant="bodyStrong" tone="secondary" style={{ paddingVertical: 14 }}>
            {m.people.noDevices}
          </Text>
        ) : (
          shared.map((device, index) => {
            const name = device.name ?? device.platform;
            const station = stations.find((candidate) => candidate.id === device.stationId)?.name ?? '';
            const expired = device.expiresAt !== undefined && Date.parse(device.expiresAt) < renderedAt;
            return (
              <View key={device.id}>
                <ListRow
                  title={name}
                  subtitle={m.people.deviceLine(
                    station,
                    device.lastSeenAt === undefined ? '—' : when(device.lastSeenAt),
                  )}
                  trailing={
                    expired ? (
                      <Pill label={m.people.expired} />
                    ) : (
                      <Chip
                        variant="soft"
                        label={m.people.revokeDevice}
                        accessibilityLabel={m.people.revokeDeviceA11y(name)}
                        onPress={() => {
                          void remove(device.id, name);
                        }}
                      />
                    )
                  }
                />
                {index < shared.length - 1 ? <Divider /> : null}
              </View>
            );
          })
        )}
      </Card>
      <ListRow
        title={m.people.enroll}
        subtitle={m.people.enrollHint}
        onPress={() => {
          router.push({ pathname: '/[eventId]/bar/enrol', params: { eventId } });
        }}
      />
    </>
  );
}
