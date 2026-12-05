import { useEffect, useEffectEvent, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  type Text as NativeText,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  useCompetingGestures,
  useNativeGesture,
  usePanGesture,
} from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  FadeInLeft,
  FadeInRight,
  FadeOut,
  interpolate,
  ReduceMotion,
  scrollTo,
  useAnimatedRef,
  useAnimatedStyle,
  useReducedMotion,
  useScrollOffset,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { boxShadow } from '@comandes/theme';

import { springs } from '@/motion';
import { useHoldUpdates } from '@/platform/update-holds';
import { t } from '@/strings';
import { useTheme, withAlpha } from '@/theme';

import { DialogHost, useDialogShown } from './Dialog.tsx';
import { IconButton } from './IconButton.tsx';
import {
  backAction,
  EDGE_WIDTH,
  edgeSwipeCommits,
  followFinger,
  MAX_FRACTION,
  releaseOutcome,
  restOffsets,
  sheetTakesDrag,
  stepDirection,
  type StepDirection,
} from './sheet-motion.ts';
import { Text } from './Text.tsx';
import { ToastHost } from './Toast.tsx';

/** The step a sheet with steps shows (the charge sheet's methods, then «Efectiu»…). */
export interface SheetStep {
  /** Changes when the step changes: the content slides in, forward or back by `depth`. */
  readonly key: string;
  /** 0 at the first step. A deeper step slides in from the trailing edge; a shallower one from the leading edge. */
  readonly depth: number;
}

export interface SheetProps {
  readonly open: boolean;
  /**
   * Asked to close: the scrim, the close button, dragging it down, and (at the first step) Android's back, Esc on the
   * web and VoiceOver's escape. Close it by setting `open` to false, now or after asking (`confirm`): while `open`
   * stays true, the sheet springs back fully open, wherever the close came from.
   */
  readonly onClose: () => void;
  /** The heading (`.pa-sheet` title, 26–30 px). Leave it out to draw your own header in `children`. */
  readonly title?: string;
  /** Something next to the title instead of plain text, e.g. a big order number with its table. */
  readonly header?: ReactNode;
  readonly children: ReactNode;
  /**
   * Heights it can rest at, as fractions of the window (`[0.5, 0.92]`). Without them it fits its content, up to
   * 92 % of the window, and scrolls beyond that. Dragging moves between them; down past the lowest closes.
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
  /** For a sheet with steps: the step on screen. Its content slides forward or back as it changes. */
  readonly step?: SheetStep | undefined;
  /**
   * Goes one step back. While it's set, a back button shows before the title, and Android's back, Esc on the web and
   * VoiceOver's escape come here instead of closing. Leave it out at the first step.
   */
  readonly onBack?: (() => void) | undefined;
  /** Where back goes, for screen readers («Enrere: Mètodes»). */
  readonly backLabel?: string | undefined;
}

/**
 * Within this long after Android's keyboard went down, a back press was the one that closed it: React Native reports
 * that press to the Modal too (react/react-native#60121), and the sheet stays.
 */
const KEYBOARD_BACK_WINDOW_MS = 300;

/**
 * The sheet is dragged from anywhere on native: the handle, the header, the footer, and the content once it's
 * scrolled to its top. On the web only from the handle and the header: a touch on the content scrolls it the
 * browser's way, and a mouse there selects text.
 */
const DRAG_ANYWHERE = Platform.OS !== 'web';

/** iOS's swipe from the leading edge goes a step back, as in a navigation stack; Android's back gesture is the system's. */
const EDGE_SWIPE_BACK = Platform.OS === 'ios';

