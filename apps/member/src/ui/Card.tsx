import type { ReactNode } from 'react';
import { View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

import { boxShadow } from '@comandes/theme';

import type { HapticKind } from '@/platform/haptics';
import { cardColor, useTheme, type CardTone } from '@/theme';

import { PressableScale } from './PressableScale.tsx';

export interface CardProps extends Pick<PressableProps, 'accessibilityActions' | 'onAccessibilityAction'> {
  readonly children: ReactNode;
  /** A category's colour (product cards), or `off` for sold out. White (`surface`) by default. */
  readonly tone?: CardTone;
  /** `well`: the sunken grey of an amount panel. */
  readonly variant?: 'raised' | 'flat' | 'well';
  /** The grape outline of a picked card (the counter sale's grid). */
  readonly selected?: boolean;
  readonly padding?: number;
  readonly onPress?: () => void;
  readonly onLongPress?: () => void;
  readonly haptic?: HapticKind | false;
  readonly disabled?: boolean;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
  readonly style?: StyleProp<ViewStyle>;
}

/**
 * A card: 26 px corners, no border, a soft tinted shadow (design/theme/README.md › Shape and depth). Product cards
 * take their category's colour. With `onPress` it's a button that springs under the finger.
 */
export function Card({
  children,
  tone,
  variant = 'raised',
  selected,
  padding,
  onPress,
  onLongPress,
  haptic,
  disabled,
  accessibilityLabel,
  accessibilityHint,
  style,
  ...actions
}: CardProps): ReactNode {
  const theme = useTheme();
  const { colors, radii, shadows } = theme;
  const off = tone === 'off';
  const look: ViewStyle = {
    borderRadius: variant === 'well' ? 20 : radii.card,
    backgroundColor:
      variant === 'well' ? colors.surface2 : tone === undefined ? colors.surface : cardColor(colors, tone),
    boxShadow: variant === 'raised' && !off ? boxShadow(shadows.card) : undefined,
    ...(padding === undefined ? {} : { padding }),
    ...(selected === true
      ? { outlineColor: colors.primary, outlineWidth: 3, outlineStyle: 'solid', outlineOffset: 3 }
      : {}),
  };
  if (onPress === undefined) {
    return (
      <View
        style={[look, style]}
        {...(accessibilityLabel === undefined ? {} : { accessibilityLabel, accessible: true })}
      >
        {children}
      </View>
    );
  }
  return (
    <PressableScale
      {...actions}
      onPress={onPress}
      {...(onLongPress === undefined ? {} : { onLongPress })}
      haptic={haptic ?? 'selection'}
      disabled={disabled === true}
      {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
      {...(accessibilityHint === undefined ? {} : { accessibilityHint })}
      // Only a card that can be picked says whether it is.
      {...(selected === undefined ? {} : { accessibilityState: { selected } })}
      style={[look, style]}
    >
      {children}
    </PressableScale>
  );
}
