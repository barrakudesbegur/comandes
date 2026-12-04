import type { ReactNode } from 'react';
import { Platform, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';

import { ageSignShape as sign, boxShadow } from '@comandes/theme';

import { t } from '@/strings';
import { useTheme } from '@/theme';

/** It grows with the system's text size as far as the tight labels do (Text), so it keeps up with the stickers. */
const MAX_SCALE = 1.6;

export interface AgeSignProps {
  /** The diameter at the default text size, in pt. */
  readonly size?: number;
  readonly tilt?: 'left' | 'right' | 'none';
  /** What screen readers say. Defaults to «només per a majors d'edat»; inside a labelled card it isn't read. */
  readonly accessibilityLabel?: string;
  readonly style?: StyleProp<ViewStyle>;
}

/**
 * The no-under-18 sign on what has alcohol (design/icons/sign-18.svg): a round sticker, light in both themes (`tagBg`),
 * with an `ageSign` ring, «18» in the stickers' dark ink, and an `ageSign` stroke from upper left to lower right. It
 * replaces the «+18» sticker on menu cards, in the catalog, on lines and in the handover.
 */
export function AgeSign({ size = 24, tilt = 'left', accessibilityLabel, style }: AgeSignProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const { fontScale } = useWindowDimensions();
  const side = Math.round(size * Math.min(fontScale, MAX_SCALE));
  const degrees = tilt === 'none' ? 0 : theme.stickerTilt[tilt];
  // The sign stays light in dark, so «18» takes the dark ground's ink there, as the customer app's stickers do.
  const ink = theme.name === 'dark' ? colors.bg : colors.text;
  const label = accessibilityLabel ?? t.orders.alcoholA11y;
  // One labelled element on native; on the web a labelled image, since a plain element can't carry a label there.
  const spoken =
    Platform.OS === 'web'
      ? { role: 'img' as const, accessibilityLabel: label }
      : { accessible: true, accessibilityLabel: label };
  return (
    <View
      {...spoken}
      style={[
        {
          width: side,
          height: side,
          borderRadius: side / 2,
          boxShadow: boxShadow(theme.shadows.small),
          transform: [{ rotate: `${String(degrees)}deg` }],
        },
        style,
      ]}
    >
      <Svg width={side} height={side} viewBox={`0 0 ${String(sign.size)} ${String(sign.size)}`} aria-hidden>
        <Circle cx={sign.disc.cx} cy={sign.disc.cy} r={sign.disc.r} fill={colors.tagBg} />
        <Circle
          cx={sign.ring.cx}
          cy={sign.ring.cy}
          r={sign.ring.r}
          fill="none"
          stroke={colors.ageSign}
          strokeWidth={sign.ring.width}
        />
        <Path d={sign.digits} fill={ink} />
        <Line
          x1={sign.stroke.x1}
          y1={sign.stroke.y1}
          x2={sign.stroke.x2}
          y2={sign.stroke.y2}
          stroke={colors.ageSign}
          strokeWidth={sign.stroke.width}
        />
      </Svg>
    </View>
  );
}
