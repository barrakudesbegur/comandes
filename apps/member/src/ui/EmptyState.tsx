import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import type { IllustrationKey } from '@/art/illustrations';

import { Sticker } from './Sticker.tsx';
import { Text } from './Text.tsx';

export interface EmptyStateProps {
  readonly title: string;
  readonly detail?: string;
  /** Up to three stickers, tilted like the bar view's "Tot fet". */
  readonly stickers?: readonly IllustrationKey[];
  readonly action?: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
}

const tilts = [-8, 0, 8] as const;

/** What a screen shows with nothing in it: a few stickers, a short title and what will appear here. */
export function EmptyState({
  title,
  detail,
  stickers = ['product-cervesa', 'combination-combinat-gin-tonica', 'product-refresc'],
  action,
  style,
}: EmptyStateProps): ReactNode {
  return (
    <View style={[{ alignItems: 'center', gap: 10, paddingVertical: 28, paddingHorizontal: 24 }, style]}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4 }} aria-hidden>
        {stickers.slice(0, 3).map((key, index) => (
          <Sticker
            key={key}
            source={key}
            size={index === 1 ? 92 : 76}
            tilt={stickers.length === 1 ? 0 : (tilts[index] ?? 0)}
          />
        ))}
      </View>
      <Text variant="hero" size={34} align="center" accessibilityRole="header">
        {title}
      </Text>
      {detail === undefined ? null : (
        <Text variant="body" size={16} tone="secondary" align="center">
          {detail}
        </Text>
      )}
      {action}
    </View>
  );
}
