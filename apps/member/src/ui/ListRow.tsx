import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme';

import { Divider } from './Divider.tsx';
import { Glyph } from './Glyph.tsx';
import { PressableScale } from './PressableScale.tsx';
import { Text } from './Text.tsx';

export interface ListRowProps {
  readonly title: string;
  readonly subtitle?: string;
  /** An avatar, a sticker or an icon. */
  readonly leading?: ReactNode;
  /** A value, a pill or a button. Rows with `onPress` get a chevron when this is empty. */
  readonly trailing?: ReactNode;
  readonly onPress?: () => void;
  /** The dashed separator under it, as in the mockups' lists. */
  readonly divider?: boolean;
  readonly destructive?: boolean;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
  readonly style?: StyleProp<ViewStyle>;
}

/** A row in a list or a card: at least 56 px tall, the whole row tappable. */
export function ListRow({
  title,
  subtitle,
  leading,
  trailing,
  onPress,
  divider = false,
  destructive = false,
  accessibilityLabel,
  accessibilityHint,
  style,
}: ListRowProps): ReactNode {
  const { colors } = useTheme();
  const content = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 10 }}>
      {leading}
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text variant="lead" size={16} tone={destructive ? 'bad' : 'default'} numberOfLines={2}>
          {title}
        </Text>
        {subtitle === undefined ? null : (
          <Text variant="sub" numberOfLines={2}>
            {subtitle}
          </Text>
        )}
      </View>
      {trailing ?? (onPress === undefined ? null : <Glyph name="chevronRight" color={colors.text3} size={20} />)}
    </View>
  );
  return (
    <View style={style}>
      {onPress === undefined ? (
        content
      ) : (
        <PressableScale
          onPress={onPress}
          scaleTo={0.985}
          accessibilityLabel={accessibilityLabel ?? (subtitle === undefined ? title : `${title}, ${subtitle}`)}
          {...(accessibilityHint === undefined ? {} : { accessibilityHint })}
        >
          {content}
        </PressableScale>
      )}
      {divider ? <Divider /> : null}
    </View>
  );
}
