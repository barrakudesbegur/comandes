import { createContext, use, type ReactNode } from 'react';
import { ScrollView, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PHONE_CONTENT_MAX_WIDTH } from '@/platform/layout';
import { useOptionalEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { makeStyles, useTheme } from '@/theme';

import { ConnectionPill, OfflineBanner } from './Banner.tsx';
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

export interface ScreenHeaderProps {
  readonly title: string;
  /** The line above the title. Inside an event it's the event's name and status. */
  readonly eyebrow?: string;
  /** Right of the title. Defaults to the connection pill. */
  readonly right?: ReactNode;
}

/** A screen's header (`.pa-head`): the eyebrow, a big Bricolage title, and the connection state. */
export function ScreenHeader({ title, eyebrow, right }: ScreenHeaderProps): ReactNode {
  const styles = useStyles();
  const eventId = useOptionalEventId();
  return (
    <View style={styles.header}>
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
      <View style={{ marginBottom: 6 }}>{right ?? <ConnectionPill eventId={eventId} />}</View>
    </View>
  );
}

/** «‹ Comandes»: the chip that goes back (`.pa-back`), above a detail. */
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
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: theme.space.md,
    paddingTop: theme.space.lg,
    paddingHorizontal: 18,
    paddingBottom: theme.space.sm,
  },
  content: {
    paddingHorizontal: theme.space.lg,
    paddingTop: theme.space.xs,
    gap: theme.space.md,
  },
}));
