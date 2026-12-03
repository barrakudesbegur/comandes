import { router, useNavigation, type Href } from 'expo-router';
import { createContext, use, useSyncExternalStore, type ReactNode } from 'react';
import { ScrollView, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PHONE_CONTENT_MAX_WIDTH } from '@/platform/layout';
import { useOptionalEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { makeStyles, useTheme } from '@/theme';

import { backLabel, previousScreen, type NavigatorLike } from './back.ts';
import { ConnectionBadge, OfflineBanner } from './Banner.tsx';
import { Chip } from './Chip.tsx';
import { Text } from './Text.tsx';

/** How much a screen pads its bottom so its content scrolls clear of what floats over it (the tab bar). */
const BottomClearanceContext = createContext(24);

export function BottomClearance({
  value,
  children,
}: {
  readonly value: number;
  readonly children: ReactNode;
}): ReactNode {
  return <BottomClearanceContext value={value}>{children}</BottomClearanceContext>;
}

export function useBottomClearance(): number {
  return use(BottomClearanceContext);
}

/**
 * What the main sections' headers show right of the connection badge: the profile button. The tabs layout sets it,
 * so every tab's own screen has it; a screen with a back button never shows it.
 */
const HeaderAccessoryContext = createContext<ReactNode>(null);

export function HeaderAccessory({
  value,
  children,
}: {
  readonly value: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  return <HeaderAccessoryContext value={value}>{children}</HeaderAccessoryContext>;
}

/** The soft bubbles behind the header (`.pa-bub-*`). */
export function Bubbles(): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  return (
    <View
      pointerEvents="none"
      aria-hidden
      style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 120, overflow: 'hidden' }}
    >
      <View
        style={{
          position: 'absolute',
          top: -96,
          right: -74,
          width: 210,
          height: 210,
          borderRadius: 105,
          backgroundColor: theme.name === 'dark' ? colors.surface : colors.primarySoft,
        }}
      />
      <View
        style={{
          position: 'absolute',
          top: 92,
          right: 150,
          width: 14,
          height: 14,
          borderRadius: 7,
          backgroundColor: colors.catCard,
        }}
      />
      <View
        style={{
          position: 'absolute',
          top: 22,
          right: 168,
          width: 9,
          height: 9,
          borderRadius: 5,
          backgroundColor: colors.catDrink,
        }}
      />
    </View>
  );
}

/**
 * The way back from a screen that isn't a tab (screens.md › Going back). It goes to the screen below; with nothing
 * below (a link, a reload on the web), to `fallback.href`. The button names where it goes (back.ts › backLabel).
 */
export interface ScreenBack {
  /** The usual screen below, and its name. */
  readonly fallback: { readonly href: Href; readonly label: string };
}

/** The navigation a screen gets: enough to read what's below it, and to hear when its navigator's state changes. */
interface WatchedNavigator extends NavigatorLike {
  readonly addListener: (type: 'state', listener: () => void) => () => void;
}

/** `previousScreen` as one string, so React can compare snapshots by value. Route names never hold a `|`. */
function belowKey(navigation: NavigatorLike): string {
  return previousScreen(navigation)?.join('|') ?? '';
}

/** «‹ Perfil»: the header's back button, the same chip as `BackChip`, wired to the navigation. */
export function ScreenBackButton({ back }: { readonly back: ScreenBack }): ReactNode {
  const navigation = useNavigation<WatchedNavigator>();
  // Watched, not read once: the first render of a screen just pushed can still see the state from before the push
  // (nothing below yet), which would send «back» to the fallback with `replace` and stack a second copy of it.
  const key = useSyncExternalStore(
    (onChange) => navigation.addListener('state', onChange),
    () => belowKey(navigation),
  );
  const below = key === '' ? undefined : key.split('|');
  return (
    <BackChip
      label={backLabel(below, back.fallback)}
      onPress={() => {
        // Read again at the press, for the same reason.
        if (previousScreen(navigation) !== undefined && router.canGoBack()) router.back();
        else router.replace(back.fallback.href);
      }}
    />
  );
}

export interface ScreenHeaderProps {
  readonly title: string;
  /** The line above the title. Inside an event it's the event's name and status. */
  readonly eyebrow?: string;
  /** Right of the title. Defaults to the connection badge, and the profile button on a main section. */
  readonly right?: ReactNode;
  /** A back button above the title, for every screen that isn't a tab. */
  readonly back?: ScreenBack;
}

