import type { ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View, type DimensionValue } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut, ReduceMotion } from 'react-native-reanimated';

import { boxShadow } from '@comandes/theme';

import { springs } from '@/motion';
import { t } from '@/strings';
import { useTheme, withAlpha } from '@/theme';
import { IconButton, Text } from '@/ui';

/**
 * A centred card over the bar view (BarView › `.dlg` on `.scrim`): the name picker, the PIN pad, the station picker,
 * the counter sale. It springs in; the blurred, tinted scrim keeps the queue faintly visible behind it.
 */
export interface BarModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title?: string;
  readonly children: ReactNode;
  readonly width?: DimensionValue;
  readonly maxWidth?: number;
  readonly height?: DimensionValue;
  /** Whether tapping the scrim closes it. Off while something is half done (a PIN being typed). */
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
  if (!open) return null;
  const scrim = withAlpha(colors.bg, 0.72);
  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      supportedOrientations={['landscape', 'portrait']}
      onRequestClose={onClose}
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
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel={t.common.close}
          onPress={dismissible ? onClose : undefined}
        />
        <Animated.View
          entering={enter}
          role="dialog"
          aria-modal
          {...(title === undefined ? {} : { accessibilityLabel: title })}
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
              <IconButton glyph="close" accessibilityLabel={t.common.close} onPress={onClose} size={48} />
            </View>
          )}
          {children}
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}
