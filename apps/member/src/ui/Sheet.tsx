import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  type Text as NativeText,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { boxShadow } from '@comandes/theme';

import { springs } from '@/motion';
import { t } from '@/strings';
import { useTheme, withAlpha } from '@/theme';

import { DialogHost } from './Dialog.tsx';
import { IconButton } from './IconButton.tsx';
import { Text } from './Text.tsx';
import { ToastHost } from './Toast.tsx';

export interface SheetProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The heading (`.pa-sheet` title, 26–30 px). Leave it out to draw your own header in `children`. */
  readonly title?: string;
  /** Something next to the title instead of plain text, e.g. a big order number with its table. */
  readonly header?: ReactNode;
  readonly children: ReactNode;
  /**
   * Heights it can rest at, as fractions of the window (`[0.5, 0.92]`). Without them it fits its content, up to
   * 92 % of the window, and scrolls beyond that. Dragging the handle moves between them; down past the lowest closes.
   */
  readonly snapPoints?: readonly number[];
  /** A footer that stays put while the content scrolls (the product sheet's «Afegir» button). */
  readonly footer?: ReactNode;
  /**
   * Whether it can be closed: the scrim, the close button, dragging it down, Android's back, Esc on the web and
   * VoiceOver's escape. Off for sheets with a half-done action, like a payment; the sheet then closes itself.
   */
  readonly dismissible?: boolean;
  readonly accessibilityLabel?: string;
}

const MAX_FRACTION = 0.92;
const CLOSE_DISTANCE = 120;
const CLOSE_VELOCITY = 900;
/** How much of a drag below its lowest rest point a sheet that can't close now follows: it stretches, then springs back. */
const RUBBER_BAND = 0.3;

/**
 * A bottom sheet (`.pa-sheet`): 28 px top corners, a grab handle, a tinted scrim. It springs up, follows the finger
 * on its handle, snaps between its snap points and closes when flung down. Drawn by the app (a transparent Modal,
 * Reanimated and Gesture Handler) so it's the same on iOS, Android and the web.
 *
 * For a sheet that's a whole route (an order's detail on a phone), Expo Router's `presentation: 'formSheet'` with
 * `sheetAllowedDetents` gives the native one instead; see ARCHITECTURE.md › Sheets.
 */
