import { useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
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
import {
  setToastOffset,
  toast,
  useCurrentToast,
  useIsTopToastLayer,
  useToastLiftValue,
  useToastOffsetValue,
  type Toast,
} from './toast-store.ts';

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

export interface ToastHostProps {
  /** A modal's own host (inside a Sheet or a Dialog), which draws over the modal while it's the newest one open. */
  readonly layered?: boolean;
  /** How far above the bottom safe area it sits, in a modal (over a sheet's footer). The root's host follows `useToastOffset`. */
  readonly offset?: number;
}

/**
 * Draws the current toast (`.pa-toast`): a dark pill (the text colour, with the ground's colour as its text), a tick
 * or a warning, the message, and either an action such as «Desfer» or a close button. Mounted in the root, and in each
 * Sheet and Dialog so a toast raised while one is open shows over it (`useIsTopToastLayer`).
 *
 * Its two live regions are always there, so a toast added to one is read: errors in an `alert`, the rest in a
 * `status`. Android and the web read them; iOS is told by `toast.show` (`platform/announce.ts`).
 */
export function ToastHost({ layered = false, offset: modalOffset }: ToastHostProps): ReactNode {
  const top = useIsTopToastLayer(layered);
  const current = useCurrentToast();
  const storeOffset = useToastOffsetValue();
  const lift = useToastLiftValue();
  const insets = useSafeAreaInsets();
  const shown = top ? current : null;
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        left: 16,
        right: 16,
        bottom: (modalOffset ?? storeOffset + lift) + insets.bottom,
        alignItems: 'center',
      }}
    >
      <View
        collapsable={false}
        pointerEvents="box-none"
        role="status"
        accessibilityLiveRegion="polite"
        style={styles.region}
      >
        {shown === null || shown.tone === 'error' ? null : <ToastCard key={shown.id} toast={shown} />}
      </View>
      <View
        collapsable={false}
        pointerEvents="box-none"
        role="alert"
        accessibilityLiveRegion="assertive"
        style={styles.region}
      >
        {shown?.tone === 'error' ? <ToastCard key={shown.id} toast={shown} /> : null}
      </View>
    </View>
  );
}

function ToastCard({ toast: current }: { readonly toast: Toast }): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const error = current.tone === 'error';
  return (
    <Animated.View
      entering={entering}
      exiting={exiting}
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
        aria-hidden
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
  );
}

const styles = StyleSheet.create({
  region: { width: '100%', alignItems: 'center' },
});
