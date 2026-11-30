import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import type { Cents } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { t } from '@/strings';
import { useTheme } from '@/theme';

import { Glyph } from './Glyph.tsx';
import { moneyEntryCents, nextMoneyEntry, type KeypadKey } from './money-entry.ts';
import { PressableScale } from './PressableScale.tsx';
import { Text } from './Text.tsx';

export type { KeypadKey } from './money-entry.ts';

const layout: readonly (KeypadKey | null)[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', 'backspace'];

export interface KeypadProps {
  readonly onKey: (key: KeypadKey) => void;
  /** Money has a comma key; a PIN doesn't. */
  readonly decimal?: boolean;
  readonly keyHeight?: number;
  readonly disabled?: boolean;
}

/** A number pad (`.pa-key`): three columns of 52 px keys, the backspace bottom right. Each key ticks. */
export function Keypad({ onKey, decimal = true, keyHeight = 52, disabled = false }: KeypadProps): ReactNode {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {layout.map((key, index) => {
        const blank = key === null || (key === ',' && !decimal);
        return (
          <View key={key ?? `blank-${String(index)}`} style={{ width: '31.5%', flexGrow: 1 }}>
            {blank ? null : (
              <PressableScale
                disabled={disabled}
                accessibilityLabel={key === 'backspace' ? t.keypad.backspace : key === ',' ? t.keypad.comma : key}
                onPress={() => {
                  onKey(key);
                }}
                style={{
                  minHeight: keyHeight,
                  borderRadius: 18,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: theme.colors.surface,
                  boxShadow: boxShadow(theme.shadows.small),
                }}
              >
                {key === 'backspace' ? (
                  <Glyph name="backspace" color={theme.colors.text} size={26} />
                ) : (
                  <Text variant="name" size={22}>
                    {key}
                  </Text>
                )}
              </PressableScale>
            )}
          </View>
        );
      })}
    </View>
  );
}

/**
 * The state behind a money keypad: what was typed («7,5») and its value in cents. At most 4 euro digits and 2
 * decimals; a second comma is ignored.
 *
 *     const amount = useMoneyEntry();
 *     <Text variant="amount" size={48}>{formatEur(amount.cents)}</Text>
 *     <Keypad onKey={amount.press} />
 */
export function useMoneyEntry(initial = ''): {
  readonly text: string;
  readonly cents: Cents;
  readonly press: (key: KeypadKey) => void;
  readonly clear: () => void;
  readonly set: (text: string) => void;
} {
  const [text, setText] = useState(initial);
  return {
    text,
    cents: moneyEntryCents(text),
    press: (key) => {
      setText((current) => nextMoneyEntry(current, key));
    },
    clear: () => {
      setText('');
    },
    set: setText,
  };
}
