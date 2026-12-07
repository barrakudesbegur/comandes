import { useEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring } from 'react-native-reanimated';

import type { StockItemId } from '@comandes/domain';

import type { StockItem } from '@/api';
import { fade, listItem, springs } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useTheme } from '@/theme';
import { Card, confirm, Divider, Glyph, PressableScale, SearchField, stateProps, Sticker, Tag, Text } from '@/ui';

import { m } from '../strings.ts';
import { linkableCount, searchLinkables, type Linkable, type LinkableProduct } from './model.ts';

/** With more than this many things to pick from, the list gets a search field. */
const SEARCH_FROM = 8;

/**
 * «Què vols comptar?»: the menu's variants and options, by product, each with its sticker, ticked to count it. Several
 * can be ticked, so Refresc · Nestea and the Combinat's Nestea become one count. A thing that takes from another item
 * says so («Estoc: Fanta»), and ticking it moves it after a short confirm. A long menu can be searched, accents aside.
 */
export function StockPicker({
  products,
  picked,
  items,
  self,
  onChange,
}: {
  readonly products: readonly LinkableProduct[];
  /** The ticked ones, in the order ticked. */
  readonly picked: readonly Linkable[];
  /** The event's stock items, to name the one a thing takes from now. */
  readonly items: readonly StockItem[];
  /** The item being changed, whose own links aren't "another item". Absent for a new one. */
  readonly self?: StockItemId;
  readonly onChange: (picked: readonly Linkable[]) => void;
}): ReactNode {
  const [query, setQuery] = useState('');
  const shown = searchLinkables(products, query);
  const keys = new Set(picked.map((pick) => pick.key));
  const nameOf = (id: StockItemId): string => items.find((item) => item.id === id)?.name ?? '…';

  /** The item it takes from now, when that's another one: ticking it moves it. */
  const elsewhere = (thing: Linkable): string | undefined =>
    thing.link === undefined || thing.link.stockItemId === self ? undefined : nameOf(thing.link.stockItemId);

  const toggle = async (thing: Linkable): Promise<void> => {
    if (keys.has(thing.key)) {
      haptics.selection();
      onChange(picked.filter((pick) => pick.key !== thing.key));
      return;
    }
    const from = elsewhere(thing);
    if (from !== undefined) {
      haptics.warning();
      const yes = await confirm({
        title: m.stock.moveAsk(thing.what),
        message: m.stock.moveDetail(from),
        confirmLabel: m.stock.link.yes,
      });
      if (!yes) return;
    }
    haptics.selection();
    onChange([...picked, thing]);
  };

  return (
    <View style={{ gap: 14 }}>
      {linkableCount(products) > SEARCH_FROM ? (
        <SearchField value={query} onChangeText={setQuery} placeholder={m.stock.search} />
      ) : null}
      {shown.length === 0 ? (
        <Animated.View entering={fade.entering}>
          <Text variant="sub">{m.stock.noMatch}</Text>
        </Animated.View>
      ) : (
        shown.map((product) => (
          <Animated.View
            key={product.entryId}
            entering={listItem.entering}
            exiting={listItem.exiting}
            layout={listItem.layout}
            style={{ gap: 8 }}
          >
            <ProductCard
              product={product}
              picked={keys}
              elsewhere={elsewhere}
              onToggle={(thing) => {
                void toggle(thing);
              }}
            />
          </Animated.View>
        ))
      )}
    </View>
  );
}

/** One product: its name over its variants, then each option group under its own name. */
function ProductCard({
  product,
  picked,
  elsewhere,
  onToggle,
}: {
  readonly product: LinkableProduct;
  readonly picked: ReadonlySet<string>;
  readonly elsewhere: (thing: Linkable) => string | undefined;
  readonly onToggle: (thing: Linkable) => void;
}): ReactNode {
  const [first] = product.sections;
  // A product with one hidden variant and no options is a single row that already reads as the product.
  const plain = product.sections.length === 1 && first?.items.length === 1 && first.items[0]?.name === product.name;
  return (
    <Card padding={16} style={{ paddingVertical: 4 }}>
      {plain ? null : (
        <Text variant="h" size={17} accessibilityRole="header" style={{ paddingTop: 12, paddingBottom: 2 }}>
          {product.name}
        </Text>
      )}
      {product.sections.map((section, sectionIndex) => (
        <View key={section.key}>
          {section.title === undefined ? null : (
            <Text
              variant="label"
              tone="secondary"
              accessibilityRole="header"
              style={{ paddingTop: sectionIndex === 0 ? 4 : 12 }}
            >
              {section.title}
            </Text>
          )}
          {section.items.map((thing, index) => (
            <View key={thing.key}>
              <PickRow
                thing={thing}
                on={picked.has(thing.key)}
                elsewhere={elsewhere(thing)}
                onPress={() => {
                  onToggle(thing);
                }}
              />
              {index < section.items.length - 1 ? <Divider /> : null}
            </View>
          ))}
        </View>
      ))}
    </Card>
  );
}

function PickRow({
  thing,
  on,
  elsewhere,
  onPress,
}: {
  readonly thing: Linkable;
  readonly on: boolean;
  readonly elsewhere: string | undefined;
  readonly onPress: () => void;
}): ReactNode {
  const quantity = thing.link !== undefined && thing.link.quantity !== 1 ? m.stock.perUnit(thing.link.quantity) : '';
  const tag = elsewhere === undefined ? undefined : m.stock.link.tag(elsewhere);
  const label = [thing.what, tag, quantity].filter((part) => part !== undefined && part !== '').join(', ');
  return (
    <PressableScale
      onPress={onPress}
      haptic={false}
      scaleTo={0.985}
      accessibilityRole="checkbox"
      {...stateProps('checkbox', { checked: on })}
      accessibilityLabel={label}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 8 }}
    >
      <TickBox on={on} />
      <Sticker source={thing.illustration} size={40} />
      <View style={{ flex: 1, minWidth: 0, gap: 4, alignItems: 'flex-start' }}>
        <Text variant="bodyStrong" numberOfLines={2}>
          {thing.name}
        </Text>
        {tag === undefined && quantity === '' ? null : (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {tag === undefined ? null : <Tag label={tag} ink="info" tilt="none" />}
            {quantity === '' ? null : (
              <Text variant="caption" tone="secondary">
                {quantity}
              </Text>
            )}
          </View>
        )}
      </View>
    </PressableScale>
  );
}

/** The tick: a round box that fills grape and pops when ticked (the spring presets follow reduced motion). */
function TickBox({ on }: { readonly on: boolean }): ReactNode {
  const { colors, radii } = useTheme();
  const scale = useSharedValue(1);
  const previousRef = useRef(on);
  useEffect(() => {
    if (on === previousRef.current) return;
    previousRef.current = on;
    if (on) scale.set(withSequence(withSpring(1.18, springs.press), withSpring(1, springs.bouncy)));
  }, [on, scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return (
    <Animated.View
      aria-hidden
      style={[
        {
          width: 28,
          height: 28,
          // Round, as the multi-select ticks of iOS lists.
          borderRadius: radii.pill,
          borderWidth: 2,
          borderColor: on ? colors.primary : colors.text3,
          backgroundColor: on ? colors.primary : colors.surface,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}
    >
      {on ? <Glyph name="check" color={colors.onPrimary} size={18} /> : null}
    </Animated.View>
  );
}
