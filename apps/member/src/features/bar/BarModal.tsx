import { useRef, type ComponentRef, type ReactNode } from 'react';
import { Modal, Platform, StyleSheet, View, type DimensionValue } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut, ReduceMotion } from 'react-native-reanimated';

import { boxShadow } from '@comandes/theme';

import { springs } from '@/motion';
import { t } from '@/strings';
import { useTheme, withAlpha } from '@/theme';
import { IconButton, Text, ToastHost, useInitialFocusOnWeb } from '@/ui';

/**
 * A centred card over the bar view (BarView › `.dlg` on `.scrim`): the name picker, the PIN pad, the station picker,
 * the counter sale. It springs in; the blurred, tinted scrim keeps the queue faintly visible behind it.
 */
export interface BarModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title?: string;
  /** Its name for screen readers when it has no `title` (the approval's «Qui ho aprova?»). */
  readonly accessibilityLabel?: string;
  readonly children: ReactNode;
  readonly width?: DimensionValue;
  readonly maxWidth?: number;
  readonly height?: DimensionValue;
  /**
   * Whether it can be closed: the scrim, the close button, Android's back, Esc on the web and VoiceOver's escape. Off
   * while something is half done (a PIN being typed).
   */
  readonly dismissible?: boolean;
  /** The card's own ground: `surface` (default) or the page's `bg` for a big panel like «Venda». */
  readonly ground?: 'surface' | 'bg';
  readonly padding?: number;
}

// It rises into place rather than zooming: lists inside (the «Venda» menu grid) measure themselves as they mount, and a
// scale would hand them a shrunken width on the web.
const enter = FadeInDown.springify()
  .duration(springs.snappy.duration)
  .dampingRatio(0.9)
  .reduceMotion(ReduceMotion.System);

export function BarModal({
  open,
  onClose,
  title,
  accessibilityLabel,
  children,
  width = '100%',
  maxWidth = 640,
  height,
  dismissible = true,
  ground = 'surface',
  padding = 22,
}: BarModalProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const cardRef = useRef<ComponentRef<typeof Animated.View>>(null);
  useInitialFocusOnWeb(cardRef, open);
  if (!open) return null;
  const scrim = withAlpha(colors.bg, 0.72);
  const label = accessibilityLabel ?? title;
  const close = (): void => {
    if (dismissible) onClose();
  };
  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      supportedOrientations={['landscape', 'portrait']}
      onRequestClose={close}
      // The web wraps the content in its own dialog: name it, and the card below isn't a second one there.
      {...(Platform.OS === 'web' && label !== undefined ? { 'aria-label': label } : {})}
    >
      <Animated.View
        entering={FadeIn.duration(150).reduceMotion(ReduceMotion.System)}
        exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.System)}
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: scrim,
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
          },
        ]}
      >
        {/* Tapping the scrim closes it, but it's no control of its own: screen readers and the keyboard use the close
            button (or escape), so the scrim never takes the first focus. */}
        <View
          style={StyleSheet.absoluteFill}
          accessible={false}
          aria-hidden
          onStartShouldSetResponder={() => true}
          onResponderRelease={close}
        />
        <Animated.View
          ref={cardRef}
          entering={enter}
          {...(Platform.OS === 'web'
            ? {}
            : {
                role: 'dialog' as const,
                'aria-modal': true,
                ...(label === undefined ? {} : { accessibilityLabel: label }),
              })}
          onAccessibilityEscape={close}
          style={{
            width,
            maxWidth,
            ...(height === undefined ? {} : { height }),
            maxHeight: '100%',
            padding,
            gap: 16,
            borderRadius: theme.radii.sheet,
            backgroundColor: ground === 'bg' ? colors.bg : colors.surface,
            boxShadow: `${boxShadow(theme.shadows.card)}, 0px 0px 0px 2px ${colors.line}`,
            overflow: 'hidden',
          }}
        >
          {title === undefined ? null : (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <Text variant="title" size={28} accessibilityRole="header" style={{ flex: 1 }}>
                {title}
              </Text>
              {dismissible ? (
                <IconButton glyph="close" accessibilityLabel={t.common.close} onPress={close} size={48} />
              ) : null}
            </View>
          )}
          {children}
        </Animated.View>
        <ToastHost layered />
      </Animated.View>
    </Modal>
  );
}
