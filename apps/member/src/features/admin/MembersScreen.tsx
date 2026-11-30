import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { memberKindForEmail } from '@comandes/domain';

import { useOptimisticMutation } from '@/api';
import { useMe } from '@/auth/session';
import { membersQuery } from '@/features/manage/data/queries';
import type { Member } from '@/features/manage/data/types';
import { guardChange } from '@/features/manage/guard';
import { MemberSearch } from '@/features/manage/people/MemberPicker';
import { listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useTheme } from '@/theme';
import {
  Avatar,
  Button,
  Card,
  Chip,
  Divider,
  Glyph,
  ListRow,
  Pill,
  SearchField,
  Sheet,
  SwitchRow,
  Text,
  TextField,
  toast,
} from '@/ui';

import { shortDateTime } from './format.ts';
import { createMember, updateMember } from './mutations.ts';
import { Loaded } from './parts.tsx';
import { AdminPage, useAdminWide } from './shell.tsx';
import { a } from './strings.ts';

/** Members (screens.md › Admin › Members): the list, disabling a member, making a member an admin. */
export function MembersScreen(): ReactNode {
  const query = useQuery(membersQuery());
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const wide = useAdminWide();
  return (
    <AdminPage
      title={a.sections.members}
      headerRight={
        <Button
          label={a.members.add}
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
        {a.members.lead}
      </Text>
      <SearchField value={search} onChangeText={setSearch} placeholder={a.search} />
      <Loaded query={query}>
        {(members) => {
          const needle = search.trim().toLocaleLowerCase('ca');
          const shown = members
            .filter(
              (member) =>
                needle === '' ||
                member.name.toLocaleLowerCase('ca').includes(needle) ||
                member.email.toLocaleLowerCase('ca').includes(needle) ||
                member.shortName.toLocaleLowerCase('ca').includes(needle),
            )
            .sort((x, y) => x.name.localeCompare(y.name, 'ca'));
          return (
            <View style={{ gap: 10 }}>
              <Text variant="label">{a.members.count(shown.length)}</Text>
              {shown.length === 0 ? <Text variant="sub">{a.members.empty}</Text> : null}
              <View style={wide ? { flexDirection: 'row', flexWrap: 'wrap', gap: 12 } : { gap: 10 }}>
                {shown.map((member) => (
                  <Animated.View
                    key={member.id}
                    entering={listItem.entering}
                    layout={listItem.layout}
                    style={wide ? { width: '48.5%' } : undefined}
                  >
                    <MemberCard member={member} />
                  </Animated.View>
                ))}
              </View>
            </View>
          );
        }}
      </Loaded>
      <AddMemberSheet
        open={adding}
        members={query.data}
        onClose={() => {
          setAdding(false);
        }}
        onExisting={(member) => {
          // Someone already here: show them in the list instead of adding them twice.
          setAdding(false);
          setSearch(member.email);
          toast.show({ message: a.members.alreadyMember(member.shortName) });
        }}
      />
    </AdminPage>
  );
}

function MemberCard({ member }: { readonly member: Member }): ReactNode {
  const { me } = useMe();
  const update = useOptimisticMutation(updateMember);
  const self = me?.member.id === member.id;
  const disabled = member.status === 'disabled';

  const toggleAdmin = async (): Promise<void> => {
    const making = !member.admin;
    const guard = await guardChange({
      title: making ? a.members.makeAdminAsk(member.name) : a.members.removeAdminAsk(member.name),
      message: making ? a.members.makeAdminDetail : a.members.removeAdminDetail,
      confirmLabel: a.members.yesChange,
      action: 'member.manage',
      targetId: member.id,
    });
    if (guard === null) return;
    update.mutate(
      { memberId: member.id, patch: { admin: making }, ...guard },
      {
        onSuccess: () => {
          toast.show({
            message: making ? a.members.madeAdmin(member.shortName) : a.members.removedAdmin(member.shortName),
          });
        },
      },
    );
  };

  const toggleStatus = async (): Promise<void> => {
    const disabling = !disabled;
    const guard = await guardChange({
      title: disabling ? a.members.disableAsk(member.name) : a.members.enableAsk(member.name),
      message: disabling ? a.members.disableDetail : a.members.enableDetail,
      confirmLabel: disabling ? a.members.yesDisable : a.members.yesChange,
      tone: disabling ? 'danger' : 'primary',
      action: 'member.manage',
      targetId: member.id,
    });
    if (guard === null) return;
    update.mutate(
      { memberId: member.id, patch: { status: disabling ? 'disabled' : 'active' }, ...guard },
      {
        onSuccess: () => {
          if (disabling) haptics.warning();
          toast.show({
            message: disabling ? a.members.disabledDone(member.shortName) : a.members.enabledDone(member.shortName),
          });
        },
      },
    );
  };

  return (
    <Card padding={14} style={{ gap: 12, opacity: disabled ? 0.7 : 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Avatar name={member.shortName} seed={member.id} photo={member.avatarUrl} size={44} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text variant="lead" size={16} numberOfLines={1}>
            {self ? `${member.name} · ${a.members.you}` : member.name}
          </Text>
          <Text variant="sub" numberOfLines={1} selectable>
            {member.email}
          </Text>
          <Text variant="caption">
            {member.lastSeenAt === undefined ? a.members.never : a.members.lastSeen(shortDateTime(member.lastSeenAt))}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Pill label={a.members.kind[member.kind]} tone={member.kind === 'external' ? 'info' : 'neutral'} />
        {member.admin ? <Pill label={a.members.admin} tone="okStrong" glyph="shield" /> : null}
        {disabled ? <Pill label={a.members.disabled} tone="bad" /> : null}
        {member.pinLocked ? <Pill label={a.members.pinLocked} tone="warn" glyph="lock" /> : null}
        {!member.hasPin ? <Pill label={a.members.noPin} tone="neutral" /> : null}
      </View>
      <Divider />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button
          label={member.admin ? a.members.removeAdmin : a.members.makeAdmin}
          size="sm"
          variant="soft"
          icon="shield"
          disabled={self || disabled}
          onPress={() => {
            void toggleAdmin();
          }}
        />
        <Button
          label={disabled ? a.members.enable : a.members.disable}
          size="sm"
          variant={disabled ? 'tint' : 'danger'}
          disabled={self}
          onPress={() => {
            void toggleStatus();
          }}
        />
      </View>
    </Card>
  );
}

function AddMemberSheet({
  open,
  members,
  onClose,
  onExisting,
}: {
  readonly open: boolean;
  readonly members: readonly Member[] | undefined;
  readonly onClose: () => void;
  readonly onExisting: (member: Member) => void;
}): ReactNode {
  const { colors } = useTheme();
  const create = useOptimisticMutation(createMember);
  const [query, setQuery] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [shortName, setShortName] = useState('');
  const [admin, setAdmin] = useState(false);
  const [tried, setTried] = useState(false);

  const valid = email !== '' && name.trim() !== '' && shortName.trim() !== '' && shortName.trim().length <= 16;
  const choose = (address: string): void => {
    setEmail(address);
    setQuery('');
    // A first guess at the name from the address («laia.font» → «Laia Font»); it can be changed.
    if (address !== '' && name === '') {
      const guess = (address.split('@')[0] ?? '')
        .split(/[._-]+/u)
        .filter((part) => part !== '')
        .map((part) => part.charAt(0).toLocaleUpperCase('ca') + part.slice(1))
        .join(' ');
      setName(guess);
      setShortName(guess.split(' ')[0]?.slice(0, 16) ?? '');
    }
  };

  const submit = async (): Promise<void> => {
    setTried(true);
    if (!valid) return;
    const guard = await guardChange({
      title: a.members.addAsk(email),
      message: a.members.addDetail,
      confirmLabel: a.members.addYes,
      action: 'member.manage',
    });
    if (guard === null) return;
    create.mutate(
      { member: { email, name: name.trim(), shortName: shortName.trim(), admin }, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: a.members.added(shortName.trim()) });
          setEmail('');
          setName('');
          setShortName('');
          setAdmin(false);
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
      title={a.members.addTitle}
      footer={
        <Button
          label={a.add}
          variant="primary"
          disabled={email === ''}
          loading={create.isPending}
          onPress={() => {
            void submit();
          }}
        />
      }
    >
      {email === '' ? (
        <>
          <Text variant="sub">{a.members.findOrType}</Text>
          <MemberSearch
            members={members}
            query={query}
            onQueryChange={setQuery}
            limit={5}
            autoFocus
            note={(member) => (member.status === 'disabled' ? { label: a.members.disabled, tone: 'bad' } : undefined)}
            onPick={onExisting}
            email={{
              label: a.members.addEmail,
              problem: (address) =>
                memberKindForEmail(address) === 'external' ? a.members.externalUsesInvite : undefined,
              onPick: choose,
            }}
          />
        </>
      ) : (
        <>
          <Card variant="well" padding={14} style={{ paddingVertical: 2 }}>
            <ListRow
              title={email}
              subtitle={a.members.newPerson}
              leading={<Glyph name="mail" color={colors.primary} size={22} />}
              trailing={
                <Chip
                  variant="soft"
                  label={a.members.change}
                  onPress={() => {
                    setEmail('');
                    setName('');
                    setShortName('');
                  }}
                />
              }
            />
          </Card>
          <TextField
            label={a.members.name}
            value={name}
            onChangeText={(text) => {
              setName(text);
              if (shortName === '' || name.startsWith(shortName)) setShortName(text.split(' ')[0]?.slice(0, 16) ?? '');
            }}
            {...(tried && name.trim() === '' ? { error: a.members.required } : {})}
          />
          <TextField
            label={a.members.shortName}
            value={shortName}
            onChangeText={setShortName}
            maxLength={16}
            hint={a.members.shortNameHint}
            {...(tried && shortName.trim() === '' ? { error: a.members.required } : {})}
          />
          <SwitchRow label={a.members.adminToggle} value={admin} onChange={setAdmin} />
        </>
      )}
    </Sheet>
  );
}
