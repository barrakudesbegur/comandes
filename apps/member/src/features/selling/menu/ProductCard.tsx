import type { ReactNode } from 'react';
import { View } from 'react-native';

import type { MenuEntry } from '@comandes/domain';

import { haptics } from '@/platform/haptics';
import { useTheme } from '@/theme';
import { AgeSign, Card, Sticker, Tag, Text } from '@/ui';

import type { EntryCard } from './menu-view.ts';
import { optionsAction } from './options-action.ts';

export const PRODUCT_CARD_HEIGHT = 168;

export interface ProductCardProps {
  readonly entry: MenuEntry;
  readonly card: EntryCard;
  readonly onPress: (entry: MenuEntry) => void;
  readonly onLongPress?: (entry: MenuEntry) => void;
  readonly selected?: boolean;
  /** Smaller on the tablet's three columns. */
  readonly compact?: boolean;
}

/**
 * A menu entry's card (`.pa-pc`): its category's colour, the sticker top right, the tags top left, the name and the
 * price at the bottom, with its label when it has one (ADR 0013). Sold out or unavailable: grey, faded sticker, struck price, and a tap plays the warning haptic
 * instead of adding.
 */
export function ProductCard({
  entry,
  card,
  onPress,
  onLongPress,
  selected = false,
  compact = false,
}: ProductCardProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const off = card.state !== 'onSale';
  const art = compact ? 88 : 104;
  return (
    <Card
      tone={card.tone}
      selected={selected}
      haptic={off ? false : card.choices ? 'selection' : 'impact'}
      onPress={() => {
        if (off) {
          haptics.warning();
          return;
        }
        onPress(entry);
      }}
      {...(onLongPress === undefined || off
        ? {}
        : optionsAction(() => {
            onLongPress(entry);
          }))}
      accessibilityLabel={card.accessibilityLabel}
      style={{
        height: compact ? 148 : PRODUCT_CARD_HEIGHT,
        justifyContent: 'flex-end',
        paddingHorizontal: 14,
        paddingBottom: 11,
        overflow: 'hidden',
      }}
    >
      <Sticker source={entry.illustration} size={art} dimmed={off} style={{ position: 'absolute', top: 8, right: 8 }} />
      <View style={{ position: 'absolute', top: 12, left: 11, gap: 5, alignItems: 'flex-start' }}>
        {card.alcohol ? <AgeSign size={26} /> : null}
        {card.tags.map((tag) => (
          <Tag
            key={tag.label}
            label={tag.label}
            ink={tag.ink}
            tilt={tag.tilt}
            {...(tag.off === true ? { off: true } : {})}
          />
        ))}
      </View>
      <Text variant="name" numberOfLines={1} {...(off ? { tone: 'secondary' as const } : {})}>
        {card.name}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
        <Text variant="amount" size={20} strike={off} {...(off ? { color: colors.text2 } : {})}>
          {card.priceText}
        </Text>
        {card.priceLabel === undefined ? null : (
          <Text variant="label" size={12} tone="secondary" numberOfLines={1} style={{ flexShrink: 1 }}>
            {card.priceLabel}
          </Text>
        )}
      </View>
    </Card>
  );
}