export function Sheet({
  open,
  onClose,
  title,
  header,
  children,
  snapPoints,
  footer,
  dismissible = true,
  accessibilityLabel,
}: SheetProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const reduced = useReducedMotion();
  const [mounted, setMounted] = useState(open);

  const maxHeight = window.height * MAX_FRACTION;
  const stops = (snapPoints ?? [])
    .map((fraction) => Math.min(maxHeight, window.height * fraction))
    .sort((a, b) => a - b);
  const top = stops.at(-1);
  // How far down the sheet sits at each stop: 0 is fully open (its highest stop, or all of its content).
  const restOffsets = top === undefined ? [0] : stops.map((stop) => top - stop);
  const lowestOffset = Math.max(...restOffsets);

  const offset = useSharedValue(window.height);
  const dragStart = useSharedValue(0);
  const titleRef = useRef<ComponentRef<typeof NativeText>>(null);
  const [footerHeight, setFooterHeight] = useState(0);

  if (open && !mounted) setMounted(true);

  const hide = (): void => {
    setMounted(false);
  };

  useEffect(() => {
    if (!mounted) return;
    if (open) {
      offset.set(reduced ? withTiming(0, { duration: 0 }) : withSpring(0, springs.gentle));
    } else {
      offset.set(
        withTiming(window.height, { duration: reduced ? 0 : 220 }, (finished) => {
          if (finished === true) scheduleOnRN(hide);
        }),
      );
    }
  }, [open, mounted, offset, reduced, window.height]);

  const close = (): void => {
    if (dismissible) onClose();
  };

  // VoiceOver and TalkBack start on the title, not on whatever comes first. (The web's modal focuses its first
  // control, the close button, and gives focus back to the opener when it closes.)
  const focusTitle = (): void => {
    if (Platform.OS === 'web' || titleRef.current === null) return;
    AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  };

  const pan = usePanGesture({
    onBegin: () => {
      'worklet';
      dragStart.set(offset.get());
    },
    onUpdate: (event) => {
      'worklet';
      const next = dragStart.get() + event.translationY;
      const past = next - lowestOffset;
      offset.set(Math.max(0, dismissible || past <= 0 ? next : lowestOffset + past * RUBBER_BAND));
    },
    onDeactivate: (event) => {
      'worklet';
      const at = offset.get();
      let nearest = restOffsets[0] ?? 0;
      for (const candidate of restOffsets) {
        if (Math.abs(candidate - at) < Math.abs(nearest - at)) nearest = candidate;
      }
      // Back to where it rests, carrying the fling. When it closes, closing takes over from wherever it is; when it
      // stays open (it asks first, or it can't close now), it's never left half-dragged.
      offset.set(withSpring(nearest, { ...springs.gentle, velocity: event.velocityY }));
      if (dismissible && (event.velocityY > CLOSE_VELOCITY || at - lowestOffset > CLOSE_DISTANCE)) {
        scheduleOnRN(close);
      }
    },
  });

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: offset.get() }] }));
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(offset.get(), [0, window.height], [1, 0], 'clamp'),
  }));

  if (!mounted) return null;
  const scrim = theme.name === 'dark' ? withAlpha(colors.bg, 0.74) : withAlpha(colors.text, 0.42);

  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={close}
      onShow={focusTitle}
      // The web wraps the content in its own dialog: name it, and the sheet below isn't a second one there.
      {...(Platform.OS === 'web' ? { 'aria-label': accessibilityLabel ?? title } : {})}
    >
      <GestureHandlerRootView style={StyleSheet.absoluteFill}>
        {/* Tapping the scrim closes it, but it's no control of its own: screen readers and the keyboard skip it and
            use the close button (or escape) instead, so it never takes the first focus. */}
        <Animated.View
          style={[StyleSheet.absoluteFill, { backgroundColor: scrim }, scrimStyle]}
          accessible={false}
          aria-hidden
          onStartShouldSetResponder={() => true}
          onResponderRelease={close}
        />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.anchor}
          pointerEvents="box-none"
        >
          <Animated.View
            accessibilityViewIsModal
            {...(Platform.OS === 'web'
              ? {}
              : { role: 'dialog' as const, 'aria-modal': true, accessibilityLabel: accessibilityLabel ?? title })}
            onAccessibilityEscape={close}
            style={[
              {
                height: top,
                maxHeight,
                width: '100%',
                maxWidth: 640,
                alignSelf: 'center',
                borderTopLeftRadius: theme.radii.sheet,
                borderTopRightRadius: theme.radii.sheet,
                backgroundColor: colors.surface,
                boxShadow: boxShadow(theme.shadows.card),
                paddingBottom: insets.bottom + 18,
              },
              sheetStyle,
            ]}
          >
            <GestureDetector gesture={pan}>
              <View style={styles.handleArea}>
                <View style={[styles.grab, { backgroundColor: colors.line }]} />
                {title === undefined && header === undefined && !dismissible ? null : (
                  <View style={styles.header}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      {header ??
                        (title === undefined ? null : (
                          <Text ref={titleRef} variant="heading" accessibilityRole="header">
                            {title}
                          </Text>
                        ))}
                    </View>
                    {dismissible ? (
                      <IconButton glyph="close" accessibilityLabel={t.common.close} onPress={close} />
                    ) : null}
                  </View>
                )}
              </View>
            </GestureDetector>
            <ScrollView
              style={{ flexGrow: 0, flexShrink: 1 }}
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
            >
              {children}
            </ScrollView>
            {footer === undefined ? null : (
              <View
                style={styles.footer}
                onLayout={(event) => {
                  setFooterHeight(event.nativeEvent.layout.height);
                }}
              >
                {footer}
              </View>
            )}
          </Animated.View>
        </KeyboardAvoidingView>
        <ToastHost layered offset={footer === undefined ? 24 : footerHeight + 26} />
        {/* A `confirm` asked while the sheet is open shows over it (Dialog.tsx › DialogHost). */}
        <DialogHost layered />
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  anchor: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  handleArea: {
    paddingTop: 10,
    paddingHorizontal: 18,
    gap: 12,
  },
  grab: {
    alignSelf: 'center',
    width: 44,
    height: 5,
    borderRadius: 3,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 4,
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 8,
    gap: 16,
  },
  footer: {
    paddingHorizontal: 18,
    paddingTop: 8,
  },
});
