import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { EventId, MemberId } from '@comandes/domain';

import { useOptimisticMutation } from '@/api';
import { useMe } from '@/auth/session';
import { listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { Avatar, Button, Card, Chip, Divider, ListRow, Pill, Screen, Skeleton, Text, toast, type PillTone } from '@/ui';

import { NotAllowed, SectionTitle } from '../components.tsx';
import {
  eventDevicesQuery,
  eventSettingsQuery,
  invitationsQuery,
  knownMembersQuery,
  rosterQuery,
  stationsQuery,
} from '../data/queries.ts';
import type { Invitation, KnownMember } from '../data/types.ts';
import { when } from '../format.ts';
import { guardChange, useManagerAccess, type Guard } from '../guard.tsx';
import { deleteManager, inviteToEvent, putManager, revokeDevice, revokeInvitation } from '../mutations.ts';
import { m } from '../strings.ts';
import { invitationEmailProblem, MemberPicker } from './MemberPicker.tsx';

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
    <Screen
      title={m.people.title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/manage', params: { eventId } }, label: m.hub.title } }}
    >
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
  const known = useQuery(knownMembersQuery(eventId)).data;
  const { me } = useMe();
  const add = useOptimisticMutation(putManager);
  const remove = useOptimisticMutation(deleteManager);
  const invite = useOptimisticMutation(inviteToEvent);
  const [picking, setPicking] = useState(false);
  // The current managers' names and photos: the roster has whoever can work here, the known list everyone else.
  const byId = new Map<MemberId, { readonly shortName: string; readonly name: string; readonly avatarUrl?: string }>([
    ...(known ?? []).map((member) => [member.id, member] as const),
    ...roster.map((member) => [member.id, member] as const),
  ]);
  const hasPin = new Map(roster.map((member) => [member.id, member.hasPin]));
  const managers = event?.managerIds ?? [];
  const candidates = known?.filter((member) => !managers.includes(member.id));

  const grant = (member: KnownMember, guard: Guard): void => {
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

  /** Someone who can't work here yet (an external member from another event) is invited first, then named. */
  const make = async (member: KnownMember): Promise<void> => {
    const guard = await guardChange({
      title: m.people.addManagerAsk(member.shortName),
      message: member.canWork ? m.people.addManagerDetail : m.people.addManagerInviteDetail,
      confirmLabel: m.people.addManagerYes,
      ...(member.canWork
        ? { action: 'manager.grant', eventId, targetId: member.id }
        : { action: 'invitation.createForEvent', eventId }),
    });
    if (guard === null) return;
    if (member.canWork) {
      grant(member, guard);
      return;
    }
    invite.mutate(
      { eventId, email: member.email, ...guard },
      {
        onSuccess: () => {
          // Already confirmed: on a shared device this only asks the PIN for the second action.
          void guardChange({
            title: m.people.addManagerAsk(member.shortName),
            confirmed: true,
            action: 'manager.grant',
            eventId,
            targetId: member.id,
          }).then((second) => {
            if (second !== null) grant(member, second);
          });
        },
      },
    );
  };

  /** Someone new can't be a manager before they sign in: they get an invitation now. */
  const inviteNew = async (email: string): Promise<void> => {
    const guard = await guardChange({
      title: m.people.inviteAsk(email),
      message: m.people.inviteDetail(event?.name ?? ''),
      confirmLabel: m.people.sendInvite,
      action: 'invitation.createForEvent',
      eventId,
    });
    if (guard === null) return;
    invite.mutate(
      { eventId, email, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: m.people.invitedManagerLater });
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
            const noPin = hasPin.get(id) === false;
            return (
              <Animated.View key={id} entering={listItem.entering} exiting={listItem.exiting} layout={listItem.layout}>
                <ListRow
                  title={self ? `${name} · ${m.people.you}` : name}
                  {...(member === undefined ? {} : { subtitle: member.name })}
                  leading={<Avatar name={name} seed={id} photo={member?.avatarUrl} size={40} />}
                  trailing={
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      {noPin ? <Pill label={m.people.noPin} tone="warn" /> : null}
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
      <MemberPicker
        open={picking}
        onClose={() => {
          setPicking(false);
        }}
        title={m.people.pickMember}
        members={candidates}
        note={(member) => (member.canWork ? undefined : { label: m.people.needsInvite, tone: 'info' })}
        onPick={(member) => {
          void make(member);
        }}
        email={{
          problem: invitationEmailProblem,
          onPick: (email) => {
            void inviteNew(email);
          },
        }}
      />
    </>
  );
}

function Invite({ eventId }: { readonly eventId: EventId }): ReactNode {
  const event = useQuery(eventSettingsQuery(eventId)).data;
  const invitations = useQuery(invitationsQuery(eventId));
  const known = useQuery(knownMembersQuery(eventId)).data;
  const invite = useOptimisticMutation(inviteToEvent);
  const revoke = useOptimisticMutation(revokeInvitation);
  const [picking, setPicking] = useState(false);

  /** Someone comandes knows (from an earlier event) can work here as soon as it's sent. */
  const inviteKnown = async (member: KnownMember): Promise<void> => {
    const guard = await guardChange({
      title: m.people.inviteAsk(member.shortName),
      message: m.people.knownInviteDetail(event?.name ?? ''),
      confirmLabel: m.people.sendInvite,
      action: 'invitation.createForEvent',
      eventId,
    });
    if (guard === null) return;
    invite.mutate(
      { eventId, email: member.email, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: m.people.invitedKnown(member.shortName) });
        },
      },
    );
  };

  const inviteNew = async (address: string): Promise<void> => {
    const guard = await guardChange({
      title: m.people.inviteAsk(address),
      message: m.people.inviteDetail(event?.name ?? ''),
      confirmLabel: m.people.sendInvite,
      action: 'invitation.createForEvent',
      eventId,
    });
    if (guard === null) return;
    invite.mutate(
      { eventId, email: address, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: m.people.invited(address) });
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
        <Button
          label={m.people.inviteSomeone}
          icon="mail"
          variant="primary"
          loading={invite.isPending}
          onPress={() => {
            setPicking(true);
          }}
        />
      </Card>
      <MemberPicker
        open={picking}
        onClose={() => {
          setPicking(false);
        }}
        title={m.people.invite}
        lead={m.people.inviteLead}
        members={known}
        unavailable={(member) => (member.canWork ? m.people.hasAccess : undefined)}
        onPick={(member) => {
          void inviteKnown(member);
        }}
        email={{
          problem: invitationEmailProblem,
          onPick: (address) => {
            void inviteNew(address);
          },
        }}
      />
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
