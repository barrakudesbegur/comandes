import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Line } from 'react-native-svg';

import { useTheme } from '@/theme';

/**
 * The mockups' dashed separator (`border-bottom: 2px dashed var(--line)`). Drawn as an SVG line, because a dashed
 * border on one side only isn't drawn on iOS.
 */
export function Divider({
  dashed = true,
  inset = 0,
}: {
  readonly dashed?: boolean;
  readonly inset?: number;
}): ReactNode {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  if (!dashed) return <View style={{ height: 2, marginHorizontal: inset, backgroundColor: colors.line }} />;
  return (
    <View
      style={{ height: 2, marginHorizontal: inset }}
      onLayout={(event) => {
        setWidth(event.nativeEvent.layout.width);
      }}
      aria-hidden
    >
      {width > 0 ? (
        <Svg width={width} height={2}>
          <Line x1={0} y1={1} x2={width} y2={1} stroke={colors.line} strokeWidth={2} strokeDasharray="6 5" />
        </Svg>
      ) : null}
    </View>
  );
}
