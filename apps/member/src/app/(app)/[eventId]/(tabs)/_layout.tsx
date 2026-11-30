import { useQuery } from '@tanstack/react-query';
import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import type { ReactNode } from 'react';

import { openOrdersQuery } from '@/api';
import { useMe } from '@/auth/session';
import { useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { BottomClearance, TAB_BAR_CLEARANCE, TabBar, useToastOffset, type GlyphName, type TabItem } from '@/ui';

/**
 * The phone layout's tabs (screens.md › Home of an event): Comandes, Per portar, the raised «+» for Nova, Jo, Més.
 * Nova is where an event opens. The bar is "B" from the mockups, drawn by `TabBar`; this file feeds it the
 * navigator's state and the badge counts.
 */
export const unstable_settings = { initialRouteName: 'nova' };

const tabs: Readonly<
  Record<
    string,
    { readonly label: string; readonly glyph: GlyphName; readonly primary?: boolean; readonly a11y?: string }
  >
> = {
  comandes: { label: t.tabs.comandes, glyph: 'orders' },
  'per-portar': { label: t.tabs.perPortar, glyph: 'deliver' },
  nova: { label: t.tabs.nova, glyph: 'plusBold', primary: true, a11y: t.tabs.novaLabel },
  jo: { label: t.tabs.jo, glyph: 'me' },
  mes: { label: t.tabs.mes, glyph: 'more' },
};

/** The counts on the tabs: my open orders, and ready deliveries nobody has taken yet. */
function useBadges(): Readonly<Record<string, number>> {
  const eventId = useEventId();
  const { me } = useMe();
  const orders = useQuery(openOrdersQuery(eventId)).data ?? [];
  const memberId = me?.member.id;
  return {
    comandes: orders.filter((order) => order.placedBy?.memberId === memberId || order.taken?.memberId === memberId)
      .length,
    'per-portar': orders.filter(
      (order) => order.status === 'ready' && order.handover.kind === 'delivery' && order.taken === undefined,
    ).length,
  };
}

function AppTabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps): ReactNode {
  const badges = useBadges();
  const items: TabItem[] = state.routes.flatMap((route, index) => {
    const meta = tabs[route.name];
    if (meta === undefined || descriptors[route.key] === undefined) return [];
    const focused = index === state.index;
    const badge = badges[route.name];
    return [
      {
        key: route.key,
        label: meta.label,
        glyph: meta.glyph,
        focused,
        ...(meta.primary === true ? { primary: true } : {}),
        ...(badge === undefined ? {} : { badge }),
        accessibilityLabel: t.tabs.withCount(meta.a11y ?? meta.label, badge ?? 0),
        onPress: () => {
          const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) navigateToTab(route.key);
        },
        onLongPress: () => {
          emitter.emit({ type: 'tabLongPress', target: route.key });
        },
      },
    ];
  });
  return <TabBar items={items} />;
}

export default function TabsLayout(): ReactNode {
  const theme = useTheme();
  useToastOffset(108);
  return (
    <BottomClearance value={TAB_BAR_CLEARANCE + 24}>
      <Tabs
        tabBar={(props) => <AppTabBar {...props} />}
        screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: theme.colors.bg } }}
      >
        <Tabs.Screen name="comandes" options={{ title: t.tabs.comandes }} />
        <Tabs.Screen name="per-portar" options={{ title: t.tabs.perPortar }} />
        <Tabs.Screen name="nova" options={{ title: t.tabs.nova }} />
        <Tabs.Screen name="jo" options={{ title: t.tabs.jo }} />
        <Tabs.Screen name="mes" options={{ title: t.tabs.mes }} />
      </Tabs>
    </BottomClearance>
  );
}
