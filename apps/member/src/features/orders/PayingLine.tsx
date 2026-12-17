import type { ReactNode } from 'react';
import Animated from 'react-native-reanimated';

import type { Order } from '@/api';
import { fade } from '@/motion';
import { useTheme } from '@/theme';
import { Glyph, Text } from '@/ui';

import { orderPaying } from './paying.ts';
import { s } from './strings.ts';

/** «En efectiu amb 50 € · porta 7,50 € de canvi», with its symbol. Nothing when they didn't say, or nothing's owed. */
export function PayingLine({
  order,
  color,
  size = 15,
}: {
  readonly order: Pick<Order, 'handoverPayment' | 'money'>;
  readonly color?: string;
  readonly size?: number;
}): ReactNode {
  const { colors } = useTheme();
  const text = orderPaying(order);
  if (text === undefined) return null;
  const ink = color ?? colors.text;
  return (
    <Animated.View
      key={text}
      entering={fade.entering}
      accessible
      accessibilityLabel={s.paying.aria(text)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
    >
      <Glyph name={order.handoverPayment?.method === 'card' ? 'terminal' : 'cash'} color={ink} size={20} />
      <Text variant="bodyStrong" size={size} color={ink} style={{ flexShrink: 1 }}>
        {text}
      </Text>
    </Animated.View>
  );
}
