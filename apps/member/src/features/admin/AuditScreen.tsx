import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { EventId, MemberId } from '@comandes/domain';

import {
  apiClientsQuery,
  auditQuery,
  eventsQuery,
  membersQuery,
  type AuditFilters,
} from '@/features/manage/data/queries';
import type { AuditEntry, Member } from '@/features/manage/data/types';
import { listItem } from '@/motion';
import { useTheme } from '@/theme';
import { Avatar, Card, Chip, Divider, Glyph, Pill, type PillTone, readAs, SearchField, Text } from '@/ui';

import { shortDateTime } from './format.ts';
import { FieldGroup, Loaded } from './parts.tsx';
import { AdminPage, useAdminWide } from './shell.tsx';
import { a } from './strings.ts';

const outcomeTone: Readonly<Record<AuditEntry['outcome'], PillTone>> = {
  succeeded: 'ok',
  denied: 'bad',
  failed: 'warn',
};

/**
 * The audit log (screens.md › Admin › Audit log): filter by event, member and action. Entries chosen without
 * verification on a shared device (`selected`) are marked, and PIN approvals name the approver.
 */
export function AuditScreen(): ReactNode {
  const wide = useAdminWide();
  const events = useQuery(eventsQuery()).data ?? [];
  const members = useQuery(membersQuery()).data ?? [];
  const clients = useQuery(apiClientsQuery()).data ?? [];
  const [eventId, setEventId] = useState<EventId | undefined>(undefined);
  const [memberId, setMemberId] = useState<MemberId | undefined>(undefined);
  const [action, setAction] = useState('');
  const filters: AuditFilters = {
    ...(eventId === undefined ? {} : { eventId }),
    ...(memberId === undefined ? {} : { memberId }),
    ...(action.trim() === '' ? {} : { action: action.trim() }),
  };
  const query = useQuery(auditQuery(filters));
  const memberName = (id: string): string => members.find((member) => member.id === id)?.shortName ?? id;
  const eventName = (id: string): string => events.find((event) => event.id === id)?.name ?? id;
  const clientName = (id: string): string => clients.find((client) => client.id === id)?.name ?? id;

  return (
    <AdminPage title={a.sections.audit}>
      <Text variant="body" tone="secondary">
        {a.audit.lead}
      </Text>
      <Card padding={16} style={{ gap: 14 }}>
        <FieldGroup label={a.audit.event}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Chip
              label={a.audit.anyEvent}
              variant="soft"
              selected={eventId === undefined}
              onPress={() => {
                setEventId(undefined);
              }}
            />
            {events.map((event) => (
              <Chip
                key={event.id}
                label={event.name}
                variant="soft"
                selected={eventId === event.id}
                onPress={() => {
                  setEventId(event.id);
                }}
              />
            ))}
          </View>
        </FieldGroup>
        <FieldGroup label={a.audit.member}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Chip
              label={a.audit.anyMember}
              variant="soft"
              selected={memberId === undefined}
              onPress={() => {
                setMemberId(undefined);
              }}
            />
            {members.map((member) => (
              <Chip
                key={member.id}
                label={member.shortName}
                variant="soft"
                selected={memberId === member.id}
                onPress={() => {
                  setMemberId(member.id);
                }}
              />
            ))}
          </View>
        </FieldGroup>
        <FieldGroup label={a.audit.action}>
          <SearchField
            value={action}
            onChangeText={setAction}
            placeholder={a.audit.actionPlaceholder}
            autoCapitalize="none"
          />
        </FieldGroup>
      </Card>
      <Loaded query={query} lines={6}>
        {(entries) =>
          entries.length === 0 ? (
            <Text variant="sub">{a.audit.empty}</Text>
          ) : (
            <Card padding={16} style={{ paddingVertical: 4 }}>
              {entries.map((entry, index) => (
                <Animated.View key={entry.id} entering={listItem.entering} layout={listItem.layout}>
                  <AuditRow
                    entry={entry}
                    wide={wide}
                    actor={actorName(entry, memberName, clientName)}
                    member={
                      entry.actor.kind === 'member' ? memberOf(members, entry.actor.memberId, memberName) : undefined
                    }
                    eventName={entry.eventId === undefined ? undefined : eventName(entry.eventId)}
                    approver={entry.approverId === undefined ? undefined : memberName(entry.approverId)}
                  />
                  {index < entries.length - 1 ? <Divider /> : null}
                </Animated.View>
              ))}
              {entries.length >= 300 ? (
                <Text variant="caption" style={{ paddingVertical: 10 }}>
                  {a.audit.more}
                </Text>
              ) : null}
            </Card>
          )
        }
      </Loaded>
    </AdminPage>
  );
}

