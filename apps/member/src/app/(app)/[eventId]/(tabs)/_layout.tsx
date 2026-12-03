import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import type { ReactNode } from 'react';

import { useOrderBadges } from '@/features/orders/badges';
import { ProfileButton } from '@/shell/ProfileButton';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import {
  BottomClearance,
  HeaderAccessory,
  TAB_BAR_CLEARANCE,
  TabBar,
  useToastOffset,
  type GlyphName,
  type TabItem,
} from '@/ui';

/**
 * The phone layout's tabs (screens.md › Home of an event): Comandes, the raised «+» for Nova, Per portar. Nova is
 * where an event opens, and where Android's back goes from the other two before it leaves the app. The bar is "B"
 * from the mockups, drawn by `TabBar`; this file feeds it the navigator's state and the badge counts. Each tab's
 * header has the profile button (everything that was in «Jo» and «Més»).
 */
export const unstable_settings = { initialRouteName: 'nova' };

const tabs: Readonly<
  Record<
    string,
    { readonly label: string; readonly glyph: GlyphName; readonly primary?: boolean; readonly a11y?: string }
  >
> = {
  comandes: { label: t.tabs.comandes, glyph: 'orders' },
  nova: { label: t.tabs.nova, glyph: 'plusBold', primary: true, a11y: t.tabs.novaLabel },
  'per-portar': { label: t.tabs.perPortar, glyph: 'deliver' },
};

function AppTabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps): ReactNode {
  const badges: Readonly<Record<string, number>> = useOrderBadges();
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
      <HeaderAccessory value={<ProfileButton />}>
        <Tabs
          tabBar={(props) => <AppTabBar {...props} />}
          // Android's back from Comandes or Per portar goes to Nova, then leaves (Material's top-level destinations).
          backBehavior="initialRoute"
          screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: theme.colors.bg } }}
        >
          <Tabs.Screen name="comandes" options={{ title: t.tabs.comandes }} />
          <Tabs.Screen name="nova" options={{ title: t.tabs.nova }} />
          <Tabs.Screen name="per-portar" options={{ title: t.tabs.perPortar }} />
        </Tabs>
      </HeaderAccessory>
    </BottomClearance>
  );
}