/**
 * A bottom sheet (`.pa-sheet`): 28 px top corners, a grab handle, a tinted scrim. It springs up, follows the finger
 * from anywhere on it (the content first scrolls back to its top, as on iOS), snaps between its snap points and
 * closes when flung down. Drawn by the app (a transparent Modal, Reanimated and Gesture Handler) so it's the same on
 * iOS, Android and the web, and can open over the bar's modals and under Apple's Tap to Pay screen.
 *
 * Steps (`step`, `onBack`): a flow inside the sheet shows one step at a time, with a back button before the title on
 * every step after the first; Android's back, Esc and VoiceOver's escape go one step back, and close only at the first
 * step. Closing always stays one gesture away: the close button, the scrim and dragging it down. With reduced motion
 * nothing slides: the sheet and its steps fade.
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
  step,
  onBack,
  backLabel,
}: SheetProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const reduced = useReducedMotion();
  // A sheet is a step in progress (a charge, a handover, a refund, an edit): no update reloads the app under it.
  useHoldUpdates(open);
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState<{ step: SheetStep | undefined; direction: StepDirection }>({
    step,
    direction: 'none',
  });
  const [closeAttempts, setCloseAttempts] = useState(0);
  const [edgeBacks, setEdgeBacks] = useState(0);

  const maxHeight = window.height * MAX_FRACTION;
  const rests = restOffsets(window.height, snapPoints);
  const lowest = Math.max(...rests);
  const highest = snapPoints === undefined || snapPoints.length === 0 ? undefined : Math.max(...snapPoints);
  const top = highest === undefined ? undefined : Math.min(maxHeight, window.height * highest);

  /** How far down the sheet sits: 0 fully open, `window.height` gone. */
  const offset = useSharedValue(window.height);
  /** With reduced motion the sheet fades in and out instead of sliding. */
  const fade = useSharedValue(reduced ? 0 : 1);
  /** The rest point it goes back to when a close doesn't happen (asked, refused) or a drag ends short. */
  const restAt = useSharedValue(0);
  // The drag: where the finger is (unstretched), whether the sheet follows it now or the content scrolls, and where the
  // finger went down.
  const raw = useSharedValue(0);
  const lastTranslation = useSharedValue(0);
  const following = useSharedValue(false);
  const moved = useSharedValue(false);
  const inContent = useSharedValue(false);
  const pinnedScroll = useSharedValue(0);
  const contentTop = useSharedValue(0);
  const contentBottom = useSharedValue(0);
  const sheetHeight = useSharedValue(0);
  const sheetWidth = useSharedValue(0);
  /** How far the content follows a swipe back from the leading edge (iOS). */
  const swipe = useSharedValue(0);

  const titleRef = useRef<ComponentRef<typeof NativeText>>(null);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const scrollY = useScrollOffset(scrollRef);
  const [footerHeight, setFooterHeight] = useState(0);
  const keyboardHiddenAtRef = useRef(0);
  const sawDialogRef = useRef(false);
  const dialogShown = useDialogShown();

  if (open && !mounted) {
    setMounted(true);
    setShown({ step, direction: 'none' });
  }
  // A new step slides in, forward or back (state adjusted while rendering, as React recommends).
  if (step?.key !== shown.step?.key) {
    setShown({ step, direction: open && mounted ? stepDirection(shown.step, step) : 'none' });
  }

  const hide = (): void => {
    setMounted(false);
  };

  useEffect(() => {
    if (!mounted) return;
    if (open) {
      restAt.set(0);
      if (reduced) {
        offset.set(0);
        fade.set(withTiming(1, { duration: 150, reduceMotion: ReduceMotion.Never }));
      } else {
        fade.set(1);
        offset.set(withSpring(0, springs.gentle));
      }
    } else if (reduced) {
      fade.set(
        withTiming(0, { duration: 120, reduceMotion: ReduceMotion.Never }, (finished) => {
          if (finished === true) scheduleOnRN(hide);
        }),
      );
    } else {
      offset.set(
        withTiming(window.height, { duration: 220 }, (finished) => {
          if (finished === true) scheduleOnRN(hide);
        }),
      );
    }
  }, [open, mounted, offset, fade, restAt, reduced, window.height]);

  /** Back where it rests, fully open: after a close that didn't happen, a refused drag, or a confirm answered «no». */
  const springBack = (): void => {
    offset.set(withSpring(restAt.get(), springs.gentle));
  };
  const keepOpen = useEffectEvent((): void => {
    if (open) springBack();
  });

  // A close asked for that left the sheet open (the parent asks first, or refused): it springs back, wherever the
  // close came from. React renders the parent's own `open = false` in the same pass, so a close that happens slides on.
  useEffect(() => {
    if (closeAttempts > 0) keepOpen();
  }, [closeAttempts]);

  // And once a confirm asked over it is answered, in case anything moved it meanwhile.
  useEffect(() => {
    if (dialogShown) {
      sawDialogRef.current = true;
      return;
    }
    if (!sawDialogRef.current) return;
    sawDialogRef.current = false;
    keepOpen();
  }, [dialogShown]);

  // A swipe back that went back: the next step comes in, from the leading edge, where the swipe left the content.
  useEffect(() => {
    if (edgeBacks > 0) swipe.set(0);
  }, [edgeBacks, swipe]);

  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const subscription = Keyboard.addListener('keyboardDidHide', () => {
      keyboardHiddenAtRef.current = Date.now();
    });
    return () => {
      subscription.remove();
    };
  }, []);

  const attemptClose = (): void => {
    if (!dismissible) {
      springBack();
      return;
    }
    onClose();
    setCloseAttempts((count) => count + 1);
  };

  const swipedBack = (): void => {
    onBack?.();
    setEdgeBacks((count) => count + 1);
  };

  /** Android's back, Esc on the web, VoiceOver's escape: the keyboard first, then a step back, then closing. */
  const goBack = (): void => {
    const keyboardUp =
      Platform.OS === 'android' &&
      (Keyboard.isVisible() || Date.now() - keyboardHiddenAtRef.current < KEYBOARD_BACK_WINDOW_MS);
    switch (backAction({ canGoBack: onBack !== undefined, dismissible, keyboardUp })) {
      case 'keyboard':
        Keyboard.dismiss();
        return;
      case 'step':
        onBack?.();
        return;
      case 'close':
        attemptClose();
        return;
      case 'none':
        return;
    }
  };

  // VoiceOver and TalkBack start on the title, not on whatever comes first, and come back to it on each new step.
  // (The web's modal focuses its first control, the close button, and gives focus back to the opener when it closes.)
  const focusTitle = (): void => {
    if (Platform.OS === 'web' || titleRef.current === null) return;
    AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
  };
  const focusOnStep = useEffectEvent(focusTitle);
  const stepKey = step?.key;
  useEffect(() => {
    if (stepKey !== undefined) focusOnStep();
  }, [stepKey]);

  const scrollGesture = useNativeGesture({});
  const pan = usePanGesture({
    activeOffsetY: [-10, 10],
    failOffsetX: [-14, 14],
    // With the content's scroll (no spread here: the worklets plugin reads this object as written).
    simultaneousWith: DRAG_ANYWHERE ? scrollGesture : undefined,
    onBegin: (event) => {
      'worklet';
      inContent.set(DRAG_ANYWHERE && event.y >= contentTop.get() && event.y <= contentBottom.get());
    },
    onActivate: (event) => {
      'worklet';
      lastTranslation.set(event.translationY);
      following.set(false);
      moved.set(false);
    },
    onUpdate: (event) => {
      'worklet';
      const dy = event.translationY - lastTranslation.get();
      lastTranslation.set(event.translationY);
      if (following.get()) {
        const next = raw.get() + dy;
        // Back up to fully open with the finger on the content: the content scrolls from here on.
        if (inContent.get() && next <= 0 && dy < 0) {
          raw.set(0);
          offset.set(0);
          following.set(false);
          return;
        }
        raw.set(next);
        offset.set(followFinger(next, lowest, dismissible));
        // The content stays where it was while the sheet moves under the finger.
        if (inContent.get() && scrollY.get() !== pinnedScroll.get()) scrollTo(scrollRef, 0, pinnedScroll.get(), false);
        return;
      }
      if (!sheetTakesDrag({ offset: offset.get(), dy, scrollY: scrollY.get(), inContent: inContent.get() })) return;
      following.set(true);
      moved.set(true);
      pinnedScroll.set(Math.max(0, scrollY.get()));
      const next = offset.get() + dy;
      raw.set(next);
      offset.set(followFinger(next, lowest, dismissible));
    },
    onDeactivate: (event) => {
      'worklet';
      if (!moved.get()) return;
      following.set(false);
      const outcome = releaseOutcome({
        offset: offset.get(),
        velocityY: event.velocityY,
        rests,
        dismissible,
        height: sheetHeight.get(),
      });
      if (outcome.kind === 'close') {
        // On its way out, carrying the fling. If it stays open (it asks first), it springs back up (`keepOpen`).
        offset.set(withSpring(window.height, { ...springs.gentle, velocity: event.velocityY }));
        scheduleOnRN(attemptClose);
        return;
      }
      restAt.set(outcome.offset);
      offset.set(withSpring(outcome.offset, { ...springs.gentle, velocity: event.velocityY }));
    },
  });

  const edgeBack = usePanGesture({
    enabled: EDGE_SWIPE_BACK && onBack !== undefined,
    hitSlop: { left: 0, width: EDGE_WIDTH },
    activeOffsetX: 12,
    failOffsetY: [-12, 12],
    onUpdate: (event) => {
      'worklet';
      swipe.set(Math.max(0, event.translationX));
    },
    onDeactivate: (event) => {
      'worklet';
      if (edgeSwipeCommits(event.translationX, event.velocityX, sheetWidth.get())) {
        swipe.set(
          withTiming(sheetWidth.get(), { duration: reduced ? 0 : 120 }, (finished) => {
            if (finished === true) scheduleOnRN(swipedBack);
          }),
        );
        return;
      }
      swipe.set(withSpring(0, { ...springs.snappy, velocity: event.velocityX }));
    },
  });
  const sheetGesture = useCompetingGestures(pan, edgeBack);

  const swipeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: swipe.get() }],
    opacity: sheetWidth.get() === 0 ? 1 : 1 - (swipe.get() / sheetWidth.get()) * 0.6,
  }));

  const sheetStyle = useAnimatedStyle(() => ({
    opacity: fade.get(),
    transform: [{ translateY: offset.get() }],
  }));
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: fade.get() * interpolate(offset.get(), [0, window.height], [1, 0], 'clamp'),
  }));

  if (!mounted) return null;
  const scrim = theme.name === 'dark' ? withAlpha(colors.bg, 0.74) : withAlpha(colors.text, 0.42);
  const direction = shown.direction;
  const backName = backLabel === undefined ? t.common.back : `${t.common.back}: ${backLabel}`;

  const head = (
    <View style={styles.handleArea}>
      <View style={[styles.grab, { backgroundColor: colors.line }]} />
      {title === undefined && header === undefined && !dismissible && onBack === undefined ? null : (
        <View style={styles.header}>
          {onBack === undefined ? null : (
            <Animated.View entering={FadeIn.duration(150).reduceMotion(ReduceMotion.Never)}>
              <IconButton glyph="back" accessibilityLabel={backName} onPress={onBack} />
            </Animated.View>
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            {header ??
              (title === undefined ? null : (
                <Text ref={titleRef} variant="heading" accessibilityRole="header">
                  {title}
                </Text>
              ))}
          </View>
          {dismissible ? <IconButton glyph="close" accessibilityLabel={t.common.close} onPress={attemptClose} /> : null}
        </View>
      )}
    </View>
  );

  const content =
    step === undefined ? (
      children
    ) : (
      <Animated.View key={step.key} {...stepTransition(direction, reduced)} style={styles.step}>
        {children}
      </Animated.View>
    );

  const scroll = (
    <Animated.ScrollView
      ref={scrollRef}
      style={[{ flexGrow: 0, flexShrink: 1 }, swipeStyle]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      // At the top, pulling down moves the sheet (as iOS's sheets do), not a bounce or Android's stretch.
      bounces={!DRAG_ANYWHERE}
      overScrollMode={DRAG_ANYWHERE ? 'never' : 'auto'}
      onLayout={(event) => {
        const { y, height } = event.nativeEvent.layout;
        contentTop.set(y);
        contentBottom.set(y + height);
      }}
    >
      {content}
    </Animated.ScrollView>
  );

  const sheet = (
    <Animated.View
      accessibilityViewIsModal
      {...(Platform.OS === 'web'
        ? {}
        : { role: 'dialog' as const, 'aria-modal': true, accessibilityLabel: accessibilityLabel ?? title })}
      onAccessibilityEscape={goBack}
      onLayout={(event) => {
        sheetHeight.set(event.nativeEvent.layout.height);
        sheetWidth.set(event.nativeEvent.layout.width);
      }}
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
      {DRAG_ANYWHERE ? head : <GestureDetector gesture={sheetGesture}>{head}</GestureDetector>}
      {DRAG_ANYWHERE ? <GestureDetector gesture={scrollGesture}>{scroll}</GestureDetector> : scroll}
      {footer === undefined ? null : (
        <Animated.View
          key={step?.key}
          {...(direction === 'none' ? {} : { entering: FadeIn.duration(150).reduceMotion(ReduceMotion.Never) })}
          style={[styles.footer, swipeStyle]}
          onLayout={(event) => {
            setFooterHeight(event.nativeEvent.layout.height);
          }}
        >
          {footer}
        </Animated.View>
      )}
    </Animated.View>
  );

  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={goBack}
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
          onResponderRelease={attemptClose}
        />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.anchor}
          pointerEvents="box-none"
        >
          {DRAG_ANYWHERE ? <GestureDetector gesture={sheetGesture}>{sheet}</GestureDetector> : sheet}
        </KeyboardAvoidingView>
        <ToastHost layered offset={footer === undefined ? 24 : footerHeight + 26} />
        {/* A `confirm` asked while the sheet is open shows over it (Dialog.tsx › DialogHost). */}
        <DialogHost layered />
      </GestureHandlerRootView>
    </Modal>
  );
}

/**
 * A new step: Material's shared axis (a short slide with a fade, from the trailing edge going forward and the leading
 * edge going back) while the step going out fades in place. Only fades with reduced motion. The first step doesn't
 * move: the sheet's own entrance is enough.
 */
function stepTransition(direction: StepDirection, reduced: boolean) {
  if (direction === 'none') return {};
  const exiting = FadeOut.duration(100).reduceMotion(ReduceMotion.Never);
  if (reduced || direction === 'swap') {
    return { entering: FadeIn.duration(reduced ? 120 : 180).reduceMotion(ReduceMotion.Never), exiting };
  }
  const entering = (direction === 'forward' ? FadeInRight : FadeInLeft)
    .springify()
    .duration(springs.snappy.duration)
    .dampingRatio(1)
    .reduceMotion(ReduceMotion.System);
  return { entering, exiting };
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
  step: {
    gap: 16,
  },
  footer: {
    paddingHorizontal: 18,
    paddingTop: 8,
  },
});
