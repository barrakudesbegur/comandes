import { router, usePathname, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useMe } from '@/auth/session';
import { NotAllowed } from '@/features/manage/components';
import { useManagerAccess } from '@/features/manage/guard';
import { useTheme } from '@/theme';
import { BackChip, Glyph, PressableScale, Screen, Text, type GlyphName } from '@/ui';

import { a } from './strings.ts';

/**
 * Admin's frame (screens.md › Admin: the member app, or the web build on a laptop). On a window 900 px wide or more,
 * a sidebar of sections sits left of the screens (admin/_layout.tsx); on a phone, the hub lists them and each screen
 * has a back chip.
 */
export type AdminSection =
  'members' | 'invitations' | 'catalog' | 'categories' | 'events' | 'apiClients' | 'audit' | 'organization';

export const ADMIN_SECTIONS: readonly { readonly key: AdminSection; readonly glyph: GlyphName; readonly href: Href }[] =
  [
    { key: 'members', glyph: 'users', href: '/admin/members' },
    { key: 'invitations', glyph: 'mail', href: '/admin/invitations' },
    { key: 'catalog', glyph: 'menu', href: '/admin/catalog' },
    { key: 'categories', glyph: 'qr', href: '/admin/categories' },
    { key: 'events', glyph: 'calendar', href: '/admin/events' },
    { key: 'apiClients', glyph: 'key', href: '/admin/api-clients' },
    { key: 'audit', glyph: 'shield', href: '/admin/audit' },
    { key: 'organization', glyph: 'settings', href: '/admin/organization' },
  ];

const SECTION_PATHS: Readonly<Record<AdminSection, string>> = {
  members: '/admin/members',
  invitations: '/admin/invitations',
  catalog: '/admin/catalog',
  categories: '/admin/categories',
  events: '/admin/events',
  apiClients: '/admin/api-clients',
  audit: '/admin/audit',
  organization: '/admin/organization',
};

export const WIDE_MIN_WIDTH = 900;

/** Whether the window is a laptop's or a tablet's: the sidebar layout. */
export function useAdminWide(): boolean {
  return useWindowDimensions().width >= WIDE_MIN_WIDTH;
}

/**
 * Whether the signed-in member is an admin (undefined until `GET /me` answers). On the dev fake
 * (`EXPO_PUBLIC_FAKE_MANAGE=1`) `useManagerAccess` treats the dev member as an admin, so the screens can be seen.
 */
export function useIsAdmin(): boolean | undefined {
  const { me } = useMe();
  const { admin } = useManagerAccess();
  return admin ? true : me === undefined ? undefined : false;
}

function currentSection(pathname: string): AdminSection | undefined {
  return ADMIN_SECTIONS.find((section) => {
    const path = SECTION_PATHS[section.key];
    return pathname === path || pathname.startsWith(`${path}/`);
  })?.key;
}

export function AdminSidebar(): ReactNode {
  const { colors } = useTheme();
  const pathname = usePathname();
  const current = currentSection(pathname);
  return (
    <SafeAreaView
      edges={['top', 'left', 'bottom']}
      style={{ width: 260, backgroundColor: colors.surface, borderRightWidth: 2, borderRightColor: colors.line }}
    >
      <ScrollView contentContainerStyle={{ padding: 14, gap: 6 }}>
        <PressableScale
          accessibilityLabel={a.backToEvents}
          onPress={() => {
            router.replace('/events');
          }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 6 }}
        >
          <Glyph name="back" color={colors.text2} size={18} />
          <Text variant="label">{a.backToEvents}</Text>
        </PressableScale>
        <PressableScale
          accessibilityLabel={a.title}
          onPress={() => {
            router.replace('/admin');
          }}
          style={{ paddingHorizontal: 8, paddingVertical: 6 }}
        >
          <Text variant="heading" size={24} accessibilityRole="header">
            {a.title}
          </Text>
        </PressableScale>
        <View style={{ gap: 4, marginTop: 6 }} accessibilityRole="menu">
          {ADMIN_SECTIONS.map((section) => {
            const selected = section.key === current;
            return (
              <PressableScale
                key={section.key}
                accessibilityRole="menuitem"
                accessibilityState={{ selected }}
                accessibilityLabel={a.sections[section.key]}
                scaleTo={0.98}
                onPress={() => {
                  if (!selected) router.replace(section.href);
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  minHeight: 48,
                  paddingHorizontal: 12,
                  borderRadius: 16,
                  backgroundColor: selected ? colors.primarySoft : 'transparent',
                }}
              >
                <Glyph name={section.glyph} color={selected ? colors.primary : colors.text2} size={22} />
                <Text variant="bodyStrong" color={selected ? colors.primary : colors.text}>
                  {a.sections[section.key]}
                </Text>
              </PressableScale>
            );
          })}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

export interface AdminPageProps {
  readonly title: string;
  readonly children: ReactNode;
  readonly headerRight?: ReactNode;
  readonly toolbar?: ReactNode;
  readonly overlay?: ReactNode;
  /** Where the back chip goes on a phone. The hub by default. */
  readonly back?: { readonly label: string; readonly href: Href };
}

/** An admin screen: admins only, wide on a laptop (with a readable max width), a back chip on a phone. */
export function AdminPage({ title, children, headerRight, toolbar, overlay, back }: AdminPageProps): ReactNode {
  const wide = useAdminWide();
  const admin = useIsAdmin();
  const target = back ?? { label: a.back, href: '/admin' };
  return (
    <Screen
      title={title}
      eyebrow={a.title}
      width={wide ? 'wide' : 'phone'}
      {...(headerRight === undefined ? {} : { headerRight })}
      {...(toolbar === undefined ? {} : { toolbar })}
      {...(overlay === undefined ? {} : { overlay })}
      contentStyle={wide ? { paddingHorizontal: 24, maxWidth: 1120, width: '100%', alignSelf: 'center' } : undefined}
    >
      {!wide || (back !== undefined && back.href !== '/events') ? (
        <BackChip
          label={target.label}
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace(target.href);
          }}
        />
      ) : null}
      {admin === false ? <NotAllowed admin /> : children}
    </Screen>
  );
}

/** Two columns on a laptop, one on a phone. */
export function Columns({ children, gap = 16 }: { readonly children: ReactNode; readonly gap?: number }): ReactNode {
  const wide = useAdminWide();
  return <View style={wide ? { flexDirection: 'row', alignItems: 'flex-start', gap } : { gap }}>{children}</View>;
}

export function Column({ children, flex = 1 }: { readonly children: ReactNode; readonly flex?: number }): ReactNode {
  const wide = useAdminWide();
  return <View style={wide ? { flex, minWidth: 0, gap: 12 } : { gap: 12 }}>{children}</View>;
}
