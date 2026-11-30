import { useEffect, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { FadeOutDown, ReduceMotion, SlideInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { boxShadow } from '@comandes/theme';

import { springs } from '@/motion';
import { PHONE_CONTENT_MAX_WIDTH } from '@/platform/layout';
import { t } from '@/strings';
import { useTheme } from '@/theme';

import { Button } from './Button.tsx';
import { Glyph } from './Glyph.tsx';
import { IconButton } from './IconButton.tsx';
import { Text } from './Text.tsx';
import { setToastOffset, toast, useCurrentToast, useToastOffsetValue } from './toast-store.ts';

/** Lifts toasts by `value` while the calling layout is mounted (the tabs layout, over its floating bar). */
export function useToastOffset(value: number): void {
  useEffect(() => {
    setToastOffset(value);
    return () => {
      setToastOffset(undefined);
    };
  }, [value]);
}

const entering = SlideInDown.springify()
  .duration(springs.snappy.duration)
  .dampingRatio(0.8)
  .reduceMotion(ReduceMotion.System);
const exiting = FadeOutDown.duration(160).reduceMotion(ReduceMotion.System);

/**
 * Draws the current toast (`.pa-toast`): a dark pill (the text colour, with the ground's colour as its text), a tick
 * or a warning, the message, and either an action such as «Desfer» or a close button. Mounted once, in the root.
 */
export function ToastHost(): ReactNode {
  const current = useCurrentToast();
  const theme = useTheme();
  const { colors } = theme;
  const offset = useToastOffsetValue();
  const insets = useSafeAreaInsets();
  if (current === null) return null;
  const error = current.tone === 'error';
  return (
    <View
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 16, right: 16, bottom: offset + insets.bottom, alignItems: 'center' }}
    >
      <Animated.View
        key={current.id}
        entering={entering}
        exiting={exiting}
        accessibilityRole={error ? 'alert' : 'summary'}
        accessibilityLiveRegion={error ? 'assertive' : 'polite'}
        style={{
          width: '100%',
          maxWidth: PHONE_CONTENT_MAX_WIDTH,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingVertical: 6,
          paddingRight: 6,
          paddingLeft: 12,
          borderRadius: 22,
          backgroundColor: colors.text,
          boxShadow: boxShadow(theme.shadows.card),
        }}
      >
        <View
          style={{
            width: 30,
            height: 30,
            borderRadius: 15,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: error ? colors.badBg : current.tone === 'info' ? colors.infoBg : colors.okBg,
          }}
        >
          <Glyph
            name={error ? 'warning' : current.tone === 'info' ? 'info' : 'check'}
            color={error ? colors.badText : current.tone === 'info' ? colors.infoText : colors.okText}
            size={18}
          />
        </View>
        <Text variant="bodyStrong" color={colors.bg} style={{ flex: 1, paddingVertical: 6 }}>
          {current.message}
        </Text>
        {current.action === undefined ? (
          <IconButton
            glyph="close"
            variant="ghost"
            color={colors.bg}
            accessibilityLabel={t.common.close}
            onPress={() => {
              toast.dismiss(current.id);
            }}
          />
        ) : (
          <Button
            label={current.action.label}
            variant="tint"
            size="sm"
            icon="undo"
            onPress={() => {
              current.action?.onPress();
              toast.dismiss(current.id);
            }}
          />
        )}
      </Animated.View>
    </View>
  );
}