/**
 * A screen's header (`.pa-head`): the back button, the eyebrow, a big Bricolage title, and the connection badge with
 * the profile button beside it.
 */
export function ScreenHeader({ title, eyebrow, right, back }: ScreenHeaderProps): ReactNode {
  const styles = useStyles();
  const eventId = useOptionalEventId();
  const accessory = use(HeaderAccessoryContext);
  return (
    <View style={[styles.header, back === undefined ? null : styles.headerWithBack]}>
      {back === undefined ? null : (
        <View style={styles.backRow}>
          <ScreenBackButton back={back} />
        </View>
      )}
      <View style={styles.titleRow}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          {eyebrow === undefined ? null : (
            <Text variant="sub" numberOfLines={1}>
              {eyebrow}
            </Text>
          )}
          <Text variant="title" accessibilityRole="header" numberOfLines={2}>
            {title}
          </Text>
        </View>
        {right ?? (
          <View style={styles.actions}>
            <ConnectionBadge eventId={eventId} />
            {back === undefined ? accessory : null}
          </View>
        )}
      </View>
    </View>
  );
}

/** «‹ Comandes»: the chip that goes back (`.pa-back`). Headers use `back`; this is for steps inside a screen. */
export function BackChip({ label, onPress }: { readonly label: string; readonly onPress: () => void }): ReactNode {
  return (
    <Chip
      label={label}
      glyph="back"
      onPress={onPress}
      accessibilityLabel={`${t.common.back}: ${label}`}
      style={{ alignSelf: 'flex-start' }}
    />
  );
}

export interface ScreenProps {
  readonly title: string;
  readonly eyebrow?: string;
  readonly headerRight?: ReactNode;
  /** Every screen that isn't a tab has one (screens.md › Going back). */
  readonly back?: ScreenBack;
  /** Under the header, outside the scroll: filters, category chips. */
  readonly toolbar?: ReactNode;
  readonly children?: ReactNode;
  /** Scrolls by default. Lists that scroll themselves (FlashList) turn it off. */
  readonly scroll?: boolean;
  /** Floats over the bottom (a cart bar, «M'ho emporto»). */
  readonly overlay?: ReactNode;
  /** `wide` for the bar view and admin tables; phone screens stay 560 px wide, centred. */
  readonly width?: 'phone' | 'wide';
  readonly contentStyle?: StyleProp<ViewStyle>;
}

/**
 * A screen of the app: the ground, the bubbles, the header, the offline banner, then the content, padded to clear
 * the tab bar. Every phone screen starts from it, so they all look and behave alike.
 */
export function Screen({
  title,
  eyebrow,
  headerRight,
  back,
  toolbar,
  children,
  scroll = true,
  overlay,
  width = 'phone',
  contentStyle,
}: ScreenProps): ReactNode {
  const styles = useStyles();
  const clearance = useBottomClearance();
  const column: ViewStyle =
    width === 'phone' ? { width: '100%', maxWidth: PHONE_CONTENT_MAX_WIDTH, alignSelf: 'center' } : { width: '100%' };
  const body = scroll ? (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={[styles.content, { paddingBottom: clearance }, contentStyle]}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1 }, contentStyle]}>{children}</View>
  );
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={styles.screen}>
      <Bubbles />
      <View style={[{ flex: 1 }, column]}>
        <ScreenHeader
          title={title}
          {...(eyebrow === undefined ? {} : { eyebrow })}
          {...(headerRight === undefined ? {} : { right: headerRight })}
          {...(back === undefined ? {} : { back })}
        />
        <OfflineBanner style={{ marginHorizontal: 16, marginBottom: 8 }} />
        {toolbar}
        {body}
        {overlay}
      </View>
    </SafeAreaView>
  );
}

const useStyles = makeStyles((theme) => ({
  screen: {
    flex: 1,
    backgroundColor: theme.colors.bg,
  },
  header: {
    paddingTop: theme.space.lg,
    paddingHorizontal: 18,
    paddingBottom: theme.space.sm,
    gap: theme.space.sm,
  },
  headerWithBack: {
    paddingTop: theme.space.sm,
  },
  backRow: {
    flexDirection: 'row',
    // The chip's left edge lines up with the title; its tap target reaches past it.
    marginLeft: -2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: theme.space.md,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
    marginBottom: 2,
  },
  content: {
    paddingHorizontal: theme.space.lg,
    paddingTop: theme.space.xs,
    gap: theme.space.md,
  },
}));
