import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { useOptimisticMutation } from '@/api';
import { organizationQuery } from '@/features/manage/data/queries';
import type { Organization } from '@/features/manage/data/types';
import { guardChange } from '@/features/manage/guard';
import { haptics } from '@/platform/haptics';
import { useHoldUpdates } from '@/platform/update-holds';
import { Banner, Button, Card, TextField, toast } from '@/ui';

import { EMAIL_PATTERN } from './format.ts';
import { updateOrganization } from './mutations.ts';
import { Loaded } from './parts.tsx';
import { AdminPage, Column, Columns } from './shell.tsx';
import { a } from './strings.ts';

interface Draft {
  name: string;
  taxId: string;
  address: string;
  email: string;
  phone: string;
  privacyUrl: string;
  legalUrl: string;
}

const EMPTY: Draft = { name: '', taxId: '', address: '', email: '', phone: '', privacyUrl: '', legalUrl: '' };
const URL_PATTERN = /^https?:\/\/\S+$/u;

function draftOf(organization: Organization | null): Draft {
  if (organization === null) return EMPTY;
  return {
    name: organization.name,
    taxId: organization.taxId,
    address: organization.address,
    email: organization.email,
    phone: organization.phone ?? '',
    privacyUrl: organization.privacyUrl ?? '',
    legalUrl: organization.legalUrl ?? '',
  };
}

/**
 * The organization (who sells, at every event): the legal identity customers see before paying. Admins only, and it
 * starts empty: nothing seeds it, so the association's real NIF never lives in the repo.
 */
export function OrganizationScreen(): ReactNode {
  const query = useQuery(organizationQuery());
  return (
    <AdminPage title={a.sections.organization}>
      <Loaded query={query}>{(organization) => <OrganizationForm organization={organization} />}</Loaded>
    </AdminPage>
  );
}

function OrganizationForm({ organization }: { readonly organization: Organization | null }): ReactNode {
  const save = useOptimisticMutation(updateOrganization);
  const [draft, setDraft] = useState<Draft>(() => draftOf(organization));
  const [tried, setTried] = useState(false);
  const [dirty, setDirty] = useState(false);
  // Unsaved edits: no update reloads the app under them.
  useHoldUpdates(dirty);

  const set = (key: keyof Draft) => (text: string) => {
    setDraft((current) => ({ ...current, [key]: text }));
    setDirty(true);
  };

  const errors = {
    name: draft.name.trim() === '' ? a.organization.required : undefined,
    taxId: draft.taxId.trim() === '' ? a.organization.required : undefined,
    address: draft.address.trim() === '' ? a.organization.required : undefined,
    email: EMAIL_PATTERN.test(draft.email.trim()) ? undefined : a.organization.badEmail,
    privacyUrl:
      draft.privacyUrl.trim() === '' || URL_PATTERN.test(draft.privacyUrl.trim()) ? undefined : a.organization.badUrl,
    legalUrl:
      draft.legalUrl.trim() === '' || URL_PATTERN.test(draft.legalUrl.trim()) ? undefined : a.organization.badUrl,
  };
  const valid = Object.values(errors).every((error) => error === undefined);
  const shown = (key: keyof typeof errors) => (tried && errors[key] !== undefined ? { error: errors[key] } : {});

  const submit = async (): Promise<void> => {
    setTried(true);
    if (!valid) return;
    const guard = await guardChange({
      title: a.organization.saveAsk,
      message: a.organization.saveDetail,
      confirmLabel: a.organization.saveYes,
      action: 'member.manage',
    });
    if (guard === null) return;
    const optional = (key: 'phone' | 'privacyUrl' | 'legalUrl') =>
      draft[key].trim() === '' ? {} : { [key]: draft[key].trim() };
    save.mutate(
      {
        organization: {
          name: draft.name.trim(),
          taxId: draft.taxId.trim(),
          address: draft.address.trim(),
          email: draft.email.trim(),
          ...optional('phone'),
          ...optional('privacyUrl'),
          ...optional('legalUrl'),
        },
        ...guard,
      },
      {
        onSuccess: () => {
          haptics.success();
          setDirty(false);
          toast.show({ message: a.organization.savedDone });
        },
      },
    );
  };

  return (
    <View style={{ gap: 14 }}>
      {organization === null ? (
        <Banner tone="warn" glyph="warning" title={a.organization.empty} />
      ) : (
        <Banner tone="info" glyph="info" title={a.organization.lead} />
      )}
      <Card padding={16} style={{ gap: 14 }}>
        <Columns>
          <Column>
            <TextField label={a.organization.name} value={draft.name} onChangeText={set('name')} {...shown('name')} />
            <TextField
              label={a.organization.taxId}
              value={draft.taxId}
              onChangeText={set('taxId')}
              autoCapitalize="characters"
              {...shown('taxId')}
            />
            <TextField
              label={a.organization.address}
              value={draft.address}
              onChangeText={set('address')}
              multiline
              {...shown('address')}
            />
          </Column>
          <Column>
            <TextField
              label={a.organization.email}
              value={draft.email}
              onChangeText={set('email')}
              autoCapitalize="none"
              keyboardType="email-address"
              {...shown('email')}
            />
            <TextField
              label={a.organization.phone}
              value={draft.phone}
              onChangeText={set('phone')}
              keyboardType="phone-pad"
            />
            <TextField
              label={a.organization.privacyUrl}
              value={draft.privacyUrl}
              onChangeText={set('privacyUrl')}
              autoCapitalize="none"
              keyboardType="url"
              {...shown('privacyUrl')}
            />
            <TextField
              label={a.organization.legalUrl}
              value={draft.legalUrl}
              onChangeText={set('legalUrl')}
              autoCapitalize="none"
              keyboardType="url"
              {...shown('legalUrl')}
            />
          </Column>
        </Columns>
        <Button
          label={a.save}
          variant="primary"
          icon="check"
          disabled={!dirty && organization !== null}
          loading={save.isPending}
          style={{ alignSelf: 'flex-start', minWidth: 160 }}
          onPress={() => {
            void submit();
          }}
        />
      </Card>
    </View>
  );
}