function actorName(entry: AuditEntry, memberName: (id: string) => string, clientName: (id: string) => string): string {
  switch (entry.actor.kind) {
    case 'member':
      return memberName(entry.actor.memberId);
    case 'apiClient':
      return a.audit.apiClient(clientName(entry.actor.apiClientId));
    case 'customer':
      return a.audit.customer;
    case 'system':
      return a.audit.system;
  }
}

/** A member actor's avatar: their photo and colour when they're still listed, their id's colour otherwise. */
function memberOf(
  members: readonly Member[],
  id: MemberId,
  memberName: (id: string) => string,
): { readonly id: MemberId; readonly shortName: string; readonly avatarUrl?: string | undefined } {
  const member = members.find((candidate) => candidate.id === id);
  return { id, shortName: memberName(id), avatarUrl: member?.avatarUrl };
}

function AuditRow({
  entry,
  wide,
  actor,
  member,
  eventName,
  approver,
}: {
  readonly entry: AuditEntry;
  readonly wide: boolean;
  readonly actor: string;
  readonly member: ReturnType<typeof memberOf> | undefined;
  readonly eventName: string | undefined;
  readonly approver: string | undefined;
}): ReactNode {
  const { colors } = useTheme();
  const identification = entry.actor.kind === 'member' ? entry.actor.identification : undefined;
  const selected = identification === 'selected';
  return (
    <View
      style={{
        flexDirection: wide ? 'row' : 'column',
        alignItems: wide ? 'center' : 'stretch',
        gap: wide ? 14 : 6,
        paddingVertical: 12,
        paddingHorizontal: selected ? 10 : 0,
        marginHorizontal: selected ? -10 : 0,
        borderRadius: 14,
        backgroundColor: selected ? colors.warnBg : 'transparent',
      }}
      {...readAs(
        [shortDateTime(entry.at), actor, entry.action, selected ? a.audit.selected : '', entry.reason ?? '']
          .filter((part) => part !== '')
          .join(', '),
      )}
    >
      <Text variant="label" style={wide ? { width: 92 } : undefined}>
        {shortDateTime(entry.at)}
      </Text>
      <View style={{ flex: wide ? 1 : undefined, minWidth: 0, gap: 3 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          {member === undefined ? null : (
            <Avatar name={member.shortName} seed={member.id} photo={member.avatarUrl} size={28} ring={false} />
          )}
          <Text variant="bodyStrong">{actor}</Text>
          <Text variant="body" tone="secondary">
            {entry.action}
          </Text>
        </View>
        {entry.target === undefined ? null : (
          <Text variant="caption" numberOfLines={1}>
            {a.audit.target(entry.target.kind, entry.target.id)}
          </Text>
        )}
        {entry.reason === undefined ? null : <Text variant="sub">«{entry.reason}»</Text>}
        {eventName === undefined ? null : <Text variant="caption">{eventName}</Text>}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        {selected ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Glyph name="warning" color={colors.warnText} size={16} />
            <Text variant="label" tone="warn">
              {a.audit.selected}
            </Text>
          </View>
        ) : null}
        {identification === 'pin' && approver !== undefined ? (
          <Pill label={a.audit.pin(approver)} tone="info" glyph="lock" />
        ) : null}
        <Pill label={a.audit.outcome[entry.outcome]} tone={outcomeTone[entry.outcome]} />
      </View>
    </View>
  );
}
