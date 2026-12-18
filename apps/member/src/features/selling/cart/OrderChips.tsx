import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { LinearTransition, ReduceMotion, ZoomIn, ZoomOut } from 'react-native-reanimated';

import { boxShadow } from '@comandes/theme';

import { springs } from '@/motion';
import { useTheme } from '@/theme';
import { Glyph, PressableScale, Sticker, Text } from '@/ui';

import { s } from '../strings.ts';
import { cartLineName, type CartLine } from './cart.ts';

const enter = ZoomIn.springify()
  .duration(springs.snappy.duration)
  .dampingRatio(springs.snappy.dampingRatio)
  .reduceMotion(ReduceMotion.System);
const leave = ZoomOut.duration(140).reduceMotion(ReduceMotion.System);
const move = LinearTransition.springify()
  .duration(springs.snappy.duration)
  .dampingRatio(springs.snappy.dampingRatio)
  .reduceMotion(ReduceMotion.System);

/** The chips' row height: fixed, so a new chip never pushes the board down. */
export const ORDER_CHIPS_HEIGHT = 52;

/**
 * The order on the board («Tauler»), as a row of chips at the top: each line's drawing and how many. A tap takes one
 * away, with the selection tick; the row scrolls sideways and never wraps, so the board under it doesn't move.
 */
export function OrderChips({
  lines,
  onLess,
  trailing,
}: {
  readonly lines: readonly CartLine[];
  readonly onLess: (key: string) => void;
  /** After the chips, at the row's end: the layout toggle. */
  readonly trailing?: ReactNode;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  return (
    <View style={{ height: ORDER_CHIPS_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 12 }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        role="group"
        accessibilityLabel={s.board.order}
        style={{ flex: 1 }}
        contentContainerStyle={{ alignItems: 'center', gap: 8, paddingLeft: 12, paddingRight: 4 }}
      >
        {lines.length === 0 ? (
          <Animated.View entering={enter}>
            <Text variant="sub" tone="secondary">
              {s.board.empty}
            </Text>
          </Animated.View>
        ) : (
          lines.map((line) => {
            const name = cartLineName(line);
            const art = line.kind === 'menuEntry' ? line.illustration : 'custom-amount';
            return (
              <Animated.View key={line.key} entering={enter} exiting={leave} layout={move}>
                <PressableScale
                  haptic="selection"
                  onPress={() => {
                    onLess(line.key);
                  }}
                  accessibilityLabel={s.board.less(name, line.quantity)}
                  style={{
                    height: 44,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    paddingLeft: 4,
                    paddingRight: 10,
                    borderRadius: 999,
                    backgroundColor: colors.surface,
                    boxShadow: boxShadow(theme.shadows.small),
                  }}
                >
                  {art === undefined ? <View style={{ width: 8 }} /> : <Sticker source={art} size={34} />}
                  <Text variant="amount" size={16} maxFontSizeMultiplier={1.3}>
                    {`×${String(line.quantity)}`}
                  </Text>
                  <Glyph name="minus" size={14} color={colors.text3} />
                </PressableScale>
              </Animated.View>
            );
          })
        )}
      </ScrollView>
      {trailing}
    </View>
  );
}
