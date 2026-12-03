import { useState, type ReactNode } from 'react';
import { Platform, View } from 'react-native';

import type { MenuEntry } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { haptics } from '@/platform/haptics';
import { cardColor, useTheme } from '@/theme';
import { Badge, PressableScale, Sticker, Text } from '@/ui';

import { s } from '../strings.ts';
import type { EntryCard } from './menu-view.ts';

export interface MenuTileProps {
  readonly entry: MenuEntry;
  readonly card: EntryCard;
  /** The tile's side, in points. */
  readonly size: number;
  /** How many of it the order holds: a count badge that bumps as it goes up. */
  readonly inCart: number;
  readonly onPress: (entry: MenuEntry) => void;
  readonly onLongPress?: (entry: MenuEntry) => void;
  readonly selected?: boolean;
}

/**
 * A menu entry as its drawing alone (menu-layout.ts › `drawings`): a square in its category's colour with the
 * sticker filling it. No name or price on it; screen readers hear both, with its state and how many are in the order.
 * A long press opens the product sheet, which names it, as on the cards; with a pointer (the web, an iPad's trackpad)
 * hovering shows the name. Sold out or unavailable: grey, the drawing faded, a small «Esgotat» or «No disponible»,
 * and a tap plays the warning haptic instead of adding. A limited entry shows «Queden N»; one off sale to customers
 * only, quietly, «Clients: Durant la quina».
 */
export function MenuTile({ entry, card, size, inCart, onPress, onLongPress, selected }: MenuTileProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const [hovered, setHovered] = useState(false);
  const off = card.state !== 'onSale';
  const art = Math.round(size * 0.78);
  const label = inCart > 0 ? `${card.accessibilityLabel}, ${s.menu.inOrder(inCart)}` : card.accessibilityLabel;
  const note =
    card.state === 'soldOut'
      ? { text: s.menu.soldOut, background: colors.text, color: colors.bg }
      : card.state === 'unavailable'
        ? { text: s.menu.unavailable, background: colors.text, color: colors.bg }
        : card.left !== undefined
          ? { text: s.menu.left(card.left), background: colors.warnBg, color: colors.warnText }
          : card.customersNote === undefined
            ? undefined
            : { text: card.customersNote, background: colors.surface, color: colors.text2 };
  const caption = hovered ? { text: card.name, background: colors.surface, color: colors.text } : note;

  return (
    <PressableScale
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
        : {
            onLongPress: () => {
              onLongPress(entry);
            },
          })}
      {...(Platform.OS === 'web'
        ? {
            onHoverIn: () => {
              setHovered(true);
            },
            onHoverOut: () => {
              setHovered(false);
            },
          }
        : {})}
      accessibilityLabel={label}
      // Only a tile that can be picked (the bar's panel) says whether it is.
      {...(selected === undefined ? {} : { accessibilityState: { selected } })}
      style={{
        width: size,
        height: size,
        borderRadius: Math.min(theme.radii.card, Math.round(size * 0.26)),
        backgroundColor: cardColor(colors, card.tone),
        boxShadow: off ? undefined : boxShadow(theme.shadows.card),
        alignItems: 'center',
        justifyContent: 'center',
        ...(selected === true
          ? { outlineColor: colors.primary, outlineWidth: 3, outlineStyle: 'solid', outlineOffset: 3 }
          : {}),
      }}
    >
      <Sticker source={entry.illustration} size={art} dimmed={off} />
      {caption === undefined ? null : (
        <View
          aria-hidden
          style={{
            position: 'absolute',
            left: 4,
            right: 4,
            bottom: 5,
            alignItems: 'center',
          }}
        >
          <View
            style={{
              maxWidth: '100%',
              paddingHorizontal: 6,
              paddingVertical: 2,
              borderRadius: 999,
              backgroundColor: caption.background,
              boxShadow: boxShadow(theme.shadows.small),
            }}
          >
            <Text variant="label" size={10} color={caption.color} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {caption.text}
            </Text>
          </View>
        </View>
      )}
      {/* Keyed by the entry, so a recycled tile showing another entry doesn't bump. */}
      <Badge key={entry.id} count={inCart} style={{ position: 'absolute', top: -4, right: -4 }} />
    </PressableScale>
  );
}
