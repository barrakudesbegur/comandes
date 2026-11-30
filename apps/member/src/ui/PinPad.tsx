import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { boxShadow } from '@comandes/theme';

import { useShake } from '@/motion';
import { announce } from '@/platform/announce';
import { haptics } from '@/platform/haptics';
import { t } from '@/strings';
import { useTheme } from '@/theme';

import { Glyph } from './Glyph.tsx';
import { PressableScale } from './PressableScale.tsx';
import { Text } from './Text.tsx';

export interface PinPadProps {
  /** Called with the PIN once all its digits are in. The pad clears itself afterwards. */
  readonly onComplete: (pin: string) => void;
  readonly length?: number;
  /** A message under the dots, such as «PIN incorrecte. 3 intents més.». Each new one shakes the dots. */
  readonly error?: string | undefined;
  /** Five wrong tries lock it (domain.md › Who may do what). */
  readonly locked?: boolean;
  /** `large`: the tablet's 80 px round keys (SharedDevice). `compact`: a grid inside a sheet (MemberOrders). */
  readonly size?: 'large' | 'compact';
  readonly busy?: boolean;
}

const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'backspace'] as const;

/**
 * A manager's PIN pad: the dots, the message, and the keys. It never shows the digits. On the web the keyboard's
 * digits and backspace type too.
 */
export function PinPad({
  onComplete,
  length = 4,
  error,
  locked = false,
  size = 'large',
  busy = false,
}: PinPadProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const [pin, setPin] = useState('');
  const shake = useShake();
  const lastErrorRef = useRef(error);

  useEffect(() => {
    if (error !== undefined && error !== lastErrorRef.current) {
      shake.shake();
      haptics.error();
      // Android and the web read the message's live region; iOS is told.
      announce(error, { assertive: true, liveRegion: true });
    }
    lastErrorRef.current = error;
  }, [error, shake]);

  const press = (key: (typeof digits)[number]): void => {
    if (locked || busy || key === '') return;
    if (key === 'backspace') {
      setPin((current) => current.slice(0, -1));
      return;
    }
    const next = `${pin}${key}`;
    if (next.length < length) {
      setPin(next);
      return;
    }
    setPin('');
    onComplete(next);
  };

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target;
      // Not while typing somewhere else, nor with a modifier (a shortcut).
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'Backspace') {
        event.preventDefault();
        press('backspace');
      } else if (/^[0-9]$/u.test(event.key)) {
        event.preventDefault();
        press(event.key as (typeof digits)[number]); // A single digit, checked just above.
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [press]);

  const keySize = size === 'large' ? 80 : 48;
  return (
    <View style={{ alignItems: 'center', gap: size === 'large' ? 12 : 10, width: '100%' }}>
      <Animated.View
        style={[{ flexDirection: 'row', gap: 18, paddingVertical: 4 }, shake.style]}
        accessible
        accessibilityRole="text"
        accessibilityLabel={t.pin.dots(pin.length, length)}
      >
        {Array.from({ length }, (_, index) => {
          const on = index < pin.length;
          return (
            <View
              key={index}
              style={{
                width: 24,
                height: 24,
                borderRadius: 12,
                backgroundColor: on ? colors.primary : colors.surface2,
                borderWidth: 3,
                borderColor: on ? colors.primary : colors.text3,
              }}
            />
          );
        })}
      </Animated.View>
      <View
        collapsable={false}
        accessibilityLiveRegion="assertive"
        role="alert"
        style={{ minHeight: 36, justifyContent: 'center' }}
      >
        {error === undefined ? null : (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              minHeight: 36,
              paddingHorizontal: 16,
              borderRadius: 999,
              backgroundColor: colors.badBg,
            }}
          >
            <Glyph name="warning" color={colors.badText} size={18} />
            <Text variant="bodyStrong" size={16} color={colors.badText}>
              {error}
            </Text>
          </View>
        )}
      </View>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: 'center',
          columnGap: size === 'large' ? 22 : 6,
          rowGap: size === 'large' ? 10 : 6,
          width: size === 'large' ? keySize * 3 + 44 : '100%',
          opacity: locked ? 0.4 : 1,
        }}
      >
        {digits.map((key, index) => (
          <View
            key={`${key}-${String(index)}`}
            style={size === 'large' ? { width: keySize } : { width: '31.5%', flexGrow: 1 }}
          >
            {key === '' ? null : (
              <PressableScale
                disabled={locked || busy}
                accessibilityLabel={key === 'backspace' ? t.keypad.backspace : key}
                onPress={() => {
                  press(key);
                }}
                style={{
                  // The round keys stay round; the compact ones grow with large text.
                  ...(size === 'large' ? { height: keySize } : { minHeight: keySize }),
                  borderRadius: size === 'large' ? keySize / 2 : 18,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor:
                    key === 'backspace' ? colors.primarySoft : size === 'large' ? colors.surface2 : colors.surface,
                  boxShadow: key === 'backspace' ? undefined : boxShadow(theme.shadows.small),
                }}
              >
                {key === 'backspace' ? (
                  <Glyph name="backspace" color={colors.primary} size={size === 'large' ? 28 : 24} />
                ) : (
                  <Text variant="amount" size={size === 'large' ? 32 : 22} maxFontSizeMultiplier={1.5}>
                    {key}
                  </Text>
                )}
              </PressableScale>
            )}
          </View>
        ))}
      </View>
    </View>
  );
}
