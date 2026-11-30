import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import {
  apiClientsQuery,
  eventsQuery,
  membersQuery,
  organizationQuery,
  productsQuery,
} from '@/features/manage/data/queries';
import { useTheme } from '@/theme';
import { Banner, Card, Glyph, ListRow, PressableScale, Text } from '@/ui';

import { ADMIN_SECTIONS, AdminPage, useAdminWide, useIsAdmin, type AdminSection } from './shell.tsx';
import { a } from './strings.ts';

/** Admin's hub (screens.md › Admin): every section, with a count where it helps. */
export function AdminScreen(): ReactNode {
  const wide = useAdminWide();
  const admin = useIsAdmin() === true;
  const { colors } = useTheme();
  const members = useQuery({ ...membersQuery(), enabled: admin }).data;
  const products = useQuery({ ...productsQuery(), enabled: admin }).data;
  const events = useQuery({ ...eventsQuery(), enabled: admin }).data;
  const clients = useQuery({ ...apiClientsQuery(), enabled: admin }).data;
  const organization = useQuery({ ...organizationQuery(), enabled: admin });

  const count: Partial<Record<AdminSection, string>> = {
    ...(members === undefined ? {} : { members: a.members.count(members.length) }),
    ...(products === undefined ? {} : { catalog: `${String(products.length)} productes` }),
    ...(events === undefined ? {} : { events: `${String(events.length)} esdeveniments` }),
    ...(clients === undefined ? {} : { apiClients: `${String(clients.length)} clients` }),
  };

  return (
    <AdminPage title={a.title} back={{ label: a.backToEvents, href: '/events' }}>
      {organization.data === null ? (
        <PressableScale
          accessibilityLabel={a.organization.empty}
          onPress={() => {
            router.push('/admin/organization');
          }}
        >
          <Banner
            tone="warn"
            glyph="warning"
            title={a.organization.empty}
            action={<Glyph name="chevronRight" color={colors.text2} />}
          />
        </PressableScale>
      ) : null}
      {wide ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
          {ADMIN_SECTIONS.map((section) => (
            <Card
              key={section.key}
              accessibilityLabel={a.sections[section.key]}
              accessibilityHint={a.hints[section.key]}
              onPress={() => {
                router.push(section.href);
              }}
              padding={18}
              style={{ flexBasis: 240, flexGrow: 1, maxWidth: 380, minHeight: 140, gap: 10 }}
            >
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: colors.primarySoft,
                }}
              >
                <Glyph name={section.glyph} color={colors.primary} size={24} />
              </View>
              <Text variant="name" size={19}>
                {a.sections[section.key]}
              </Text>
              <Text variant="sub">{count[section.key] ?? a.hints[section.key]}</Text>
            </Card>
          ))}
        </View>
      ) : (
        <Card padding={16} style={{ paddingVertical: 4 }}>
          {ADMIN_SECTIONS.map((section, index) => (
            <ListRow
              key={section.key}
              title={a.sections[section.key]}
              subtitle={count[section.key] ?? a.hints[section.key]}
              leading={<Glyph name={section.glyph} color={colors.text2} />}
              onPress={() => {
                router.push(section.href);
              }}
              divider={index < ADMIN_SECTIONS.length - 1}
            />
          ))}
        </Card>
      )}
    </AdminPage>
  );
}
